// Blend pool discovery + multi-pool comparison: rates, net annual savings, migration cost, break-even.
// Integer math only (7-decimal fixed point for rates and oracle-base values).
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { SCALAR_7, addr, read, server, type Position } from "./positions";
import { borrowApr, supplyApr, toApy, utilization, type RateConfig, type RateData } from "./rates";
import { checkRoute, type Quote, type RouteCheck } from "./risk";

interface PoolConfig { oracle: string; status: number; bstop_rate: number | bigint }
interface RawReserve { asset: string; config: RateConfig & { decimals: number }; data: RateData }
interface PriceData { price: bigint; timestamp: bigint }
const stellarAsset = (a: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), addr(a)]);

export interface DiscoverySources { factories: string[]; backstops: string[]; known: string[] }

/** Pool factory "deploy" events (last ~2 days by default, RPC retention permitting) + backstop reward zone + known pools. */
const WINDOW = 9_000;

export async function discoverPools(src: DiscoverySources, lookbackLedgers = 36_000): Promise<string[]> {
  const found = new Set<string>(src.known);
  for (const b of src.backstops) {
    try { (await read<string[]>(b, "reward_zone")).value.forEach((p) => found.add(p)); } catch { /* backstop without a reward zone getter */ }
  }
  if (src.factories.length) {
    // Ledger-range windows: the RPC scans a bounded range per call, so walk forward in steps.
    const s = server();
    const latest = (await s.getLatestLedger()).sequence;
    const filters = [{ type: "contract" as const, contractIds: src.factories }];
    for (let start = Math.max(1, latest - lookbackLedgers); start <= latest; start += WINDOW) {
      let page;
      try { page = await s.getEvents({ startLedger: start, endLedger: Math.min(start + WINDOW, latest + 1), filters, limit: 1000 }); } catch { continue; } // before RPC retention
      for (const e of page.events) {
        if (scValToNative(e.topic[0]) === "deploy") found.add(String(scValToNative(e.value)));
      }
    }
  }
  return [...found];
}

export interface PoolRates {
  pool: string;
  status: number;
  oracle: string;
  hasPair: boolean; // lists both the debt and the collateral asset
  debtUtil: bigint;
  borrowApy: bigint; // debt asset, now
  collSupplyApy: bigint; // collateral asset, now
  debtDecimals: number;
  collDecimals: number;
}

export async function poolRates(pool: string, debtAsset: string, collAsset: string): Promise<PoolRates> {
  const { value: cfg } = await read<PoolConfig>(pool, "get_config");
  const list = (await read<string[]>(pool, "get_reserve_list")).value;
  const hasPair = list.includes(debtAsset) && list.includes(collAsset);
  const base = { pool, status: Number(cfg.status), oracle: cfg.oracle, hasPair, debtUtil: 0n, borrowApy: 0n, collSupplyApy: 0n, debtDecimals: 7, collDecimals: 7 };
  if (!hasPair) return base;
  const [d, c] = await Promise.all([debtAsset, collAsset].map(async (a) => (await read<RawReserve>(pool, "get_reserve", addr(a))).value));
  const bstop = BigInt(cfg.bstop_rate);
  return {
    ...base,
    debtUtil: utilization(d.data),
    borrowApy: toApy(borrowApr(d.config, d.data)),
    collSupplyApy: toApy(supplyApr(c.config, c.data, bstop)),
    debtDecimals: d.config.decimals,
    collDecimals: c.config.decimals,
  };
}

export interface Candidate {
  rates: PoolRates;
  route: RouteCheck | null; // null when the pool cannot hold this pair
  borrowApyAfter: bigint; // destination borrow APY once our debt is added
  savingsPerYear: bigint; // oracle base units (7 decimals, USD on Reflector)
  cost: bigint; // oracle base units
  breakEvenDays: bigint | null; // null when there are no savings
  router: string | null; // deployed router for source -> this pool
  blockReasons: string[];
}

export interface CompareInput {
  source: Position;
  quote: Quote;
  candidates: string[];
  routers: { source: string; dest: string; router: string }[];
  priceOracle: string; // values everything in this oracle's base (Reflector adapter)
  feeStroops: bigint; // network fee estimate for one migration, in XLM stroops
  xlmAsset: string;
}

async function px(oracle: string, asset: string): Promise<bigint> {
  const { value } = await read<PriceData | undefined>(oracle, "lastprice", stellarAsset(asset));
  return value ? BigInt(value.price) : 0n;
}

/** Ranks every candidate destination for the source position: best net annual savings first. */
export async function comparePools(i: CompareInput): Promise<{ source: PoolRates; candidates: Candidate[] }> {
  const { quote: q } = i;
  const debt = i.source.lines.find((l) => l.asset === q.debtAsset)?.debt ?? 0n;
  const coll = i.source.lines.find((l) => l.asset === q.collAsset)?.collateral ?? 0n;
  const [pDebt, pColl, pXlm] = await Promise.all([px(i.priceOracle, q.debtAsset), px(i.priceOracle, q.collAsset), px(i.priceOracle, i.xlmAsset)]);
  const debtValue = (debt * pDebt) / 10n ** BigInt(q.debtDecimals);
  const collValue = (coll * pColl) / 10n ** BigInt(q.collDecimals);
  const cost = (i.feeStroops * pXlm) / SCALAR_7;
  const source = await poolRates(i.source.pool, q.debtAsset, q.collAsset);

  const candidates = await Promise.all(
    i.candidates.filter((p) => p !== i.source.pool).map(async (pool): Promise<Candidate> => {
      const router = i.routers.find((r) => r.source === i.source.pool && r.dest === pool)?.router ?? null;
      const empty = { route: null, borrowApyAfter: 0n, savingsPerYear: 0n, cost, breakEvenDays: null, router };
      let rates: PoolRates;
      try { rates = await poolRates(pool, q.debtAsset, q.collAsset); } catch (e) {
        return { ...empty, rates: { pool, status: -1, oracle: "", hasPair: false, debtUtil: 0n, borrowApy: 0n, collSupplyApy: 0n, debtDecimals: 7, collDecimals: 7 }, blockReasons: [`not a readable Blend pool: ${(e as Error).message.slice(0, 80)}`] };
      }
      if (!rates.hasPair) return { ...empty, rates, blockReasons: ["pool does not list this debt/collateral pair"] };
      const route = await checkRoute({ destPool: pool, owner: i.source.owner, debtAsset: q.debtAsset, collAsset: q.collAsset, repay: q.repay, deposit: q.deposit });
      const { value: d } = await read<RawReserve>(pool, "get_reserve", addr(q.debtAsset));
      const borrowApyAfter = toApy(borrowApr(d.config, d.data, route.utilAfter));
      const savingsPerYear =
        (debtValue * (source.borrowApy - borrowApyAfter)) / SCALAR_7 + (collValue * (rates.collSupplyApy - source.collSupplyApy)) / SCALAR_7;
      const blockReasons = [...route.blockReasons];
      // Independent price check, same rule as the router (1%).
      for (const a of [q.debtAsset, q.collAsset]) {
        const [pp, rp] = await Promise.all([px(rates.oracle, a).catch(() => 0n), px(i.priceOracle, a)]);
        if (pp > 0n && rp > 0n && ((pp > rp ? pp - rp : rp - pp) * 10_000n) / rp > 100n) blockReasons.push(`pool oracle price for ${a.slice(0, 4)} is more than 1% off the independent oracle`);
      }
      if (!router) blockReasons.push("no SWITCH router deployed for this pool pair yet");
      const breakEvenDays = savingsPerYear > 0n ? (cost * 365n + savingsPerYear - 1n) / savingsPerYear : null;
      return { rates, route, borrowApyAfter, savingsPerYear, cost, breakEvenDays, router, blockReasons };
    }),
  );
  candidates.sort((a, b) => (a.blockReasons.length === 0 ? 0 : 1) - (b.blockReasons.length === 0 ? 0 : 1) || (b.savingsPerYear > a.savingsPerYear ? 1 : b.savingsPerYear < a.savingsPerYear ? -1 : 0));
  return { source, candidates };
}
