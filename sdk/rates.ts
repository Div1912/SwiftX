// Blend V2 interest model (pool/src/pool/interest.rs), integer math only. All rates are 7 decimals (1_0000000 = 100%).
import { SCALAR_12, SCALAR_7, ceilDiv } from "./positions";

export interface RateConfig { util: number; max_util: number; r_base: number; r_one: number; r_two: number; r_three: number }
export interface RateData { b_rate: bigint | string; b_supply: bigint | string; d_rate: bigint | string; d_supply: bigint | string; ir_mod: bigint | string }

const FULL_UTIL_CUTOFF = 9_500_000n; // Blend: the third (steep) leg starts at 95%

export function utilization(d: RateData): bigint {
  const supplied = (BigInt(d.b_supply) * BigInt(d.b_rate)) / SCALAR_12;
  const borrowed = ceilDiv(BigInt(d.d_supply) * BigInt(d.d_rate), SCALAR_12);
  return supplied > 0n ? (borrowed * SCALAR_7) / supplied : 0n;
}

/** Borrow APR at a given utilization (defaults to the reserve's current one). */
export function borrowApr(c: RateConfig, d: RateData, util = utilization(d)): bigint {
  const target = BigInt(c.util), irMod = BigInt(d.ir_mod);
  const [rb, r1, r2, r3] = [c.r_base, c.r_one, c.r_two, c.r_three].map(BigInt);
  if (util <= target) {
    const base = (util * r1) / target + rb;
    return (base * irMod) / SCALAR_7;
  }
  if (util <= FULL_UTIL_CUTOFF) {
    const base = ((util - target) * r2) / (FULL_UTIL_CUTOFF - target) + r1 + rb;
    return (base * irMod) / SCALAR_7;
  }
  const extra = ((util - FULL_UTIL_CUTOFF) * r3) / (SCALAR_7 - FULL_UTIL_CUTOFF);
  return extra + ((r2 + r1 + rb) * irMod) / SCALAR_7;
}

/** Supply APR earned by b-token holders (lenders and collateral): borrow APR * util * (1 - backstop take rate). */
export function supplyApr(c: RateConfig, d: RateData, bstopRate: bigint, util = utilization(d)): bigint {
  return (((borrowApr(c, d, util) * util) / SCALAR_7) * (SCALAR_7 - bstopRate)) / SCALAR_7;
}

/** APR -> APY with continuous compounding, e^r - 1, by a 6-term series (exact enough below 100%). */
export function toApy(apr: bigint): bigint {
  let term = apr, sum = apr;
  for (let k = 2n; k <= 6n; k++) {
    term = (term * apr) / (SCALAR_7 * k);
    sum += term;
  }
  return sum;
}

export const pctText = (v: bigint) => {
  const bp = (v * 10_000n) / SCALAR_7; // basis points
  const sign = bp < 0n ? "-" : "";
  const a = bp < 0n ? -bp : bp;
  return `${sign}${a / 100n}.${(a % 100n).toString().padStart(2, "0")}%`;
};
