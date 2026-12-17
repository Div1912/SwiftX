// switch inspect <wallet>
// switch quote <A> <B> --owner <wallet> [--buffer-bps 10]
import deploy from "./testnet.json" with { type: "json" };
import { fmt, getPosition, type Position } from "../../sdk/positions.js";
import { checkRoute } from "../../sdk/risk.js";

const pools: Record<string, string> = deploy.pools;
const assetName = (id: string) => Object.entries(deploy.assets).find(([, v]) => v === id)?.[0] ?? id;
const poolId = (p: string) => pools[p] ?? p; // accept "A"/"B" or a contract ID
const poolName = (id: string) => Object.entries(pools).find(([, v]) => v === id)?.[0] ?? id.slice(0, 8);

function printPosition(p: Position) {
  console.log(`Pool ${poolName(p.pool)} (${p.pool})  as-of ledger ${p.ledger}`);
  if (p.lines.length === 0) return console.log("  (no position)");
  for (const l of p.lines) {
    const parts = [];
    if (l.collateral > 0n) parts.push(`collateral ${fmt(l.collateral, l.decimals)} (${l.collateral})`);
    if (l.debt > 0n) parts.push(`debt ${fmt(l.debt, l.decimals)} (${l.debt})`);
    console.log(`  ${assetName(l.asset).padEnd(5)} ${parts.join("  ")}`);
  }
}

async function inspect(wallet: string) {
  console.log(`Wallet ${wallet}`);
  for (const id of Object.values(pools)) printPosition(await getPosition(id, wallet));
}

async function quote(a: string, b: string, owner: string, bufferBps: bigint) {
  const src = await getPosition(poolId(a), owner);
  printPosition(src);
  const debt = src.lines.filter((l) => l.debt > 0n);
  const coll = src.lines.filter((l) => l.collateral > 0n);
  if (debt.length !== 1 || coll.length !== 1) {
    console.log("BLOCKED: P0 supports exactly 1 debt asset + 1 collateral asset on the source pool");
    process.exitCode = 1;
    return;
  }
  const R = debt[0].debt + (debt[0].debt * bufferBps) / 10_000n + 1n; // covers interest until execution
  const W = coll[0].collateral;
  const S = W;
  const intent = { borrower: owner, source_pool: poolId(a), dest_pool: poolId(b), repay_cap: R, withdraw_cap: W, deposit: S };
  const r = await checkRoute({ destPool: poolId(b), owner, debtAsset: debt[0].asset, collAsset: coll[0].asset, repay: R, deposit: S });

  console.log(`\nQuote ${poolName(poolId(a))} -> ${poolName(poolId(b))}  (estimate)`);
  console.log(`  R repay_cap    ${fmt(R, debt[0].decimals)} ${assetName(debt[0].asset)}  (debt + ${bufferBps} bps, over-repay refunded)`);
  console.log(`  W withdraw_cap ${fmt(W, coll[0].decimals)} ${assetName(coll[0].asset)}`);
  console.log(`  S deposit      ${fmt(S, coll[0].decimals)} ${assetName(coll[0].asset)}`);
  for (const o of r.oracle) console.log(`  oracle ${assetName(o.asset).padEnd(5)} price ${fmt(o.price, 7)}  age ${o.ageSec ?? "-"}s`);
  console.log(`  dest liquidity ${fmt(r.available, debt[0].decimals)}  util after ${fmt(r.utilAfter, 7)} (max ${fmt(r.maxUtil, 7)})`);
  console.log(`  resulting HF on dest ${fmt(r.hf, 7)}`);
  console.log(`  intent ${JSON.stringify(intent, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`);
  if (r.blockReasons.length) {
    console.log("BLOCKED:");
    r.blockReasons.forEach((x) => console.log(`  - ${x}`));
    process.exitCode = 1;
  } else console.log("OK: route checks pass");
}

const [cmd, ...rest] = process.argv.slice(2);
const flag = (name: string) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest.splice(i, 2)[1] : undefined;
};
try {
  if (cmd === "inspect" && rest[0]) await inspect(rest[0]);
  else if (cmd === "quote") {
    const owner = flag("owner");
    const buffer = BigInt(flag("buffer-bps") ?? "10");
    if (!rest[0] || !rest[1] || !owner) throw new Error("usage: switch quote <A> <B> --owner <wallet>");
    await quote(rest[0], rest[1], owner, buffer);
  } else console.log("usage:\n  switch inspect <wallet>\n  switch quote <A> <B> --owner <wallet> [--buffer-bps 10]");
} catch (e) {
  console.error(`error: ${(e as Error).message}`);
  process.exitCode = 1;
}
