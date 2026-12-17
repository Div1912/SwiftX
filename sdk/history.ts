// Migration history for one wallet. Every entry is confirmed on chain: either a router `migrated` event found
// with getEvents, or a tx hash saved by the app that getTransaction reports as SUCCESS with a `migrated` event
// from a known router for this wallet. Nothing is listed from local data alone.
import { Address, StrKey, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { addr, server } from "./positions";

export interface HistoryItem {
  hash: string; ledger: number; at: string; router: string; borrower: string;
  repay: bigint; withdraw: bigint; deposit: bigint;
  destDebt: bigint | null; destHf: bigint | null; sourceDevBps: bigint | null; // null on v1 routers (older event)
}

const WINDOW = 9_000;
const big = (v: unknown) => (v === undefined || v === null ? null : BigInt(v as bigint));

export async function migrationHistory(routers: string[], borrower: string, lookbackLedgers = 120_000): Promise<HistoryItem[]> {
  const s = server();
  const latest = (await s.getLatestLedger()).sequence;
  const topics = [[nativeToScVal("migrated", { type: "symbol" }).toXDR("base64"), addr(borrower).toXDR("base64")]];
  const filters = [{ type: "contract" as const, contractIds: routers, topics }];
  const starts: number[] = [];
  for (let start = Math.max(1, latest - lookbackLedgers); start <= latest; start += WINDOW) starts.push(start);
  // Windows are independent, so fetch them in parallel; a window before RPC retention just returns nothing.
  const pages = await Promise.all(starts.map((start) =>
    s.getEvents({ startLedger: start, endLedger: Math.min(start + WINDOW, latest + 1), filters, limit: 1000 }).catch(() => null)));
  const out: HistoryItem[] = [];
  for (const page of pages) for (const e of page?.events ?? [])
    out.push(fromEvent(String(e.contractId), borrower, e.txHash, e.ledger, e.ledgerClosedAt, e.value));
  return out;
}

function fromEvent(router: string, borrower: string, hash: string, ledger: number, at: string, value: xdr.ScVal): HistoryItem {
  const d = scValToNative(value) as Record<string, unknown>;
  return {
    hash, ledger, at, router, borrower,
    repay: BigInt(d.repay as bigint), withdraw: BigInt(d.withdraw as bigint), deposit: BigInt(d.deposit as bigint),
    destDebt: big(d.dest_debt), destHf: big(d.dest_hf), sourceDevBps: big(d.source_dev_bps),
  };
}

/** Check tx hashes saved by the app. Returns the confirmed migrations, and the hashes RPC could not confirm
 *  (outside its window, failed, or not a SWITCH migration for this wallet). */
export async function verifySaved(hashes: string[], routers: string[], borrower: string): Promise<{ confirmed: HistoryItem[]; unverified: string[] }> {
  const s = server();
  const one = async (hash: string): Promise<HistoryItem | null> => {
    let item: HistoryItem | null = null;
    try {
      const r = await s.getTransaction(hash);
      if (r.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        for (const ev of r.events.contractEventsXdr.flat()) {
          const id = ev.contractId;
          const router = id ? StrKey.encodeContract(id.toXdrObject() as Parameters<typeof StrKey.encodeContract>[0]) : "";
          const body = ev.body.value;
          const t = body.topics;
          if (!routers.includes(router) || t.length < 2 || scValToNative(t[0]) !== "migrated") continue;
          if (Address.fromScVal(t[1]).toString() !== borrower) continue;
          item = fromEvent(router, borrower, hash, r.ledger, new Date(r.createdAt * 1000).toISOString(), body.data);
        }
      }
    } catch { /* RPC error: leave unverified */ }
    return item;
  };
  const items = await Promise.all(hashes.map(one));
  const confirmed = items.filter((x): x is HistoryItem => x !== null);
  const unverified = hashes.filter((_, i) => items[i] === null);
  return { confirmed, unverified };
}

/** Deduplicate by hash, newest first. */
export function mergeHistory(...lists: HistoryItem[][]): HistoryItem[] {
  const m = new Map<string, HistoryItem>();
  for (const l of lists) for (const h of l) m.set(h.hash, h);
  return [...m.values()].sort((a, b) => b.ledger - a.ledger);
}
