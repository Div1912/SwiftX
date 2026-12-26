// The whole SWITCH loan move on Stellar Testnet from a fresh account, with no keys and no wallet. Used by
// `npm run demo` (scripts/demo.ts) and by the app's Try it page (/try, /api/try), so both run the same code.
// 1. make a fresh Testnet account and fund it from Friendbot
// 2. add a trustline for the test USDC the pools lend
// 3. open a Blend loan on Pool A: supply XLM, borrow USDC
// 4. show the PriceGuard median (Reflector, RedStone, Chainlink) and run the route checks for Pool B
// 5. move the loan from Pool A to Pool B in one signed transaction (SwitchRouter.migrate, flash loan from Pool B)
// The secret key stays in memory and is never written or returned.
import { Asset, Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { fmt, getPosition, type Position } from "./positions";
import { checkRoute, quoteFromPosition } from "./risk";
import { executeCall, executeClassic, executeMigrate, trustlineOp, withGuards, type Receipt, type Signer } from "./tx";
import { USDC_CLASSIC, openPositionRequests, submitArgs } from "./credit";
import { guardPrice, guardReadings } from "./price-guard";

const UNIT = 10_000_000n; // both assets use 7 decimals

/** The Testnet deployment the move runs on (apps/cli/testnet.json has this shape). */
export interface DemoDeploy { pools: { A: string; B: string }; assets: { XLM: string; USDC: string }; router: string; priceGuard: { contract: string }; history: { routers: string[] } }

export type DemoEvent =
  | { kind: "step"; n: number; title: string }
  | { kind: "info"; text: string }
  | { kind: "tx"; step: string; status: Receipt["status"]; hash: string; explorer: string; error?: string };
export interface DemoResult { account: string; router: string; usedV3: boolean; txs: { step: string; hash: string; explorer: string }[] }
export interface DemoOptions { friendbot?: string; collateralXlm?: bigint; borrowUsdc?: bigint; forceV3?: boolean }

export function describe(p: Position, names: Record<string, string>): string {
  if (p.lines.length === 0) return `${names[p.pool]}: no position`;
  const parts = p.lines.flatMap((l) => [
    l.collateral > 0n ? `collateral ${fmt(l.collateral, l.decimals)} ${names[l.asset] ?? l.asset}` : "",
    l.debt > 0n ? `debt ${fmt(l.debt, l.decimals)} ${names[l.asset] ?? l.asset}` : "",
  ]).filter(Boolean);
  return `${names[p.pool]}: ${parts.join(", ")}`;
}

/** Runs the move and reports each step through `emit`. Throws with the reason if a step fails; nothing after it runs. */
export async function runDemo(deploy: DemoDeploy, emit: (e: DemoEvent) => void, o: DemoOptions = {}): Promise<DemoResult> {
  const { A, B } = deploy.pools, { XLM, USDC } = deploy.assets;
  const names: Record<string, string> = { [A]: "Pool A", [B]: "Pool B", [XLM]: "XLM", [USDC]: "USDC" };
  const collateral = o.collateralXlm ?? 200n, borrow = o.borrowUsdc ?? 5n;
  const txs: DemoResult["txs"] = [];
  const kp = Keypair.random(), owner = kp.publicKey();
  const sign: Signer = async (xdr, { networkPassphrase }) => { const tx = TransactionBuilder.fromXDR(xdr, networkPassphrase); tx.sign(kp); return tx.toXDR(); };
  const record = (step: string, r: Receipt) => {
    emit({ kind: "tx", step, status: r.status, hash: r.hash, explorer: r.explorer, ...(r.error ? { error: r.error } : {}) });
    if (r.status !== "confirmed") throw new Error(`stopped at "${step}": ${r.error ?? r.status}`);
    txs.push({ step, hash: r.hash, explorer: r.explorer });
  };
  const positions = async () => { for (const p of [A, B]) emit({ kind: "info", text: describe(await getPosition(p, owner), names) }); };

  emit({ kind: "step", n: 1, title: `New Testnet account ${owner}` });
  const fb = await fetch(`${o.friendbot ?? "https://friendbot.stellar.org"}/?addr=${owner}`);
  if (!fb.ok) throw new Error(`Friendbot answered ${fb.status}. Try again in a minute.`);
  emit({ kind: "info", text: "funded with test XLM by Friendbot" });

  emit({ kind: "step", n: 2, title: "Add a trustline for the test USDC" });
  record("trustline", await executeClassic(trustlineOp(new Asset(USDC_CLASSIC.code, USDC_CLASSIC.issuer)), owner, sign));

  emit({ kind: "step", n: 3, title: `Open a loan on Pool A: supply ${collateral} XLM, borrow ${borrow} USDC` });
  record("open loan on Pool A", await executeCall(A, "submit", submitArgs(owner, openPositionRequests(XLM, collateral * UNIT, { asset: USDC, amount: borrow * UNIT })), owner, sign));
  await positions();

  emit({ kind: "step", n: 4, title: "Check the route to Pool B" });
  const src = await getPosition(A, owner);
  const q = quoteFromPosition(src);
  if (typeof q === "string") throw new Error(q);
  const route = await checkRoute({ destPool: B, owner, debtAsset: q.debtAsset, collAsset: q.collAsset, repay: q.repay, deposit: q.deposit });
  for (const r of route.oracle) emit({ kind: "info", text: `Pool B oracle ${names[r.asset]} ${fmt(r.price, 7)}, ${r.ageSec ?? "?"}s old` });
  let guardOk = true;
  for (const token of [XLM, USDC]) {
    const now = BigInt(Math.floor(Date.now() / 1000));
    const feeds = (await guardReadings(deploy.priceGuard.contract, token)).map((r) => `${r.source} ${fmt(r.price, 7)}${r.fresh ? "" : " (stale)"}, ${now - r.timestamp}s old`).join("; ");
    const g = await guardPrice(deploy.priceGuard.contract, token);
    emit({ kind: "info", text: `PriceGuard ${names[token]} ${g ? fmt(g.price, 7) : "refused"} from ${feeds}` });
    if (!g) guardOk = false;
  }
  // Router v4 checks Pool B against PriceGuard, which needs two of its three feeds fresh. RedStone and Chainlink update
  // Testnet slowly, so if PriceGuard has no price right now, v4 would refuse on purpose. Then this run uses router v3,
  // the same code before PriceGuard, which checks Pool B against Reflector alone, and says so.
  const v3 = deploy.history.routers[1];
  const usedV3 = !guardOk || !!o.forceV3;
  const router = usedV3 ? v3 : deploy.router;
  if (usedV3) emit({ kind: "info", text: guardOk
    ? `Router v3 (${v3.slice(0, 6)}…) was asked for, which checks Pool B against Reflector only.`
    : `PriceGuard has no price now, so this run uses router v3 (${v3.slice(0, 6)}…), which checks Pool B against Reflector only. Router v4 refuses on purpose here.` });
  emit({ kind: "info", text: `health on Pool B after the move: ${fmt(route.hf, 7)}` });
  if (route.blockReasons.length) throw new Error(`the route is blocked, so nothing moved: ${route.blockReasons.join("; ")}`);
  emit({ kind: "info", text: "all checks pass" });

  emit({ kind: "step", n: 5, title: "Move the loan from Pool A to Pool B in one transaction" });
  const intent = withGuards({ borrower: owner, source_pool: A, dest_pool: B, repay_cap: q.repay, withdraw_cap: q.withdraw, deposit: q.deposit }, src.ledger);
  record(`move loan A to B${usedV3 ? " (v3)" : ""}`, await executeMigrate(router, intent, sign));
  await positions();
  return { account: owner, router, usedV3, txs };
}
