// PoolGuard: risk radar for a Blend pool + one owner. Read-only, runs while the app or CLI is open
// (no background daemon). Each scan is a snapshot; signals compare it with earlier scans.
import { xdr } from "@stellar/stellar-sdk";
import { SCALAR_12, SCALAR_7, addr, ceilDiv, fmt, getPosition, getReserve, read } from "./positions";
import { MAX_ORACLE_AGE, positionHealth } from "./risk";

interface PriceData { price: bigint; timestamp: bigint }
const stellarAsset = (a: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), addr(a)]);

export interface OracleRead { asset: string; price: bigint | null; ageSec: bigint | null; refPrice: bigint | null; devBps: bigint | null }
export interface UtilRead { asset: string; util: bigint; maxUtil: bigint } // 7 decimals
export interface PoolScan { pool: string; at: number; oracle: OracleRead[]; util: UtilRead[]; hf: bigint | null }
export type Level = "ok" | "warn" | "alert";
export interface Signal { level: Level; label: string; detail: string }

/** Thresholds. Defaults match the router (30 min oracle age, 1% deviation). */
export interface GuardPolicy {
  maxOracleAge: bigint;
  warnDevBps: bigint;
  alertDevBps: bigint;
  utilSpikeWarn: bigint; // utilization rise vs the lowest recent sample, 7 decimals (0.05 = 5 points)
  utilSpikeAlert: bigint;
  hfWarn: bigint;
  hfAlert: bigint;
  hfDropWarnBps: bigint; // HF fall vs the oldest recent sample
}
export const DEFAULT_POLICY: GuardPolicy = {
  maxOracleAge: MAX_ORACLE_AGE,
  warnDevBps: 50n,
  alertDevBps: 100n,
  utilSpikeWarn: 500_000n,
  utilSpikeAlert: 1_000_000n,
  hfWarn: 1_2500000n,
  hfAlert: 1_1000000n,
  hfDropWarnBps: 500n,
};

async function price(oracle: string, asset: string): Promise<PriceData | null> {
  try {
    const { value } = await read<PriceData | undefined>(oracle, "lastprice", stellarAsset(asset));
    return value ? { price: BigInt(value.price), timestamp: BigInt(value.timestamp) } : null;
  } catch {
    return null; // oracle trapping counts as "no price"
  }
}

/** One snapshot: pool oracle vs independent oracle per asset, utilization per asset, owner HF. */
export async function scanPool(pool: string, owner: string, refOracle: string, assets: string[]): Promise<PoolScan> {
  const now = BigInt(Math.floor(Date.now() / 1000));
  const { value: cfg } = await read<{ oracle: string }>(pool, "get_config");
  const oracle: OracleRead[] = [];
  const util: UtilRead[] = [];
  for (const asset of assets) {
    const [p, r, res] = await Promise.all([price(cfg.oracle, asset), price(refOracle, asset), getReserve(pool, asset)]);
    const dev = p && r && r.price > 0n ? ((p.price > r.price ? p.price - r.price : r.price - p.price) * 10_000n) / r.price : null;
    oracle.push({ asset, price: p?.price ?? null, ageSec: p ? (now > p.timestamp ? now - p.timestamp : 0n) : null, refPrice: r?.price ?? null, devBps: dev });
    const supplied = (BigInt(res.data.b_supply) * BigInt(res.data.b_rate)) / SCALAR_12;
    const borrowed = ceilDiv(BigInt(res.data.d_supply) * BigInt(res.data.d_rate), SCALAR_12);
    util.push({ asset, util: supplied > 0n ? (borrowed * SCALAR_7) / supplied : 0n, maxUtil: BigInt(res.config.max_util) });
  }
  let hf: bigint | null = null;
  try { hf = await positionHealth(await getPosition(pool, owner)); } catch { hf = null; }
  return { pool, at: Number(now), oracle, util, hf };
}

/** Signals for the latest scan, using earlier scans of the same pool (oldest first) for spikes and drift. */
export function assess(scan: PoolScan, history: PoolScan[], name: (a: string) => string = (a) => a, p: GuardPolicy = DEFAULT_POLICY): Signal[] {
  const out: Signal[] = [];
  const pct = (v: bigint) => `${fmt(v * 100n, 7).slice(0, -5)}%`;
  const hfText = (v: bigint) => fmt(v, 7).slice(0, -4);
  for (const o of scan.oracle) {
    if (o.price === null || o.ageSec === null) out.push({ level: "alert", label: `${name(o.asset)} oracle`, detail: "no price from the pool's oracle" });
    else if (o.ageSec > p.maxOracleAge) out.push({ level: "alert", label: `${name(o.asset)} oracle stale`, detail: `${o.ageSec}s old (max ${p.maxOracleAge}s)` });
    else if (o.ageSec * 2n > p.maxOracleAge) out.push({ level: "warn", label: `${name(o.asset)} oracle aging`, detail: `${o.ageSec}s old` });
    if (o.devBps === null) out.push({ level: "warn", label: `${name(o.asset)} price check`, detail: "independent oracle unavailable" });
    else if (o.devBps > p.alertDevBps) out.push({ level: "alert", label: `${name(o.asset)} price deviation`, detail: `${o.devBps} bps from the independent oracle` });
    else if (o.devBps > p.warnDevBps) out.push({ level: "warn", label: `${name(o.asset)} price deviation`, detail: `${o.devBps} bps from the independent oracle` });
  }
  for (const u of scan.util) {
    const past = history.flatMap((h) => h.util.filter((x) => x.asset === u.asset).map((x) => x.util));
    const low = past.length ? past.reduce((a, b) => (b < a ? b : a)) : u.util;
    const rise = u.util - low;
    if (u.util * 100n >= u.maxUtil * 95n) out.push({ level: "alert", label: `${name(u.asset)} utilization`, detail: `${pct(u.util)} of max ${pct(u.maxUtil)}: withdrawals may fail` });
    else if (rise > p.utilSpikeAlert) out.push({ level: "alert", label: `${name(u.asset)} utilization spike`, detail: `+${pct(rise)} to ${pct(u.util)}` });
    else if (rise > p.utilSpikeWarn) out.push({ level: "warn", label: `${name(u.asset)} utilization rising`, detail: `+${pct(rise)} to ${pct(u.util)}` });
  }
  if (scan.hf !== null) {
    if (scan.hf < p.hfAlert) out.push({ level: "alert", label: "Your health factor", detail: hfText(scan.hf) });
    else if (scan.hf < p.hfWarn) out.push({ level: "warn", label: "Your health factor", detail: hfText(scan.hf) });
    const first = history.find((h) => h.hf !== null)?.hf;
    if (first && scan.hf < first && ((first - scan.hf) * 10_000n) / first > p.hfDropWarnBps)
      out.push({ level: "warn", label: "Health factor falling", detail: `${hfText(first)} -> ${hfText(scan.hf)}` });
  }
  return out;
}

export const worst = (s: Signal[]): Level => (s.some((x) => x.level === "alert") ? "alert" : s.some((x) => x.level === "warn") ? "warn" : "ok");
