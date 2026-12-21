// Live usage, read from chain events only: every SwitchRouter `migrated` event and every MoveGuard approval inside
// the RPC's event window. Nothing comes from the app's own database, so the numbers cannot be inflated by the app.
import { nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
import { server } from "./positions";

export interface MoveEvent { hash: string; ledger: number; at: string; router: string; borrower: string }
export interface MoveStats {
  fromLedger: number; toLedger: number; fromAt: string | null; // start of the window actually read (the RPC keeps about 7 days of events)
  moves: number; wallets: number; smartWallets: number; automatic: number;
  latest: MoveEvent[];
}

const WINDOW = 9_000;

async function windows<T>(fromLedger: number, toLedger: number, read: (start: number, end: number) => Promise<T[]>): Promise<T[]> {
  const starts: number[] = [];
  for (let s = fromLedger; s <= toLedger; s += WINDOW) starts.push(s);
  const pages = await Promise.all(starts.map((s) => read(s, Math.min(s + WINDOW, toLedger + 1)).catch(() => [] as T[])));
  return pages.flat();
}

/** Ledger where the RPC's event window starts: getEvents refuses an older start and names the range in its error. */
async function oldestLedger(latest: number, lookback: number): Promise<number> {
  const want = Math.max(1, latest - lookback);
  try {
    await server().getEvents({ startLedger: want, filters: [], limit: 1 });
    return want;
  } catch (e) {
    const m = /range:\s*(\d+)\s*-\s*(\d+)/.exec(String((e as Error).message));
    return m ? Math.max(want, Number(m[1])) : want;
  }
}

export async function moveStats(routers: string[], guards: string[], lookback = 130_000): Promise<MoveStats> {
  const s = server();
  const latest = (await s.getLatestLedger()).sequence;
  const from = await oldestLedger(latest, lookback);
  const migrated = nativeToScVal("migrated", { type: "symbol" }).toXDR("base64");
  const moves = await windows(from, latest, async (start, end) => {
    const r = await s.getEvents({ startLedger: start, endLedger: end, filters: [{ type: "contract", contractIds: routers, topics: [[migrated, "*"]] }], limit: 1000 });
    return r.events.map((e): MoveEvent => ({
      hash: e.txHash, ledger: e.ledger, at: e.ledgerClosedAt, router: String(e.contractId),
      borrower: String(scValToNative(e.topic[1])),
    }));
  });
  const approvals = guards.length === 0 ? [] : await windows(from, latest, async (start, end) => {
    const r = await s.getEvents({ startLedger: start, endLedger: end, filters: [{ type: "contract", contractIds: guards }], limit: 1000 });
    return r.events.map((e) => e.txHash);
  });
  const unique = new Map(moves.map((m) => [m.hash, m]));
  const all = [...unique.values()].sort((a, b) => b.ledger - a.ledger);
  const wallets = new Set(all.map((m) => m.borrower));
  let fromAt: string | null = null;
  try {
    const l = await s.getLedgers({ startLedger: from, pagination: { limit: 1 } });
    const t = Number(l.ledgers[0]?.ledgerCloseTime ?? 0);
    fromAt = t ? new Date(t * 1000).toISOString() : null;
  } catch { /* leave unknown */ }
  return {
    fromLedger: from, toLedger: latest, fromAt,
    moves: all.length, wallets: wallets.size, smartWallets: [...wallets].filter((w) => w.startsWith("C")).length,
    automatic: new Set(approvals.filter((h) => unique.has(h))).size,
    latest: all.slice(0, 8),
  };
}
