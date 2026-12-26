// Market scan: how much Blend borrowers could save a year by moving debt to a cheaper pool that has room for it.
// Pure planning math (planMoves) is separate from chain reads (readPoolReserves) so it can be tested offline.
// Integer math only. Rates are 7 decimals (1_0000000 = 100%); USD values are 7 decimals.
import { xdr } from "@stellar/stellar-sdk";
import { NET, SCALAR_12, SCALAR_7, addr, ceilDiv, readOn, type Net } from "./positions";
import { borrowApr, toApy, type RateConfig, type RateData } from "./rates";

export interface PoolReserve {
  pool: string;
  asset: string;
  decimals: number;
  price: bigint; // USD, 7 decimals, from the pool's own oracle; 0 = unknown
  supplied: bigint; // underlying units
  borrowed: bigint; // underlying units
  config: RateConfig; // includes max_util
  data: RateData;
  priceError?: boolean; // every read of the oracle failed (an oracle that answers with no price leaves this false)
  index?: number; // reserve index in the pool's position maps
  c_factor?: number; // collateral factor, 7 decimals
  l_factor?: number; // liability factor, 7 decimals
  /** Pool takes new borrowing (Blend status Active). On Ice and Frozen pools only let debt leave. Default true. */
  open?: boolean;
}

export interface Move {
  asset: string;
  from: string;
  to: string;
  amount: bigint; // underlying units
  amountUsd: bigint;
  apyFrom: bigint; // source borrow APY now
  apyTo: bigint; // destination borrow APY after this move
  savingsUsd: bigint; // per year
}

export interface AssetSummary { asset: string; pools: number; borrowedUsd: bigint; stuckUsd: bigint; movableUsd: bigint; savingsUsd: bigint }

/** Minimum gap between source and destination APY, so tiny differences are not counted. */
export const MIN_GAP = 10_000n; // 0.10%

const usd = (amount: bigint, price: bigint, decimals: number) => (amount * price) / 10n ** BigInt(decimals);

/** Utilization once `extra` more is borrowed. */
function utilAfter(r: PoolReserve, borrowedNow: bigint, extra: bigint): bigint {
  return r.supplied > 0n ? ((borrowedNow + extra) * SCALAR_7) / r.supplied : SCALAR_7;
}

/** Room left under the reserve's max utilization. */
export function roomOf(r: PoolReserve, borrowedNow: bigint = r.borrowed): bigint {
  const cap = (r.supplied * BigInt(r.config.max_util)) / SCALAR_7;
  return cap > borrowedNow ? cap - borrowedNow : 0n;
}

export const apyAt = (r: PoolReserve, util: bigint) => toApy(borrowApr(r.config, r.data, util));

/**
 * Greedy plan per asset: the most expensive debt moves first, into the cheapest pool with room, and only as much as
 * keeps the destination at least MIN_GAP cheaper than the source after the move. Each destination's room is used once.
 * Savings are counted at the destination's rate after the move, and the source pool getting cheaper is ignored, so the
 * figure leans low. It assumes the destination also accepts each borrower's collateral, which the scan cannot see.
 */
export function planMoves(reserves: PoolReserve[]): { moves: Move[]; assets: AssetSummary[] } {
  const moves: Move[] = [];
  const assets: AssetSummary[] = [];
  const byAsset = new Map<string, PoolReserve[]>();
  for (const r of reserves) byAsset.set(r.asset, [...(byAsset.get(r.asset) ?? []), r]);

  for (const [asset, list] of byAsset) {
    const borrowedNow = new Map(list.map((r) => [r.pool, r.borrowed]));
    const apyNow = (r: PoolReserve) => apyAt(r, utilAfter(r, borrowedNow.get(r.pool)!, 0n));
    const sources = [...list].filter((r) => r.borrowed > 0n).sort((a, b) => (apyNow(b) > apyNow(a) ? 1 : -1));
    let movable = 0n, savings = 0n;
    for (const s of sources) {
      let left = s.borrowed;
      const apyFrom = apyNow(s);
      const dests = list.filter((d) => d.pool !== s.pool && d.open !== false).sort((a, b) => (apyNow(a) > apyNow(b) ? 1 : -1));
      for (const d of dests) {
        if (left <= 0n) break;
        const now = borrowedNow.get(d.pool)!;
        let hi = left < roomOf(d, now) ? left : roomOf(d, now);
        if (hi <= 0n || apyAt(d, utilAfter(d, now, 0n)) + MIN_GAP > apyFrom) continue;
        // largest amount that keeps the destination at least MIN_GAP cheaper after the move
        let lo = 0n;
        while (lo < hi) {
          const mid = (lo + hi + 1n) / 2n;
          if (apyAt(d, utilAfter(d, now, mid)) + MIN_GAP <= apyFrom) lo = mid; else hi = mid - 1n;
        }
        if (lo <= 0n) continue;
        const apyTo = apyAt(d, utilAfter(d, now, lo));
        const amountUsd = usd(lo, s.price, s.decimals);
        const savingsUsd = (amountUsd * (apyFrom - apyTo)) / SCALAR_7;
        moves.push({ asset, from: s.pool, to: d.pool, amount: lo, amountUsd, apyFrom, apyTo, savingsUsd });
        borrowedNow.set(d.pool, now + lo);
        left -= lo;
        movable += amountUsd;
        savings += savingsUsd;
      }
    }
    const borrowedUsd = list.reduce((t, r) => t + usd(r.borrowed, r.price, r.decimals), 0n);
    const stuckUsd = list.filter((r) => r.open === false).reduce((t, r) => t + usd(r.borrowed, r.price, r.decimals), 0n);
    assets.push({ asset, pools: list.length, borrowedUsd, stuckUsd, movableUsd: movable, savingsUsd: savings });
  }
  assets.sort((a, b) => (b.savingsUsd > a.savingsUsd ? 1 : -1));
  return { moves, assets };
}

// ---------- chain reads ----------
interface RawReserve { asset: string; config: RateConfig & { decimals: number; index: number; c_factor: number; l_factor: number }; data: RateData }
interface PoolConfig { oracle: string; status: number | bigint }

const stellarAsset = (a: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), addr(a)]);

/** Blend pool status codes (pool/src/pool/status.rs). */
export const POOL_STATUS = ["Admin Active", "Active", "Admin On Ice", "On Ice", "Admin Frozen", "Frozen", "Setup"];

/**
 * Every reserve of a Blend V2 pool, priced in USD by the pool's own oracle. A pool that is not Active (On Ice or
 * Frozen) is still read, because its borrowers can repay and leave, but it is marked closed so nothing moves into it.
 * A pool still in Setup is skipped.
 */
export async function readPoolReserves(pool: string, net: Net = NET): Promise<{ status: number; reserves: PoolReserve[] }> {
  const read = <T,>(c: string, fn: string, ...a: xdr.ScVal[]) => readOn<T>(net, c, fn, ...a);
  const { value: cfg } = await read<PoolConfig>(pool, "get_config");
  const status = Number(cfg.status);
  if (status >= 6) return { status, reserves: [] };
  const { value: list } = await read<string[]>(pool, "get_reserve_list");
  let oracleDecimals = 7;
  try { oracleDecimals = Number((await read<number>(cfg.oracle, "decimals")).value); } catch { /* keep 7 */ }
  const out: PoolReserve[] = [];
  for (const asset of list) {
    const { value: r } = await read<RawReserve>(pool, "get_reserve", addr(asset));
    let price = 0n, priceError = true;
    for (let attempt = 0; attempt < 3 && price === 0n; attempt++) { // an RPC hiccup must not read as a zero price
      try {
        const { value: p } = await read<{ price: bigint } | undefined>(cfg.oracle, "lastprice", stellarAsset(asset));
        priceError = false;
        if (p) price = oracleDecimals >= 7 ? BigInt(p.price) / 10n ** BigInt(oracleDecimals - 7) : BigInt(p.price) * 10n ** BigInt(7 - oracleDecimals);
        else break; // the oracle has no price for this asset
      } catch (e) {
        // The oracle itself refused (a dead or stale feed): that is a real "no price". Anything else is the network.
        if (/HostError|Error\(/.test(String((e as Error).message))) { priceError = false; break; }
      }
    }
    out.push({
      pool, asset, decimals: r.config.decimals, price,
      supplied: (BigInt(r.data.b_supply) * BigInt(r.data.b_rate)) / SCALAR_12,
      borrowed: ceilDiv(BigInt(r.data.d_supply) * BigInt(r.data.d_rate), SCALAR_12),
      config: r.config, data: r.data, open: status <= 1,
      priceError: price === 0n && priceError, index: Number(r.config.index), c_factor: Number(r.config.c_factor), l_factor: Number(r.config.l_factor),
    });
  }
  return { status, reserves: out };
}

// ---------- accounts that still owe in a pool ----------
export interface DebtAccount { address: string; pool: string; debtUsd: bigint; collateralUsd: bigint; health: bigint | null }

type Positions = { liabilities: unknown; collateral: unknown };
const entries = (m: unknown): [number, bigint][] =>
  m instanceof Map ? [...m.entries()].map(([k, v]) => [Number(k), BigInt(v)]) : Object.entries((m ?? {}) as Record<string, bigint>).map(([k, v]) => [Number(k), BigInt(v)]);

/** Health factor of one position with Blend's factors: (collateral x c_factor) / (debt / l_factor), 7 decimals. */
export function scanHealth(p: Positions, reserves: PoolReserve[]): { debtUsd: bigint; collateralUsd: bigint; health: bigint | null } {
  const byIndex = new Map(reserves.map((r) => [r.index, r]));
  let debtUsd = 0n, collUsd = 0n, collEff = 0n, debtEff = 0n;
  for (const [i, d] of entries(p.liabilities)) {
    const r = byIndex.get(i); if (!r) continue;
    const v = usd(ceilDiv(d * BigInt(r.data.d_rate), SCALAR_12), r.price, r.decimals);
    debtUsd += v; debtEff += (v * SCALAR_7) / BigInt(r.l_factor || 1);
  }
  for (const [i, c] of entries(p.collateral)) {
    const r = byIndex.get(i); if (!r) continue;
    const v = usd((c * BigInt(r.data.b_rate)) / SCALAR_12, r.price, r.decimals);
    collUsd += v; collEff += (v * BigInt(r.c_factor ?? 0)) / SCALAR_7;
  }
  return { debtUsd, collateralUsd: collUsd, health: debtEff > 0n ? (collEff * SCALAR_7) / debtEff : null };
}

export interface PoolActivity {
  pool: string;
  owing: DebtAccount[]; // accounts seen in the window that still owe here
  repaidUsd: bigint; repayers: number; // debt repaid in the window, and by how many accounts
  collateralOutUsd: bigint; withdrawers: number; // collateral taken out in the window, and by how many accounts
  biggestRepay: { account: string; usd: bigint; tx: string; at: string } | null;
}
type EventPage = { events: { id: string; tx: string; at: string; topics: unknown[]; value: unknown }[]; cursor?: string; full: boolean };

/**
 * What borrowers did in `pool` during [fromLedger, toLedger], from the pool's own events: how much debt they repaid,
 * how much collateral they took out, and which accounts still owe (every address in an event topic that is not a
 * reserve token, read one by one with get_positions). Accounts that did nothing in the window are not found, so the
 * owing list is a floor, not a census.
 */
export async function poolActivity(pool: string, reserves: PoolReserve[], fromLedger: number, toLedger: number,
  getEvents: (start: number, end: number, cursor?: string) => Promise<EventPage>): Promise<PoolActivity> {
  const byAsset = new Map(reserves.map((r) => [r.asset, r]));
  const seen = new Set<string>();
  const repayers = new Set<string>(), withdrawers = new Set<string>();
  let repaidUsd = 0n, collateralOutUsd = 0n;
  let biggestRepay: PoolActivity["biggestRepay"] = null;
  const counted = new Set<string>(); // windows share their edge ledger, so an event can come back twice
  for (let start = fromLedger; start <= toLedger; start += 9_000) {
    let cursor: string | undefined;
    for (;;) {
      const page = await getEvents(start, Math.min(start + 9_000, toLedger + 1), cursor);
      for (const { id, tx, at, topics: t, value } of page.events) {
        if (counted.has(id)) continue;
        counted.add(id);
        for (const x of t) if (typeof x === "string" && /^[GC][A-Z2-7]{55}$/.test(x) && !byAsset.has(x) && x !== pool) seen.add(x);
        const r = byAsset.get(String(t[1])), who = String(t[2] ?? "");
        const amount = Array.isArray(value) ? BigInt(value[0] as bigint) : 0n;
        if (!r) continue;
        if (t[0] === "repay") {
          const v = usd(amount, r.price, r.decimals);
          repaidUsd += v; repayers.add(who);
          if (!biggestRepay || v > biggestRepay.usd) biggestRepay = { account: who, usd: v, tx, at };
        }
        if (t[0] === "withdraw_collateral") { collateralOutUsd += usd(amount, r.price, r.decimals); withdrawers.add(who); }
      }
      if (!page.full || !page.cursor) break;
      cursor = page.cursor;
    }
  }
  const owing: DebtAccount[] = [];
  const list = [...seen];
  for (let i = 0; i < list.length; i += 8) {
    await Promise.all(list.slice(i, i + 8).map(async (a) => {
      try {
        const { value } = await readOn<Positions>(NET, pool, "get_positions", addr(a));
        const h = scanHealth(value, reserves);
        if (h.debtUsd > 0n) owing.push({ address: a, pool, ...h });
      } catch { /* not readable: skip */ }
    }));
  }
  owing.sort((a, b) => (b.debtUsd > a.debtUsd ? 1 : -1));
  return { pool, owing, repaidUsd, repayers: repayers.size, collateralOutUsd, withdrawers: withdrawers.size, biggestRepay };
}
