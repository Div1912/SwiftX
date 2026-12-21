// npm run demo: the whole SWITCH loan move on Stellar Testnet, with no keys and no wallet.
// 1. make a fresh Testnet account and fund it from Friendbot
// 2. add a trustline for the test USDC the pools lend
// 3. open a Blend loan on Pool A: supply XLM, borrow USDC
// 4. show the PriceGuard median (Reflector, RedStone, Chainlink) and run the route checks for Pool B
// 5. move the loan from Pool A to Pool B in one signed transaction (SwitchRouter.migrate, flash loan from Pool B)
// Every step prints its transaction hash and a Stellar Expert link. The secret key stays in memory and is never written.
import { Asset, Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import deploy from "../apps/cli/testnet.json" with { type: "json" };
import { NET, fmt, getPosition, type Position } from "../sdk/positions";
import { checkRoute, quoteFromPosition } from "../sdk/risk";
import { executeCall, executeClassic, executeMigrate, trustlineOp, withGuards, type Receipt, type Signer } from "../sdk/tx";
import { USDC_CLASSIC, openPositionRequests, submitArgs } from "../sdk/credit";
import { guardPrice, guardReadings } from "../sdk/price-guard";

const FRIENDBOT = process.env.SWITCH_FRIENDBOT ?? "https://friendbot.stellar.org";
const COLLATERAL_XLM = BigInt(process.env.DEMO_COLLATERAL_XLM ?? "200"); // whole XLM
const BORROW_USDC = BigInt(process.env.DEMO_BORROW_USDC ?? "5"); // whole USDC
const UNIT = 10_000_000n; // both assets use 7 decimals

const { A, B } = deploy.pools;
const XLM = deploy.assets.XLM;
const USDC = deploy.assets.USDC;
const names: Record<string, string> = { [A]: "Pool A", [B]: "Pool B", [XLM]: "XLM", [USDC]: "USDC" };
const done: { step: string; receipt: Receipt }[] = [];

function show(p: Position) {
  if (p.lines.length === 0) return console.log(`  ${names[p.pool]}: no position`);
  const parts = p.lines.flatMap((l) => [
    l.collateral > 0n ? `collateral ${fmt(l.collateral, l.decimals)} ${names[l.asset] ?? l.asset}` : "",
    l.debt > 0n ? `debt ${fmt(l.debt, l.decimals)} ${names[l.asset] ?? l.asset}` : "",
  ]).filter(Boolean);
  console.log(`  ${names[p.pool]}: ${parts.join(", ")}`);
}

async function positions(owner: string) {
  show(await getPosition(A, owner));
  show(await getPosition(B, owner));
}

function record(step: string, r: Receipt) {
  done.push({ step, receipt: r });
  console.log(`  ${r.status}: ${r.explorer}`);
  if (r.status !== "confirmed") {
    console.error(`\nStopped at "${step}": ${r.error ?? r.status}`);
    process.exit(1);
  }
}

async function main() {
  console.log("SWITCH demo on Stellar Testnet\n");

  const kp = Keypair.random();
  const owner = kp.publicKey();
  const sign: Signer = async (xdr, { networkPassphrase }) => {
    const tx = TransactionBuilder.fromXDR(xdr, networkPassphrase);
    tx.sign(kp);
    return tx.toXDR();
  };

  console.log(`1. New Testnet account ${owner}`);
  const fb = await fetch(`${FRIENDBOT}/?addr=${owner}`);
  if (!fb.ok) throw new Error(`Friendbot answered ${fb.status}. Try again in a minute.`);
  console.log("  funded with test XLM by Friendbot");

  console.log("\n2. Add a trustline for the test USDC");
  record("trustline", await executeClassic(trustlineOp(new Asset(USDC_CLASSIC.code, USDC_CLASSIC.issuer)), owner, sign));

  console.log(`\n3. Open a loan on Pool A: supply ${COLLATERAL_XLM} XLM, borrow ${BORROW_USDC} USDC`);
  const reqs = openPositionRequests(XLM, COLLATERAL_XLM * UNIT, { asset: USDC, amount: BORROW_USDC * UNIT });
  record("open loan on Pool A", await executeCall(A, "submit", submitArgs(owner, reqs), owner, sign));
  await positions(owner);

  console.log("\n4. Check the route to Pool B");
  const src = await getPosition(A, owner);
  const q = quoteFromPosition(src);
  if (typeof q === "string") throw new Error(q);
  const route = await checkRoute({ destPool: B, owner, debtAsset: q.debtAsset, collAsset: q.collAsset, repay: q.repay, deposit: q.deposit });
  for (const o of route.oracle) console.log(`  Pool B oracle ${names[o.asset]} ${fmt(o.price, 7)}, ${o.ageSec ?? "?"}s old`);
  let guardOk = true;
  for (const token of [XLM, USDC]) {
    const now = BigInt(Math.floor(Date.now() / 1000));
    const feeds = (await guardReadings(deploy.priceGuard.contract, token))
      .map((r) => `${r.source} ${fmt(r.price, 7)}${r.fresh ? "" : " (stale)"}, ${now - r.timestamp}s old`).join("; ");
    const g = await guardPrice(deploy.priceGuard.contract, token);
    console.log(`  PriceGuard ${names[token]} ${g ? fmt(g.price, 7) : "refused"} from ${feeds}`);
    if (!g) guardOk = false;
  }
  // Router v4 checks Pool B against PriceGuard, which needs two of its three feeds fresh. RedStone and Chainlink update
  // Testnet slowly, so if PriceGuard has no price right now, v4 would refuse on purpose. The demo then uses router v3,
  // the same code before PriceGuard, which checks Pool B against Reflector alone, and says so.
  const v3 = deploy.history.routers[1];
  const router = !guardOk || process.env.DEMO_ROUTER === "v3" ? v3 : deploy.router;
  if (router === v3) console.log(guardOk
    ? `  DEMO_ROUTER=v3 is set, so this run uses router v3 (${v3.slice(0, 6)}…), which checks Pool B against Reflector only.`
    : `  PriceGuard has no price now, so this run uses router v3 (${v3.slice(0, 6)}…), which checks Pool B against Reflector only. Router v4 refuses on purpose here.`);
  console.log(`  health on Pool B after the move: ${fmt(route.hf, 7)}`);
  if (route.blockReasons.length) {
    console.error("  The route is blocked, so nothing will move:");
    route.blockReasons.forEach((r) => console.error(`  - ${r}`));
    process.exit(1);
  }
  console.log("  all checks pass");

  console.log("\n5. Move the loan from Pool A to Pool B in one transaction");
  const intent = withGuards({ borrower: owner, source_pool: A, dest_pool: B, repay_cap: q.repay, withdraw_cap: q.withdraw, deposit: q.deposit }, src.ledger);
  record(`move loan A to B${router === v3 ? " (v3)" : ""}`, await executeMigrate(router, intent, sign));
  await positions(owner);

  console.log("\nDone. Every step is on chain:");
  for (const d of done) console.log(`  ${d.step.padEnd(22)} ${d.receipt.hash}`);
  console.log(`\nAccount: https://stellar.expert/explorer/testnet/account/${owner}`);
  console.log(`RPC: ${NET.rpcUrl}`);
}

main().catch((e) => {
  console.error(`\nDemo failed: ${(e as Error).message}`);
  process.exit(1);
});
