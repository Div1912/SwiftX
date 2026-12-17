// Rescue policy: the user's own rules for when to move a loan and where it may go.
// Evaluated client-side; it never signs anything. The user still reviews and signs every migration.
import { SCALAR_7 } from "./positions";
import type { Candidate } from "./discover";
import type { Signal } from "./guard";

export interface RescuePolicy {
  triggerHf: bigint; // act when HF on the source pool falls below this (7 decimals)
  minHfAfter: bigint; // required HF on the destination after the move
  maxBorrowApy: bigint; // act when the source borrow APY is above this; never move to a pool above it
  allowedPools: string[]; // empty = any pool with a SWITCH router
  onRadarAlert: boolean; // act when PoolGuard raises an alert on the source pool
}

export const DEFAULT_RESCUE: RescuePolicy = {
  triggerHf: 1_2500000n,
  minHfAfter: 1_5000000n,
  maxBorrowApy: 1_000000n, // 10%
  allowedPools: [],
  onRadarAlert: true,
};

export interface PolicyState { hf: bigint | null; sourceBorrowApy: bigint | null; sourceSignals: Signal[] }
export interface PolicyResult { triggered: boolean; reasons: string[]; pick: Candidate | null; rejected: { pool: string; why: string }[] }

const hfText = (v: bigint) => `${v / SCALAR_7}.${((v % SCALAR_7) / 10_000n).toString().padStart(3, "0")}`;
const pct = (v: bigint) => `${(v * 100n) / SCALAR_7}.${(((v * 10_000n) / SCALAR_7) % 100n).toString().padStart(2, "0")}%`;

/** Is the policy triggered, and which destination (if any) satisfies every rule? */
export function evaluatePolicy(p: RescuePolicy, s: PolicyState, candidates: Candidate[]): PolicyResult {
  const reasons: string[] = [];
  if (s.hf !== null && s.hf < p.triggerHf) reasons.push(`health factor ${hfText(s.hf)} is below your trigger ${hfText(p.triggerHf)}`);
  if (s.sourceBorrowApy !== null && s.sourceBorrowApy > p.maxBorrowApy) reasons.push(`borrow APY ${pct(s.sourceBorrowApy)} is above your max ${pct(p.maxBorrowApy)}`);
  if (p.onRadarAlert) s.sourceSignals.filter((x) => x.level === "alert").forEach((x) => reasons.push(`PoolGuard: ${x.label}`));

  const rejected: { pool: string; why: string }[] = [];
  let pick: Candidate | null = null;
  for (const c of candidates) {
    const why =
      c.blockReasons[0] ??
      (p.allowedPools.length && !p.allowedPools.includes(c.rates.pool) ? "not in your allowed pools" : null) ??
      (c.borrowApyAfter > p.maxBorrowApy ? `borrow APY after ${pct(c.borrowApyAfter)} is above your max` : null) ??
      (c.route && c.route.hf < p.minHfAfter ? `health factor after ${hfText(c.route.hf)} is below your ${hfText(p.minHfAfter)}` : null);
    if (why) rejected.push({ pool: c.rates.pool, why });
    else if (!pick) pick = c;
  }
  return { triggered: reasons.length > 0, reasons, pick, rejected };
}

/** localStorage round-trip (bigints as strings). Bad or missing data falls back to the default. */
export function savePolicy(p: RescuePolicy): string {
  return JSON.stringify(p, (_, v) => (typeof v === "bigint" ? v.toString() : v));
}
export function loadPolicy(raw: string | null): RescuePolicy {
  if (!raw) return DEFAULT_RESCUE;
  try {
    const o = JSON.parse(raw);
    return {
      triggerHf: BigInt(o.triggerHf), minHfAfter: BigInt(o.minHfAfter), maxBorrowApy: BigInt(o.maxBorrowApy),
      allowedPools: Array.isArray(o.allowedPools) ? o.allowedPools.map(String) : [], onRadarAlert: !!o.onRadarAlert,
    };
  } catch {
    return DEFAULT_RESCUE;
  }
}
