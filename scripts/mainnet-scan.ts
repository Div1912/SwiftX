// Read only scan of Blend V2 on Stellar Mainnet: how much borrowers could save a year by moving debt to a cheaper
// pool with room for it. Sends nothing and needs no keys. Writes apps/web/public/mainnet-scan.json for the app.
// Usage: npm run scan   (optional: SWITCH_MAINNET_RPC=<url>)
import { mkdirSync, writeFileSync } from "node:fs";

process.env.SWITCH_RPC = process.env.SWITCH_MAINNET_RPC ?? "https://mainnet.sorobanrpc.com";
process.env.SWITCH_PASSPHRASE = "Public Global Stellar Network ; September 2015";

// Imported after the env is set, because the SDK picks its network when it loads.
const { read, server, fmt } = await import("../sdk/positions");
const { planMoves, readPoolReserves, poolActivity, POOL_STATUS } = await import("../sdk/scan");
const { scValToNative } = await import("@stellar/stellar-sdk");
const { pctText } = await import("../sdk/rates");

// Blend V2 and V2.1 mainnet backstops, from docs.blend.capital/mainnet-deployments. Their reward zones list the pools.
const BACKSTOPS = {
  "v2": "CAQQR5SWBXKIGZKPBZDH3KM5GQ5GUTPKB7JAFCINLZBC5WXPJKRG3IM7",
  "v2.1": "CCS4AZ5ORM6VLLPJTJUFRNXWBMHOO3L5WHHRPL2ZMILE35ZDMQFHOQMJ",
};

// Blend V2 pools that the reward zones no longer list (most went On Ice or Frozen after Feb 2026). Gathered from
// public Stellar app configs; each one is checked on chain below (a contract that is not a Blend pool fails get_config).
const KNOWN_POOLS: Record<string, string> = {
  CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO: "Fixed v2.1",
  CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD: "Fixed",
  CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS: "YieldBlox",
  CAE7QVOMBLZ53CDRGK3UNRRHG5EZ5NQA7HHTFASEMYBWHG6MDFZTYHXC: "",
  CBYOBT7ZCCLQCBUYYIABZLSEGDPEUWXCUXQTZYOG3YBDR7U357D5ZIRF: "",
  CDMAVJPFXPADND3YRL4BSM3AKZWCTFMX27GLLXCML3PD62HEQS5FPVAI: "",
};

const usd = (v: bigint) => `$${Number(fmt(v, 7)).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

async function symbolOf(token: string): Promise<string> {
  try { const s = String((await read<string>(token, "symbol")).value); return s === "native" ? "XLM" : s; } catch { return token.slice(0, 6); }
}

async function main() {
  const ledger = (await server().getLatestLedger()).sequence;
  const pools = new Set<string>();
  for (const b of Object.values(BACKSTOPS)) {
    try { (await read<string[]>(b, "reward_zone")).value.forEach((p) => pools.add(p)); } catch (e) { console.error(`backstop ${b}: ${(e as Error).message.slice(0, 120)}`); }
  }
  const inZone = pools.size;
  Object.keys(KNOWN_POOLS).forEach((p) => pools.add(p));
  console.log(`Blend mainnet, ledger ${ledger}: ${inZone} pools in the backstop reward zones, ${pools.size} checked in all`);

  const reserves = [];
  const poolInfo: { pool: string; name: string; status: string; open: boolean; borrowedUsd: string }[] = [];
  const reservesByPool = new Map<string, Awaited<ReturnType<typeof readPoolReserves>>["reserves"]>();
  for (const p of [...pools]) {
    try {
      const { status, reserves: rs } = await readPoolReserves(p);
      reserves.push(...rs);
      reservesByPool.set(p, rs);
      let name = KNOWN_POOLS[p] ?? "";
      try { name = String((await read<string>(p, "name")).value) || name; } catch { /* keep */ }
      const borrowedUsd = rs.reduce((t, r) => t + (r.borrowed * r.price) / 10n ** BigInt(r.decimals), 0n);
      poolInfo.push({ pool: p, name, status: POOL_STATUS[status] ?? String(status), open: status <= 1, borrowedUsd: borrowedUsd.toString() });
      console.log(`  ${p.slice(0, 8)} ${name.padEnd(12)} ${(POOL_STATUS[status] ?? status).toString().padEnd(13)} ${rs.length} reserves, ${usd(borrowedUsd)} borrowed`);
    } catch (e) { pools.delete(p); console.error(`  ${p.slice(0, 8)} not a readable Blend pool: ${(e as Error).message.slice(0, 100)}`); }
  }

  // Real accounts that still owe in the closed pools, found from each pool's events in the RPC window (about 7 days).
  const s = server();
  let fromLedger = Math.max(1, ledger - 119_000);
  try { await s.getEvents({ startLedger: fromLedger, filters: [], limit: 1 }); } catch (e) {
    const m = /range:\s*(\d+)/.exec(String((e as Error).message)); if (m) fromLedger = Math.max(fromLedger, Number(m[1]) + 10);
  }
  const activity: Awaited<ReturnType<typeof poolActivity>>[] = [];
  for (const info of poolInfo.filter((x) => !x.open && BigInt(x.borrowedUsd) > 0n)) {
    const act = await poolActivity(info.pool, reservesByPool.get(info.pool) ?? [], fromLedger, ledger, async (start, end, cursor) => {
      const r = await s.getEvents(cursor
        ? { cursor, filters: [{ type: "contract", contractIds: [info.pool] }], limit: 1000 }
        : { startLedger: start, endLedger: end, filters: [{ type: "contract", contractIds: [info.pool] }], limit: 1000 });
      const nat = (v: unknown) => { try { return scValToNative(v as never); } catch { return null; } };
      return { events: r.events.map((e) => ({ id: e.id, tx: e.txHash, at: e.ledgerClosedAt, topics: e.topic.map(nat), value: nat(e.value) })), cursor: r.cursor, full: r.events.length === 1000 };
    });
    console.log(`  ${(info.name || info.pool.slice(0, 8)).padEnd(12)} last 7 days: ${usd(act.repaidUsd)} repaid by ${act.repayers} accounts, ${usd(act.collateralOutUsd)} collateral taken out by ${act.withdrawers}; ${act.owing.length} of the accounts seen still owe`);
    activity.push(act);
  }

  const unpriced = reserves.filter((r) => r.priceError && r.borrowed > 0n);
  if (unpriced.length) throw new Error(`no price for ${unpriced.map((r) => `${r.asset.slice(0, 6)} in ${r.pool.slice(0, 6)}`).join(", ")}; the RPC failed, so not writing a scan with missing values`);
  const noPrice = reserves.filter((r) => r.price === 0n && r.borrowed > 0n);
  if (noPrice.length) console.log(`  no oracle price (counted as $0): ${noPrice.map((r) => `${r.asset.slice(0, 6)} in ${r.pool.slice(0, 6)}`).join(", ")}`);

  const symbols: Record<string, string> = {};
  for (const a of new Set(reserves.map((r) => r.asset))) symbols[a] = await symbolOf(a);

  const { moves, assets } = planMoves(reserves);
  const total = assets.reduce((t, a) => t + a.savingsUsd, 0n);
  const borrowed = assets.reduce((t, a) => t + a.borrowedUsd, 0n);
  const movable = assets.reduce((t, a) => t + a.movableUsd, 0n);
  const stuck = assets.reduce((t, a) => t + a.stuckUsd, 0n);

  console.log(`\nBorrowed across these pools: ${usd(borrowed)}`);
  console.log(`Debt in pools that are On Ice or Frozen (can repay and leave, cannot borrow more): ${usd(stuck)}`);
  console.log(`Debt that could move to a cheaper pool with room: ${usd(movable)}`);
  console.log(`Yearly interest saved if it moved: ${usd(total)}\n`);
  for (const a of assets.filter((x) => x.savingsUsd > 0n)) console.log(`  ${symbols[a.asset].padEnd(6)} ${usd(a.movableUsd)} movable, saves ${usd(a.savingsUsd)} a year`);
  for (const m of moves.slice(0, 10)) console.log(`  ${symbols[m.asset]} ${usd(m.amountUsd)} ${m.from.slice(0, 6)} (${pctText(m.apyFrom)}) to ${m.to.slice(0, 6)} (${pctText(m.apyTo)})`);

  const big = (v: bigint) => v.toString();
  mkdirSync("apps/web/public", { recursive: true });
  writeFileSync("apps/web/public/mainnet-scan.json", JSON.stringify({
    network: "mainnet", ledger, at: new Date().toISOString(), rpc: process.env.SWITCH_RPC, backstops: BACKSTOPS,
    pools: poolInfo,
        activityWindow: { fromLedger, toLedger: ledger },
    activity: activity.map((x) => ({
      pool: x.pool, biggestRepay: x.biggestRepay && { usd: big(x.biggestRepay.usd), at: x.biggestRepay.at }, repaidUsd: big(x.repaidUsd), repayers: x.repayers, collateralOutUsd: big(x.collateralOutUsd), withdrawers: x.withdrawers,
      // Accounts are counted, not named: they are people's positions, and the page needs only the totals.
      owingAccounts: x.owing.length, owingDebtUsd: big(x.owing.reduce((t, a) => t + a.debtUsd, 0n)),
    })),
    totals: { borrowedUsd: big(borrowed), stuckUsd: big(stuck), movableUsd: big(movable), savingsUsdPerYear: big(total) },
    assets: assets.map((a) => ({ asset: a.asset, symbol: symbols[a.asset], pools: a.pools, borrowedUsd: big(a.borrowedUsd), stuckUsd: big(a.stuckUsd), movableUsd: big(a.movableUsd), savingsUsdPerYear: big(a.savingsUsd) })),
    moves: moves.map((m) => ({ asset: m.asset, symbol: symbols[m.asset], from: m.from, to: m.to, amountUsd: big(m.amountUsd), apyFrom: big(m.apyFrom), apyTo: big(m.apyTo), savingsUsdPerYear: big(m.savingsUsd) })),
    note: "USD values have 7 decimals. Read only. Assumes the cheaper pool also accepts each borrower's collateral; counts savings at the cheaper pool's rate after the move.",
  }, null, 2) + "\n");
  console.log("\nwrote apps/web/public/mainnet-scan.json");
}

main().catch((e) => { console.error(e); process.exit(1); });
