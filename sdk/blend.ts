// How much a Blend pool will actually lend right now. Blend refuses a borrow that would push the reserve's
// utilization above max_util, even when the pool still holds cash and the borrower has plenty of collateral.
// Integer math only: token base units and 7-decimal ratios (max_util 9_500_000 = 95%).
import { SCALAR_7 } from "./positions";

export interface PoolRoom { supplied: bigint; borrowed: bigint; available: bigint; maxUtil: bigint }

/** pool_util_headroom = max(0, floor(total_supply * max_util / 100%) - total_debt). */
export function poolUtilHeadroom(m: Pick<PoolRoom, "supplied" | "borrowed" | "maxUtil">): bigint {
  const ceiling = (m.supplied * m.maxUtil) / SCALAR_7;
  return ceiling > m.borrowed ? ceiling - m.borrowed : 0n;
}

export interface Borrowable {
  amount: bigint; // min(collateral-safe cap, pool cash, utilization headroom), never negative
  poolRoom: bigint; // what the pool itself can lend: min(cash, headroom)
  cappedByPool: boolean; // true when the pool, not the borrower's collateral, is what limits the amount
}

/** Interest keeps accruing between the quote and the signature, so a borrow of the last stroop of headroom would fail
 *  a minute later. Keep 0.001% of the pool's debt aside (under a cent per 1,000 USDC). */
const accrualBuffer = (m: PoolRoom) => m.borrowed / 100_000n;

/** effective_borrowable = min(collateral_safe_cap, raw_pool_cash, pool_util_headroom). */
export function effectiveBorrowable(collateralSafeCap: bigint, m: PoolRoom): Borrowable {
  const raw = poolUtilHeadroom(m) - accrualBuffer(m), head = raw > 0n ? raw : 0n, cash = m.available > 0n ? m.available : 0n;
  const poolRoom = cash < head ? cash : head;
  const safe = collateralSafeCap > 0n ? collateralSafeCap : 0n;
  return { amount: safe < poolRoom ? safe : poolRoom, poolRoom, cappedByPool: poolRoom < safe };
}

/** The badge shown when a pool, not the borrower, is the limit. */
export const poolCapText = (pool: string, other: string) => `${pool} near max utilization: switch to ${other} for higher capacity`;
