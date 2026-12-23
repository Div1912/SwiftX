// Exit desk: for a Stellar Mainnet account, every Blend V2 position it holds, which pools no longer lend, and the
// move SWITCH would make to the open pool, computed from chain data only. Read only: it sends nothing, and SWITCH's
// contracts are on Testnet, so this is the plan, not a transaction.
import { rpc } from "@stellar/stellar-sdk";
import { MAINNET, SCALAR_7, addr, readOn, type Net } from "./positions";
import { POOL_STATUS, apyAt, readPoolReserves, roomOf, scanHealth, type PoolReserve } from "./scan";

/** Blend V2 pools on Mainnet: the backstop reward zone plus pools gathered from public Stellar app configs. */
export const MAINNET_POOLS: Record<string, string> = {
  CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO: "Fixed v2.1",
  CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD: "Fixed",
  CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS: "YieldBlox",
  CAE7QVOMBLZ53CDRGK3UNRRHG5EZ5NQA7HHTFASEMYBWHG6MDFZTYHXC: "",
  CBYOBT7ZCCLQCBUYYIABZLSEGDPEUWXCUXQTZYOG3YBDR7U357D5ZIRF: "",
  CDMAVJPFXPADND3YRL4BSM3AKZWCTFMX27GLLXCML3PD62HEQS5FPVAI: "",
};

export interface ExitLine { asset: string; symbol: string; amount: bigint; usd: bigint }
export interface ExitMove {
  to: string; toName: string;
  flashLoan: ExitLine[]; // what the destination lends for the repay, with a 0.1% buffer
  healthAfter: bigint | null; // on the destination, with its own factors and oracle
  apyNow: bigint | null; apyAfter: bigint | null; // borrow APY of the (first) debt asset, 7 decimals
  blockers: string[]; // why this move would not go through today
  oneMove: boolean; // SWITCH's router moves one debt and one collateral asset per move
}
export interface ExitPosition {
  pool: string; name: string; status: string; open: boolean;
  debt: ExitLine[]; collateral: ExitLine[]; health: bigint | null;
  advice: string;
  move: ExitMove | null;
}
export interface ExitReport { account: string; ledger: number; positions: ExitPosition[]; openPools: string[] }

type RawPositions = { liabilities: unknown; collateral: unknown };
const entries = (m: unknown): [number, bigint][] =>
  m instanceof Map ? [...m.entries()].map(([k, v]) => [Number(k), BigInt(v)]) : Object.entries((m ?? {}) as Record<string, bigint>).map(([k, v]) => [Number(k), BigInt(v)]);
const usd = (amount: bigint, r: PoolReserve) => (amount * r.price) / 10n ** BigInt(r.decimals);

async function symbolOf(net: Net, token: string, cache: Map<string, string>): Promise<string> {
  if (!cache.has(token)) {
    let s = token.slice(0, 6);
    try { s = String((await readOn<string>(net, token, "symbol")).value); } catch { /* keep the short id */ }
    cache.set(token, s === "native" ? "XLM" : s);
  }
  return cache.get(token)!;
}

export async function exitReport(account: string, net: Net = MAINNET, pools: Record<string, string> = MAINNET_POOLS): Promise<ExitReport> {
  const symbols = new Map<string, string>();
  const read = await Promise.all(Object.keys(pools).map(async (pool) => {
    try { return { pool, ...(await readPoolReserves(pool, net)) }; } catch { return null; }
  }));
  const live = read.filter((x): x is NonNullable<typeof x> => x !== null && x.status < 6);
  const openPools = live.filter((p) => p.status <= 1);
  let ledger = 0;
  const positions: ExitPosition[] = [];
  const raws = new Map<string, RawPositions>();
  for (const p of live) {
    const { value: raw, ledger: l } = await readOn<RawPositions>(net, p.pool, "get_positions", addr(account));
    raws.set(p.pool, raw);
    ledger = Math.max(ledger, l);
  }
  for (const p of live) {
    const raw = raws.get(p.pool)!;
    const byIndex = new Map(p.reserves.map((r) => [r.index, r]));
    const lines = async (m: unknown, debt: boolean): Promise<ExitLine[]> => Promise.all(entries(m).filter(([, v]) => v > 0n).map(async ([i, v]) => {
      const r = byIndex.get(i)!;
      const amount = debt ? (v * BigInt(r.data.d_rate) + 10n ** 12n - 1n) / 10n ** 12n : (v * BigInt(r.data.b_rate)) / 10n ** 12n;
      return { asset: r.asset, symbol: await symbolOf(net, r.asset, symbols), amount, usd: usd(amount, r) };
    }));
    const debt = await lines(raw.liabilities, true), collateral = await lines(raw.collateral, false);
    if (!debt.length && !collateral.length) continue;
    const open = p.status <= 1;
    const health = scanHealth(raw, p.reserves).health;
    const pos: ExitPosition = { pool: p.pool, name: pools[p.pool] || p.pool.slice(0, 8), status: POOL_STATUS[p.status] ?? String(p.status), open, debt, collateral, health, advice: "", move: null };
    if (open) pos.advice = "This pool still lends. Nothing forces a move.";
    else if (!debt.length) pos.advice = "No debt here, so the collateral can be withdrawn directly; no flash loan is needed.";
    else {
      const dest = openPools.filter((d) => d.pool !== p.pool)[0];
      if (!dest) pos.advice = "No open Blend pool to move to right now.";
      else {
        const destBy = new Map(dest.reserves.map((r) => [r.asset, r]));
        const blockers: string[] = [];
        const flashLoan: ExitLine[] = [];
        let collEff = 0n, debtEff = 0n;
        for (const d of debt) {
          const r = destBy.get(d.asset);
          const loan = d.amount + d.amount / 1000n + 1n;
          if (!r) { blockers.push(`${pools[dest.pool] || dest.pool.slice(0, 8)} does not lend ${d.symbol}`); continue; }
          if (roomOf(r) < loan) blockers.push(`${pools[dest.pool] || dest.pool.slice(0, 8)} has room for less ${d.symbol} than this debt`);
          const v = usd(loan, r);
          flashLoan.push({ ...d, amount: loan, usd: v });
          debtEff += (v * SCALAR_7) / BigInt(r.l_factor || 1);
        }
        for (const c of collateral) {
          const r = destBy.get(c.asset);
          if (!r || !r.c_factor) { blockers.push(`${pools[dest.pool] || dest.pool.slice(0, 8)} does not take ${c.symbol} as collateral`); continue; }
          collEff += (usd(c.amount, r) * BigInt(r.c_factor)) / SCALAR_7;
        }
        // The account may already hold a position on the open pool: the moved loan joins it, so count both.

        const destIndex = new Map(dest.reserves.map((r) => [r.index, r]));
        for (const [i, v] of entries(raws.get(dest.pool)?.collateral)) { const r = destIndex.get(i); if (r) collEff += (usd((v * BigInt(r.data.b_rate)) / 10n ** 12n, r) * BigInt(r.c_factor ?? 0)) / SCALAR_7; }
        for (const [i, v] of entries(raws.get(dest.pool)?.liabilities)) { const r = destIndex.get(i); if (r) debtEff += (usd((v * BigInt(r.data.d_rate) + 10n ** 12n - 1n) / 10n ** 12n, r) * SCALAR_7) / BigInt(r.l_factor || 1); }

        const healthAfter = debtEff > 0n ? (collEff * SCALAR_7) / debtEff : null;
        if (healthAfter !== null && healthAfter < 11_000_000n) blockers.push("health on the open pool would be below 1.1");
        const oneMove = debt.length === 1 && collateral.length === 1;
        const src = p.reserves.find((r) => r.asset === debt[0].asset)!;
        const dst = destBy.get(debt[0].asset);
        pos.move = {
          to: dest.pool, toName: pools[dest.pool] || dest.pool.slice(0, 8), flashLoan, healthAfter,
          apyNow: apyAt(src, src.supplied > 0n ? (src.borrowed * SCALAR_7) / src.supplied : SCALAR_7),
          apyAfter: dst ? apyAt(dst, dst.supplied > 0n ? ((dst.borrowed + debt[0].amount) * SCALAR_7) / dst.supplied : SCALAR_7) : null,
          blockers, oneMove,
        };
        pos.advice = blockers.length ? "A move is not possible as is; see why below."
          : oneMove ? "SWITCH can move this loan in one signature: the open pool lends the repay as a flash loan."
          : `The open pool can take this loan, but SWITCH's router moves one debt and one collateral asset per signature today, so this loan of ${debt.length} debts and ${collateral.length} collateral assets would take more than one move.`;
      }
    }
    positions.push(pos);
  }
  positions.sort((a, b) => Number(a.open) - Number(b.open));
  return { account, ledger, positions, openPools: openPools.map((p) => p.pool) };
}

export interface MainnetSnapshot {
  ledger: number; at: string;
  pools: { pool: string; name: string; status: string; open: boolean; borrowedUsd: bigint }[];
  lending: number; // pools that take new loans
  stuckUsd: bigint; // debt in pools that are On Ice or Frozen: it can be repaid, nothing new can be borrowed there
}

/** Every known Blend V2 pool on Mainnet right now: whether it lends and how much debt it holds, priced by its own oracle. */
export async function mainnetSnapshot(pools: Record<string, string> = MAINNET_POOLS): Promise<MainnetSnapshot> {
  const rows = await Promise.all(Object.entries(pools).map(async ([pool, known]) => {
    const { status, reserves } = await readPoolReserves(pool, MAINNET);
    if (reserves.some((r) => r.priceError && r.borrowed > 0n)) throw new Error(`no price for a reserve of ${known || pool.slice(0, 8)}: the RPC failed`);
    let name = known;
    if (!name) try { name = String((await readOn<string>(MAINNET, pool, "name")).value); } catch { name = pool.slice(0, 8); }
    const borrowedUsd = reserves.reduce((t, r) => t + (r.borrowed * r.price) / 10n ** BigInt(r.decimals), 0n);
    return { pool, name, status: POOL_STATUS[status] ?? String(status), open: status <= 1, borrowedUsd };
  }));
  const { sequence } = await new rpc.Server(MAINNET.rpcUrl).getLatestLedger();
  return {
    ledger: sequence, at: new Date().toISOString(), pools: rows,
    lending: rows.filter((r) => r.open).length,
    stuckUsd: rows.filter((r) => !r.open).reduce((t, r) => t + r.borrowedUsd, 0n),
  };
}
