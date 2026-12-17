// SWITCH V2: credit math (stress-adjusted capacity, payment split, Cashflow Shield repay) and Blend action builders
// (open position, repay). Integer math only: raw token units and 7-decimal oracle/factor scalars, no floats.
// Everything here is an ESTIMATE for the UI; Blend (and later the credit router) enforce on chain.
import { nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { SCALAR_7, addr, ceilDiv, getPosition, read, type Position } from "./positions";

// ---------- pricing and health ----------
const stellarAsset = (a: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), addr(a)]);
interface PriceData { price: bigint; timestamp: bigint }

/** A position line with its oracle price (7 decimals, base currency per whole token) and Blend factors (7 decimals). */
export interface PricedLine { asset: string; decimals: number; collateral: bigint; debt: bigint; cFactor: number; lFactor: number; price: bigint }
export interface Health { C: bigint; L: bigint; hf: bigint | null } // effective collateral / liability in oracle base units

/** C = sum(collateral * price * c_factor), L = sum(debt * price / l_factor), HF = C / L (null when no debt). */
export function healthOf(lines: PricedLine[]): Health {
  let C = 0n, L = 0n;
  for (const l of lines) {
    const scale = 10n ** BigInt(l.decimals);
    C += (((l.collateral * l.price) / scale) * BigInt(l.cFactor)) / SCALAR_7;
    L += ceilDiv(((l.debt * l.price) / scale) * SCALAR_7, BigInt(l.lFactor));
  }
  return { C, L, hf: L > 0n ? (C * SCALAR_7) / L : null };
}

export interface Risk {
  pool: string;
  ledger: number;
  lines: PricedLine[];
  health: Health;
  oldestPriceSec: bigint | null; // age of the stalest price used
  unpriced: string[]; // assets with no oracle price (HF unavailable when non-empty)
}

/** Position of `owner` on `pool` priced by the pool's own oracle. Never fakes a price: missing prices are listed. */
export async function readRisk(pool: string, owner: string, position?: Position): Promise<Risk> {
  const p = position ?? (await getPosition(pool, owner));
  const { value: cfg } = await read<{ oracle: string }>(pool, "get_config");
  const now = BigInt(Math.floor(Date.now() / 1000));
  const lines: PricedLine[] = [];
  const unpriced: string[] = [];
  let oldest: bigint | null = null;
  for (const l of p.lines) {
    let price = 0n;
    try {
      const { value } = await read<PriceData | undefined>(cfg.oracle, "lastprice", stellarAsset(l.asset));
      if (value && BigInt(value.price) > 0n) {
        price = BigInt(value.price);
        const age = now > BigInt(value.timestamp) ? now - BigInt(value.timestamp) : 0n;
        if (oldest === null || age > oldest) oldest = age;
      }
    } catch { /* oracle trapped: treated as no price */ }
    if (price === 0n) unpriced.push(l.asset);
    lines.push({ asset: l.asset, decimals: l.decimals, collateral: l.collateral, debt: l.debt, cFactor: l.cFactor, lFactor: l.lFactor, price });
  }
  return { pool, ledger: p.ledger, lines, health: healthOf(lines), oldestPriceSec: oldest, unpriced };
}

// ---------- stress-adjusted credit capacity ----------
export interface Stress { shockBps: bigint; minHf: bigint } // collateral drawdown and the HF that must survive it
export const DEFAULT_STRESS: Stress = { shockBps: 2000n, minHf: 1_3000000n }; // 20% drawdown, stressed HF >= 1.30 (configurable, not a guarantee)

export interface Capacity {
  stressedC: bigint; // Cs = C * (1 - shock)
  stressedHf: bigint | null; // HF after the shock at the current debt
  maxExtra: bigint; // Bmax in debt-token units, rounded down; 0 when already under the bound
  eligible: bigint; // min(Bmax, liquidity, user max)
}
/** Bmax = max(0, (Cs / minHf - L) * l_factor / price_debt). `debt` describes the asset that would be borrowed. */
export function stressedCapacity(
  h: { C: bigint; L: bigint },
  debt: { price: bigint; decimals: number; lFactor: number },
  stress: Stress = DEFAULT_STRESS,
  caps: { liquidity?: bigint; userMax?: bigint } = {},
): Capacity {
  const stressedC = (h.C * (10_000n - stress.shockBps)) / 10_000n;
  const stressedHf = h.L > 0n ? (stressedC * SCALAR_7) / h.L : null;
  const maxL = (stressedC * SCALAR_7) / stress.minHf; // effective liability the stressed collateral can carry
  const head = maxL > h.L ? maxL - h.L : 0n;
  const maxExtra = debt.price > 0n ? (((head * BigInt(debt.lFactor)) / SCALAR_7) * 10n ** BigInt(debt.decimals)) / debt.price : 0n;
  let eligible = maxExtra;
  if (caps.liquidity !== undefined && caps.liquidity < eligible) eligible = caps.liquidity < 0n ? 0n : caps.liquidity;
  if (caps.userMax !== undefined && caps.userMax < eligible) eligible = caps.userMax < 0n ? 0n : caps.userMax;
  return { stressedC, stressedHf, maxExtra, eligible };
}

// ---------- payment split (A4: cash-only never touches lending) ----------
export interface Split { cash: bigint; borrow: bigint; route: "cash" | "credit" }
export function splitPayment(payment: bigint, spendable: bigint): Split {
  const cash = payment < spendable ? payment : spendable < 0n ? 0n : spendable;
  const borrow = payment - cash;
  return { cash, borrow, route: borrow === 0n ? "cash" : "credit" };
}

// ---------- Cashflow Shield: bounded repayment suggestion ----------
export interface RepayInput {
  debt: bigint; // debt in units of the debt asset
  decimals: number;
  price: bigint; // debt price, 7 decimals
  lFactor: number;
  C: bigint; // effective collateral, oracle base units
  targetHf: bigint; // 7 decimals
  spendable: bigint; // live spendable wallet balance of the debt asset (source of truth)
  protectedCash?: bigint; // never spend below this
  limit?: bigint; // user repay limit
  settled?: bigint; // selected settled receipt amount
}
export interface RepayQuote {
  needed: bigint; // Rneeded rounded up to base units (0 when the target is already met)
  cap: bigint; // Rcap
  repay: bigint; // R = min(needed, cap)
  newHf: bigint | null; // null = debt fully cleared ("No debt")
  cleared: boolean;
  reachesTarget: boolean;
  gap: bigint; // units still missing to reach the target when the cap binds
}
const effLiability = (units: bigint, i: Pick<RepayInput, "decimals" | "price" | "lFactor">) =>
  ceilDiv(units * i.price * SCALAR_7, 10n ** BigInt(i.decimals) * BigInt(i.lFactor));
const min = (...v: bigint[]) => v.reduce((a, b) => (b < a ? b : a));

/** HF and cleared state after repaying `amount` (clamped to the debt). Used for manual amounts too. */
export function repayEffect(i: RepayInput, amount: bigint): { repay: bigint; newHf: bigint | null; cleared: boolean } {
  const repay = min(amount < 0n ? 0n : amount, i.debt);
  const left = i.debt - repay;
  if (left === 0n) return { repay, newHf: null, cleared: true };
  return { repay, newHf: (i.C * SCALAR_7) / effLiability(left, i), cleared: false };
}

/** Rneeded = max(0, (L - C / targetHF) * l_factor / price); R = min(ceil(Rneeded), Rcap). */
export function quoteRepay(i: RepayInput): RepayQuote {
  const L = effLiability(i.debt, i);
  const allowedL = (i.C * SCALAR_7) / i.targetHf;
  const needBase = L > allowedL ? L - allowedL : 0n;
  const needed = i.price > 0n ? ceilDiv(needBase * BigInt(i.lFactor) * 10n ** BigInt(i.decimals), SCALAR_7 * i.price) : 0n;
  const free = i.spendable - (i.protectedCash ?? 0n);
  const caps = [i.debt, i.spendable < 0n ? 0n : i.spendable, free < 0n ? 0n : free];
  if (i.limit !== undefined) caps.push(i.limit < 0n ? 0n : i.limit);
  if (i.settled !== undefined) caps.push(i.settled < 0n ? 0n : i.settled);
  const cap = min(...caps);
  const fx = repayEffect(i, min(needed, cap));
  const reachesTarget = fx.cleared || (fx.newHf !== null && fx.newHf >= i.targetHf);
  return { needed, cap, repay: fx.repay, newHf: fx.newHf, cleared: fx.cleared, reachesTarget, gap: reachesTarget ? 0n : needed - fx.repay };
}

// ---------- Blend action builders (standard pool.submit, borrower is owner, spender and recipient) ----------
export const REQUEST = { Supply: 0, Withdraw: 1, SupplyCollateral: 2, WithdrawCollateral: 3, Borrow: 4, Repay: 5 } as const;
export interface BlendRequest { type: number; asset: string; amount: bigint }

/** Soroban struct vec: each Request is a map with sorted symbol keys (address, amount, request_type). */
export function blendRequests(reqs: BlendRequest[]): xdr.ScVal {
  const entry = (k: string, v: xdr.ScVal) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: v });
  return xdr.ScVal.scvVec(reqs.map((r) => xdr.ScVal.scvMap([
    entry("address", addr(r.asset)),
    entry("amount", nativeToScVal(r.amount, { type: "i128" })),
    entry("request_type", xdr.ScVal.scvU32(r.type)),
  ])));
}
/** Args of pool.submit(from, spender, to, requests) with one account in all three roles. */
export const submitArgs = (owner: string, reqs: BlendRequest[]): xdr.ScVal[] => [addr(owner), addr(owner), addr(owner), blendRequests(reqs)];

/** Open position: supply collateral, optionally borrow debt in the same call. */
export function openPositionRequests(collAsset: string, collAmount: bigint, borrow?: { asset: string; amount: bigint }): BlendRequest[] {
  if (collAmount <= 0n) throw new Error("collateral amount must be positive");
  const reqs: BlendRequest[] = [{ type: REQUEST.SupplyCollateral, asset: collAsset, amount: collAmount }];
  if (borrow && borrow.amount > 0n) reqs.push({ type: REQUEST.Borrow, asset: borrow.asset, amount: borrow.amount });
  return reqs;
}
export function repayRequests(debtAsset: string, amount: bigint): BlendRequest[] {
  if (amount <= 0n) throw new Error("repay amount must be positive");
  return [{ type: REQUEST.Repay, asset: debtAsset, amount }];
}

/** Live spendable balance of a token (SAC or Soroban token) for an account, raw units. */
export async function tokenBalance(token: string, owner: string): Promise<bigint> {
  return BigInt((await read<bigint>(token, "balance", addr(owner))).value);
}
