// SWITCH V6: puts real offers on Stellar Testnet's exchange so the app's swaps have liquidity.
// A market-maker account sells XLM and the Blend test USDC against each other, and Circle's test USDC against the Blend
// one, at the live oracle price plus 0.3%. Run it again any time: it tops up and re-prices the same offers.
//
//   SWITCH_SDEX_MM_SECRET=S... SWITCH_USDC_ISSUER_SECRET=S... npx tsx scripts/v6-seed-sdex.ts
//
// Secrets come only from the environment. Testnet only.
import { Asset, BASE_FEE, Horizon, Keypair, Networks, Operation, TransactionBuilder, type xdr } from "@stellar/stellar-sdk";
import deploy from "../apps/cli/testnet.json";
import { oraclePrices } from "../sdk/credit";
import { fmt } from "../sdk/positions";
import { HORIZON_URL, quoteSwap, swapAsset, swapOps } from "../sdk/swap";

const secret = (name: string) => {
  const v = process.env[name];
  if (!v) { console.error(`Set ${name} in the environment.`); process.exit(1); }
  return Keypair.fromSecret(v);
};
const mm = secret("SWITCH_SDEX_MM_SECRET"), issuer = secret("SWITCH_USDC_ISSUER_SECRET");
const server = new Horizon.Server(HORIZON_URL);
const blend = swapAsset("USDC"), circle = swapAsset("CUSDC"), xlm = Asset.native();
if (issuer.publicKey() !== blend.getIssuer()) { console.error("SWITCH_USDC_ISSUER_SECRET is not the Blend test USDC issuer."); process.exit(1); }

async function send(signer: Keypair, ops: xdr.Operation[], label: string) {
  const tx = new TransactionBuilder(await server.loadAccount(signer.publicKey()), { fee: String(Number(BASE_FEE) * 10), networkPassphrase: Networks.TESTNET });
  ops.forEach((o) => tx.addOperation(o));
  const built = tx.setTimeout(60).build();
  built.sign(signer);
  try {
    const r = await server.submitTransaction(built);
    console.log(`${label}: ${r.hash}`);
  } catch (e) {
    const codes = (e as { response?: { data?: { extras?: { result_codes?: unknown } } } }).response?.data?.extras?.result_codes;
    throw new Error(`${label} failed: ${codes ? JSON.stringify(codes) : (e as Error).message}`);
  }
}

const account = () => server.loadAccount(mm.publicKey());
const held = async (a: Asset) => {
  const b = (await account()).balances.find((x) => (a.isNative() ? x.asset_type === "native" : "asset_code" in x && x.asset_code === a.getCode() && x.asset_issuer === a.getIssuer()));
  return b ? BigInt(b.balance.replace(".", "")) : null; // Horizon balances always have 7 decimals
};

// 1. The account, its trustlines and its inventory.
if (!(await account().catch(() => null))) {
  const r = await fetch(`https://friendbot.stellar.org?addr=${mm.publicKey()}`);
  if (!r.ok) throw new Error("Friendbot could not fund the market maker.");
}
console.log(`market maker ${mm.publicKey()}`);
const missing = [];
for (const a of [blend, circle]) if ((await held(a)) === null) missing.push(Operation.changeTrust({ asset: a }));
if (missing.length) await send(mm, missing, "trustlines");

const TARGET_BLEND = 20_000n * 10_000_000n, have = (await held(blend))!;
if (have < TARGET_BLEND / 2n) await send(issuer, [Operation.payment({ destination: mm.publicKey(), asset: blend, amount: fmt(TARGET_BLEND - have, 7) })], "Blend USDC to market maker");

if ((await held(circle))! < 50n * 10_000_000n) {
  const q = await quoteSwap({ from: "XLM", to: "CUSDC", amount: 2_000n * 10_000_000n, mode: "send", slippageBps: 500 });
  if (!q) console.warn("No XLM to Circle USDC route right now: the Circle to Blend direction is unaffected.");
  else await send(mm, swapOps(q, mm.publicKey(), false), "bought Circle USDC on the exchange");
}

// 2. Offers, priced from the pools' oracle (USD per token, 7 decimals) with a 0.3% spread.
const [xlmUsd, usdcUsd] = await oraclePrices(deploy.oracle.adapter, [deploy.assets.XLM, deploy.assets.USDC]);
if (!xlmUsd || !usdcUsd) throw new Error("The oracle has no price right now.");
const price = (num: bigint, den: bigint) => fmt((num * 1003n * 10_000_000n) / (den * 1000n), 7); // units of `buying` per unit of `selling`
const circleHeld = (await held(circle))!;
const offers = [
  { selling: blend, buying: xlm, amount: 5_000n * 10_000_000n, price: price(usdcUsd, xlmUsd) },
  { selling: xlm, buying: blend, amount: 3_000n * 10_000_000n, price: price(xlmUsd, usdcUsd) },
  { selling: blend, buying: circle, amount: 5_000n * 10_000_000n, price: price(1n, 1n) },
  { selling: circle, buying: blend, amount: circleHeld, price: price(1n, 1n) },
].filter((o) => o.amount > 0n);

const open = (await server.offers().forAccount(mm.publicKey()).limit(50).call()).records;
const same = (h: { asset_type: string; asset_code?: string; asset_issuer?: string }, a: Asset) => (a.isNative() ? h.asset_type === "native" : h.asset_code === a.getCode() && h.asset_issuer === a.getIssuer());
await send(mm, offers.map((o) => Operation.manageSellOffer({
  selling: o.selling, buying: o.buying, amount: fmt(o.amount, 7), price: o.price,
  offerId: String(open.find((x) => same(x.selling, o.selling) && same(x.buying, o.buying))?.id ?? "0"),
})), "offers");
for (const o of offers) console.log(`  sell ${fmt(o.amount, 7)} ${o.selling.getCode()} for ${o.buying.getCode()} at ${o.price}`);
