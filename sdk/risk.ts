// Destination checks before a migration: oracle freshness, liquidity, resulting HF. Estimate only.
import { xdr } from "@stellar/stellar-sdk";
import { SCALAR_12, SCALAR_7, addr, ceilDiv, getPosition, getReserve, read, type Position } from "./positions";

export const MAX_ORACLE_AGE = 1800n; // must match the router's pinned max_oracle_age
const MIN_HF = 1_0000100n; // Blend's own floor (1.00001, 7 decimals)

interface PriceData { price: bigint; timestamp: bigint }
interface PoolConfig { oracle: string; min_collateral: bigint; status: number }

export interface RouteInput {
  destPool: string;
  owner: string;
  debtAsset: string;
  collAsset: string;
  repay: bigint; // R: new debt on B
  deposit: bigint; // S: collateral into B
  nowSec?: bigint;
  maxOracleAge?: bigint;
}
export interface OracleCheck { asset: string; price: bigint; ageSec: bigint | null }
export interface RouteCheck {
  oracle: OracleCheck[];
  available: bigint;
  utilAfter: bigint; // 7 decimals
  maxUtil: bigint;
  hf: bigint; // 7 decimals, resulting HF on B (incl. any existing B position)
  blockReasons: string[];
}

const stellarAsset = (a: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), addr(a)]);

export async function checkRoute(i: RouteInput): Promise<RouteCheck> {
  const now = i.nowSec ?? BigInt(Math.floor(Date.now() / 1000));
  const maxAge = i.maxOracleAge ?? MAX_ORACLE_AGE;
  const block: string[] = [];
  const { value: cfg } = await read<PoolConfig>(i.destPool, "get_config");
  if (Number(cfg.status) > 1) block.push(`dest pool status ${cfg.status} (not active)`);

  // 1. Oracle freshness (same rule as the router: exists, price > 0, not future, age <= max)
  const oracle: OracleCheck[] = [];
  for (const asset of [i.debtAsset, i.collAsset]) {
    const { value: p } = await read<PriceData | undefined>(cfg.oracle, "lastprice", stellarAsset(asset));
    if (!p) { block.push(`no oracle price for ${asset}`); oracle.push({ asset, price: 0n, ageSec: null }); continue; }
    const ts = BigInt(p.timestamp), price = BigInt(p.price);
    if (price <= 0n) block.push(`oracle price <= 0 for ${asset}`);
    if (ts > now + 30n) block.push(`oracle timestamp in the future for ${asset}`);
    if (now > ts && now - ts > maxAge) block.push(`oracle price for ${asset} is ${now - ts}s old (max ${maxAge}s)`);
    oracle.push({ asset, price, ageSec: now > ts ? now - ts : 0n });
  }

  // 2. Liquidity on B for R (Blend reverts if utilization after the flash borrow > max_util)
  const [debtR, collR, existing] = await Promise.all([
    getReserve(i.destPool, i.debtAsset),
    getReserve(i.destPool, i.collAsset),
    getPosition(i.destPool, i.owner),
  ]);
  const supplied = (BigInt(debtR.data.b_supply) * BigInt(debtR.data.b_rate)) / SCALAR_12;
  const borrowed = ceilDiv(BigInt(debtR.data.d_supply) * BigInt(debtR.data.d_rate), SCALAR_12);
  const available = supplied - borrowed;
  const utilAfter = supplied > 0n ? ((borrowed + i.repay) * SCALAR_7) / supplied : SCALAR_7;
  const maxUtil = BigInt(debtR.config.max_util);
  if (i.repay > available) block.push(`dest liquidity ${available} < repay ${i.repay}`);
  else if (utilAfter > maxUtil) block.push(`dest utilization after borrow ${utilAfter} > max ${maxUtil}`);

  // 3. Resulting HF on B: sum(collateral * price * c_factor) / sum(debt * price / l_factor), oracle base units
  const price = (a: string) => oracle.find((o) => o.asset === a)?.price ?? 0n;
  const value = (amt: bigint, a: string, dec: number) => (amt * price(a)) / 10n ** BigInt(dec);
  let collBase = (value(i.deposit, i.collAsset, collR.config.decimals) * BigInt(collR.config.c_factor)) / SCALAR_7;
  let debtBase = ceilDiv(value(i.repay, i.debtAsset, debtR.config.decimals) * SCALAR_7, BigInt(debtR.config.l_factor));
  for (const l of existing.lines) {
    collBase += (value(l.collateral, l.asset, l.decimals) * BigInt(l.cFactor)) / SCALAR_7;
    debtBase += ceilDiv(value(l.debt, l.asset, l.decimals) * SCALAR_7, BigInt(l.lFactor));
  }
  const hf = debtBase > 0n ? (collBase * SCALAR_7) / debtBase : 0n;
  if (debtBase > 0n && hf <= MIN_HF) block.push(`resulting HF on dest ${hf} <= ${MIN_HF}`);
  if (collBase < BigInt(cfg.min_collateral)) block.push(`collateral value ${collBase} < dest min_collateral ${cfg.min_collateral}`);

  return { oracle, available, utilAfter, maxUtil, hf, blockReasons: block };
}

/** P0 quote from a source position: exactly 1 debt + 1 collateral asset. R = debt + buffer, W = S = all collateral. */
export interface Quote { debtAsset: string; collAsset: string; debtDecimals: number; collDecimals: number; repay: bigint; withdraw: bigint; deposit: bigint }
export function quoteFromPosition(p: Position, bufferBps = 10n): Quote | string {
  const debt = p.lines.filter((l) => l.debt > 0n);
  const coll = p.lines.filter((l) => l.collateral > 0n);
  if (debt.length === 0) return "no debt on the source pool";
  if (debt.length !== 1 || coll.length !== 1) return "P0 supports exactly 1 debt asset + 1 collateral asset";
  const repay = debt[0].debt + (debt[0].debt * bufferBps) / 10_000n + 1n; // covers interest until execution; over-repay refunded
  return {
    debtAsset: debt[0].asset, collAsset: coll[0].asset, debtDecimals: debt[0].decimals, collDecimals: coll[0].decimals,
    repay, withdraw: coll[0].collateral, deposit: coll[0].collateral,
  };
}

/** Current HF (7 decimals) of a position, priced by its pool's oracle. null when there is no debt. */
export async function positionHealth(p: Position): Promise<bigint | null> {
  const { value: cfg } = await read<PoolConfig>(p.pool, "get_config");
  let coll = 0n, debt = 0n;
  for (const l of p.lines) {
    const { value: pd } = await read<PriceData | undefined>(cfg.oracle, "lastprice", stellarAsset(l.asset));
    const px = pd ? BigInt(pd.price) : 0n;
    coll += (((l.collateral * px) / 10n ** BigInt(l.decimals)) * BigInt(l.cFactor)) / SCALAR_7;
    debt += ceilDiv(((l.debt * px) / 10n ** BigInt(l.decimals)) * SCALAR_7, BigInt(l.lFactor));
  }
  return debt > 0n ? (coll * SCALAR_7) / debt : null;
}
