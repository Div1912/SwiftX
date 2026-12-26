// switch inspect <wallet>
// switch quote <A> <B> --owner <wallet> [--buffer-bps 10]
// switch compare <wallet>   (discover pools, rank destinations for the position on Pool A)
// switch watch <wallet> [--interval 30] [--once]   (PoolGuard radar, foreground only)
// switch prices   (PriceGuard median and each feed behind it: Reflector, RedStone, Chainlink)
import deploy from "./testnet.json" with { type: "json" };
import { fmt, getPosition, type Position } from "../../sdk/positions";
import { checkRoute, quoteFromPosition } from "../../sdk/risk";
import { withGuards } from "../../sdk/tx";
import { assess, scanPool, worst, type PoolScan } from "../../sdk/guard";
import { comparePools, discoverPools } from "../../sdk/discover";
import { pctText } from "../../sdk/rates";
import { migrationHistory } from "../../sdk/history";
import { guardPrice, guardReadings } from "../../sdk/price-guard";
import { moveStats } from "../../sdk/stats";
import { guardState, keeperMove } from "../../sdk/keeper";
import { exitReport } from "../../sdk/exit";
import { Keypair } from "@stellar/stellar-sdk";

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
  const q = quoteFromPosition(src, bufferBps);
  if (typeof q === "string") {
    console.log(`BLOCKED: ${q}`);
    process.exitCode = 1;
    return;
  }
  const [R, W, S] = [q.repay, q.withdraw, q.deposit];
  const intent = withGuards({ borrower: owner, source_pool: poolId(a), dest_pool: poolId(b), repay_cap: R, withdraw_cap: W, deposit: S }, src.ledger);
  const r = await checkRoute({ destPool: poolId(b), owner, debtAsset: q.debtAsset, collAsset: q.collAsset, repay: R, deposit: S });

  console.log(`\nQuote ${poolName(poolId(a))} -> ${poolName(poolId(b))}  (estimate)`);
  console.log(`  R repay_cap    ${fmt(R, q.debtDecimals)} ${assetName(q.debtAsset)}  (debt + ${bufferBps} bps, over-repay refunded)`);
  console.log(`  W withdraw_cap ${fmt(W, q.collDecimals)} ${assetName(q.collAsset)}`);
  console.log(`  S deposit      ${fmt(S, q.collDecimals)} ${assetName(q.collAsset)}`);
  for (const o of r.oracle) console.log(`  oracle ${assetName(o.asset).padEnd(5)} price ${fmt(o.price, 7)}  age ${o.ageSec ?? "-"}s`);
  console.log(`  dest liquidity ${fmt(r.available, q.debtDecimals)}  util after ${fmt(r.utilAfter, 7)} (max ${fmt(r.maxUtil, 7)})`);
  console.log(`  resulting HF on dest ${fmt(r.hf, 7)}`);
  console.log(`  intent ${JSON.stringify(intent, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`);
  if (r.blockReasons.length) {
    console.log("BLOCKED:");
    r.blockReasons.forEach((x) => console.log(`  - ${x}`));
    process.exitCode = 1;
  } else console.log("OK: route checks pass");
}

async function compare(wallet: string) {
  const found = await discoverPools({ ...deploy.discovery, known: Object.values(pools) });
  console.log(`Discovered ${found.length} pools: ${found.map((p) => poolName(p)).join(", ")}`);
  const src = await getPosition(poolId("A"), wallet);
  const q = quoteFromPosition(src);
  if (typeof q === "string") return console.log(`Nothing to compare: ${q}`);
  const r = await comparePools({
    source: src, quote: q, candidates: found, routers: deploy.routes, priceOracle: deploy.oracle.adapter,
    feeStroops: BigInt(deploy.feeStroops), xlmAsset: deploy.assets.XLM,
  });
  const usd = (v: bigint) => `$${fmt(v, 7).slice(0, -5)}`;
  console.log(`Source ${poolName(src.pool)}: borrow APY ${pctText(r.source.borrowApy)}, collateral APY ${pctText(r.source.collSupplyApy)}, util ${pctText(r.source.debtUtil)}`);
  r.candidates.forEach((c, i) => {
    const ok = c.blockReasons.length === 0;
    const be = c.breakEvenDays === null ? "never" : `${c.breakEvenDays} days`;
    console.log(`${ok && i === 0 ? "BEST " : "     "}${poolName(c.rates.pool).padEnd(9)} borrow APY ${pctText(c.borrowApyAfter)} (after move)  coll APY ${pctText(c.rates.collSupplyApy)}  savings/yr ${usd(c.savingsPerYear)}  cost ${usd(c.cost)}  break-even ${be}`);
    c.blockReasons.forEach((b) => console.log(`        - ${b}`));
  });
}

async function watch(wallet: string, intervalSec: number, once: boolean) {
  const history: Record<string, PoolScan[]> = {};
  for (;;) {
    const stamp = new Date().toISOString().slice(11, 19);
    for (const [label, id] of Object.entries(pools)) {
      const scan = await scanPool(id, wallet, deploy.oracle.adapter, Object.values(deploy.assets));
      const h = (history[id] ??= []);
      const signals = assess(scan, h.slice(-30), assetName);
      h.push(scan);
      const level = worst(signals);
      console.log(`${stamp} Pool ${label} ${level.toUpperCase()}${signals.length ? "" : " (all clear)"}`);
      for (const s of signals) console.log(`  [${s.level}] ${s.label}: ${s.detail}`);
      if (label === "A" && level === "alert") console.log(`  EVACUATE? run: npm run switch -- quote A B --owner ${wallet}`);
    }
    if (once) return;
    await new Promise((r) => setTimeout(r, intervalSec * 1000));
  }
}

async function history(wallet: string) {
  const items = (await migrationHistory(deploy.history.routers, wallet)).sort((a, b) => b.ledger - a.ledger);
  if (!items.length) return console.log("No migrations found in the RPC event window (about the last 7 days).");
  for (const h of items) {
    console.log(`${h.at}  ledger ${h.ledger}  tx ${h.hash}`);
    console.log(`  repaid ${fmt(h.repay, 7)} USDC on A, moved ${fmt(h.withdraw, 7)} -> ${fmt(h.deposit, 7)} XLM to B` +
      (h.destDebt !== null ? `, new debt ${fmt(h.destDebt, 7)}, HF ${fmt(h.destHf!, 7)}` : ""));
    console.log(`  https://stellar.expert/explorer/testnet/tx/${h.hash}`);
  }
}

async function prices() {
  const guard = deploy.priceGuard.contract;
  const now = BigInt(Math.floor(Date.now() / 1000));
  console.log(`PriceGuard ${guard}: median of the fresh feeds, refused when fewer than ${deploy.priceGuard.params.min_sources} are fresh or they differ by more than ${deploy.priceGuard.params.max_spread_bps} bps`);
  for (const [name, token] of Object.entries(deploy.assets)) {
    const g = await guardPrice(guard, token);
    console.log(`${name.padEnd(5)} ${g ? fmt(g.price, 7) : "REFUSED (no price)"}`);
    for (const r of await guardReadings(guard, token)) {
      console.log(`  ${r.source.padEnd(10)} ${fmt(r.price, 7)}  ${now - r.timestamp}s old  ${r.fresh ? "fresh" : "stale"}`);
    }
  }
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
  } else if (cmd === "compare" && rest[0]) {
    await compare(rest[0]);
  } else if (cmd === "watch" && rest[0]) {
    const once = rest.includes("--once");
    await watch(rest[0], Number(flag("interval") ?? "30"), once);
  } else if (cmd === "history" && rest[0]) {
    await history(rest[0]);
  } else if (cmd === "prices") {
    await prices();
  } else if (cmd === "keeper" && rest[0]) {
    // Anyone can be the keeper: the fee payer is a fresh Friendbot account unless SWITCH_KEEPER_SECRET is set.
    const g = deploy.moveGuard;
    const st = await guardState(g.contract, rest[0]);
    console.log(`MoveGuard ${g.contract}: signer on wallet ${st.installed}, rule ${st.rule ? `move when health on A < ${fmt(st.rule.trigger_hf, 7)}, at least ${fmt(st.rule.min_hf_after, 7)} after, once per ${st.rule.cooldown}s` : "none"}, rule holds now ${st.triggered}`);
    const payer = process.env.SWITCH_KEEPER_SECRET ? Keypair.fromSecret(process.env.SWITCH_KEEPER_SECRET) : Keypair.random();
    if (!process.env.SWITCH_KEEPER_SECRET) { const fb = await fetch(`https://friendbot.stellar.org/?addr=${payer.publicKey()}`); if (!fb.ok) throw new Error(`Friendbot ${fb.status}`); }
    const r = await keeperMove({ guard: g.contract, router: deploy.router, poolA: deploy.pools.A, poolB: deploy.pools.B, debt: deploy.assets.USDC, collateral: deploy.assets.XLM }, rest[0], payer);
    console.log(`moved: ${r.status} ${r.explorer}`);
  } else if (cmd === "exit" && rest[0]) {
    // Read only, on Stellar Mainnet: this account's Blend positions and the move SWITCH would make.
    const r = await exitReport(rest[0]);
    const line = (l: { amount: bigint; symbol: string; usd: bigint }[]) => l.map((x) => `${fmt(x.amount, 7)} ${x.symbol} ($${fmt(x.usd, 7)})`).join(", ");
    console.log(`Mainnet ledger ${r.ledger}: ${r.positions.length} Blend positions`);
    for (const p of r.positions) {
      console.log(`\n${p.name} (${p.status})${p.debt.length ? `\n  debt ${line(p.debt)}` : ""}${p.collateral.length ? `\n  collateral ${line(p.collateral)}` : ""}\n  health ${p.health === null ? "no debt" : fmt(p.health, 7)}\n  ${p.advice}`);
      if (p.move) console.log(`  move to ${p.move.toName}: flash loan ${line(p.move.flashLoan)}, health after ${p.move.healthAfter === null ? "?" : fmt(p.move.healthAfter, 7)}${p.move.blockers.length ? `, blocked: ${p.move.blockers.join("; ")}` : ""}`);
    }
  } else if (cmd === "moves") {
    const routers = [...new Set([...deploy.history.routers, ...deploy.routes.map((r) => r.router)])];
    const st = await moveStats(routers, [deploy.moveGuard.contract]);
    console.log(`Loan moves since ${st.fromAt?.slice(0, 10) ?? `ledger ${st.fromLedger}`} (RPC event window), read from chain events:`);
    console.log(`  ${st.moves} moves, ${st.wallets} wallets (${st.smartWallets} smart wallets), ${st.automatic} automatic through MoveGuard`);
    for (const m of st.latest) console.log(`  ${m.at}  ${m.borrower}  https://stellar.expert/explorer/testnet/tx/${m.hash}`);
    console.log("This includes the team's own test runs and every npm run demo.");
  } else console.log("usage:\n  switch exit <mainnet address>\n  switch prices\n  switch moves\n  switch keeper <smart wallet>\n  switch inspect <wallet>\n  switch quote <A> <B> --owner <wallet> [--buffer-bps 10]\n  switch compare <wallet>\n  switch watch <wallet> [--interval 30] [--once]\n  switch history <wallet>");
} catch (e) {
  console.error(`error: ${(e as Error).message}`);
  process.exitCode = 1;
}
