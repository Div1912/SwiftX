// Migration history for one wallet, read from the routers' on-chain `migrated` events.
// RPC keeps events for a limited window only, so the web app also keeps its own receipts (see mergeHistory).
import { nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
import { addr, server } from "./positions";

export interface HistoryItem {
  hash: string; ledger: number; at: string; router: string; borrower: string;
  repay: bigint; withdraw: bigint; deposit: bigint;
  destDebt: bigint | null; destHf: bigint | null; sourceDevBps: bigint | null; // null on v1 routers (older event)
  source: "chain" | "local";
}

const WINDOW = 9_000;
const big = (v: unknown) => (v === undefined || v === null ? null : BigInt(v as bigint));

export async function migrationHistory(routers: string[], borrower: string, lookbackLedgers = 120_000): Promise<HistoryItem[]> {
  const s = server();
  const latest = (await s.getLatestLedger()).sequence;
  const topics = [[nativeToScVal("migrated", { type: "symbol" }).toXDR("base64"), addr(borrower).toXDR("base64")]];
  const filters = [{ type: "contract" as const, contractIds: routers, topics }];
  const out: HistoryItem[] = [];
  for (let start = Math.max(1, latest - lookbackLedgers); start <= latest; start += WINDOW) {
    let page;
    try { page = await s.getEvents({ startLedger: start, endLedger: Math.min(start + WINDOW, latest + 1), filters, limit: 1000 }); } catch { continue; } // before RPC retention
    for (const e of page.events) {
      const d = scValToNative(e.value) as Record<string, unknown>;
      out.push({
        hash: e.txHash, ledger: e.ledger, at: e.ledgerClosedAt, router: String(e.contractId), borrower,
        repay: BigInt(d.repay as bigint), withdraw: BigInt(d.withdraw as bigint), deposit: BigInt(d.deposit as bigint),
        destDebt: big(d.dest_debt), destHf: big(d.dest_hf), sourceDevBps: big(d.source_dev_bps), source: "chain",
      });
    }
  }
  return out;
}

/** Chain events win over local receipts with the same hash; newest first. */
export function mergeHistory(chain: HistoryItem[], local: HistoryItem[]): HistoryItem[] {
  const m = new Map<string, HistoryItem>();
  for (const h of local) m.set(h.hash, h);
  for (const h of chain) m.set(h.hash, h);
  return [...m.values()].sort((a, b) => b.ledger - a.ledger);
}

export const historyToJson = (h: HistoryItem[]) => JSON.stringify(h, (_, v) => (typeof v === "bigint" ? v.toString() : v));
export function historyFromJson(raw: string | null): HistoryItem[] {
  try {
    return (JSON.parse(raw ?? "[]") as Record<string, unknown>[]).map((o) => ({
      ...(o as unknown as HistoryItem), repay: BigInt(o.repay as string), withdraw: BigInt(o.withdraw as string), deposit: BigInt(o.deposit as string),
      destDebt: big(o.destDebt), destHf: big(o.destHf), sourceDevBps: big(o.sourceDevBps), source: "local",
    }));
  } catch { return []; }
}
