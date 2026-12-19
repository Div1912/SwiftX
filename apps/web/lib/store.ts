// Server storage for V4: encrypted spend records, vault repayments and used x402 receipts. Only ciphertext is stored;
// view keys and plaintext memos never reach the server. Supabase when configured and the v4 tables exist
// (supabase/schema.sql), otherwise a JSON file in the temp directory (one machine only, not durable on serverless).
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RepayRecord, SpendRecord } from "../../../sdk/statements";

export type StoredSpend = SpendRecord & { vaultId: string; memoHash: string };
export type StoredRepay = RepayRecord & { vaultId: string };
export interface Store {
  putSpend(row: StoredSpend): Promise<void>;
  listSpends(vaultId: string): Promise<StoredSpend[]>;
  putRepay(row: StoredRepay): Promise<void>;
  listRepays(vaultId: string): Promise<StoredRepay[]>;
  /** True the first time a payment hash is claimed, false ever after. */
  claimReceipt(txHash: string, resource: string): Promise<boolean>;
}

interface Local { spends: StoredSpend[]; repays: StoredRepay[]; receipts: Record<string, string> }
const LIMIT = 200;

export function createStore(o: { url?: string; key?: string; file?: string; fetch?: typeof fetch } = {}): Store {
  const file = o.file ?? path.join(os.tmpdir(), "switch-v4-store.json");
  const http = o.fetch ?? fetch;
  const base = o.url && o.key ? `${o.url.replace(/\/$/, "")}/rest/v1` : null;
  let writes: Promise<unknown> = Promise.resolve(); // file updates run one at a time

  const readFile = async (): Promise<Local> => {
    try { return JSON.parse(await fs.readFile(/*turbopackIgnore: true*/ file, "utf8")) as Local; } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return { spends: [], repays: [], receipts: {} };
      throw e; // a damaged file must not silently forget used receipts
    }
  };
  const update = <T>(change: (l: Local) => T): Promise<T> => {
    const next = writes.then(async () => {
      const l = await readFile(), out = change(l);
      await fs.writeFile(/*turbopackIgnore: true*/ file, JSON.stringify(l));
      return out;
    });
    writes = next.catch(() => {});
    return next;
  };
  /** A Supabase call, or null when Supabase is not set up for these tables. Any other failure throws. */
  async function db(q: string, init: RequestInit = {}): Promise<unknown[] | null> {
    if (!base) return null;
    const r = await http(`${base}/${q}`, { ...init, cache: "no-store", headers: { apikey: o.key!, Authorization: `Bearer ${o.key}`, "Content-Type": "application/json", ...init.headers } });
    if (r.ok) { const t = await r.text(); return t ? (JSON.parse(t) as unknown[]) : []; }
    if (r.status === 404) return null; // table missing
    throw new Error(`database request failed (${r.status})`);
  }
  // Empty fields are left out, so a merge can only add what a row is missing.
  const insert = (table: string, row: object, merge = false) => db(`${table}?on_conflict=tx_hash`, { method: "POST", headers: { Prefer: `resolution=${merge ? "merge" : "ignore"}-duplicates,return=representation` }, body: JSON.stringify(row, (_, v) => v ?? undefined) });
  const upsert = <T extends { hash: string }>(list: T[], row: T) => { if (!list.some((x) => x.hash === row.hash)) list.push(row); };

  return {
    async putSpend(s) {
      const done = await insert("v4_spends", { tx_hash: s.hash, vault_id: s.vaultId, memo_hash: s.memoHash, ciphertext: s.memo, ledger: s.ledger, new_debt: s.newDebt, stressed_hf: s.stressedHf, borrow_apy: s.borrowApy, d_rate: s.dRate }, true);
      // Anyone can register a confirmed spend, possibly before its memo arrives, so later details must still be added.
      if (done === null) await update((l) => {
        const had = l.spends.find((x) => x.hash === s.hash);
        if (had) Object.assign(had, Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined)));
        else l.spends.push(s);
      });
    },
    async listSpends(vaultId) {
      const rows = (await db(`v4_spends?vault_id=eq.${encodeURIComponent(vaultId)}&order=ledger.desc&limit=${LIMIT}`)) as Record<string, string | number | null>[] | null;
      if (rows === null) return (await readFile()).spends.filter((s) => s.vaultId === vaultId).slice(-LIMIT);
      const str = (v: string | number | null) => (v === null ? undefined : String(v));
      return rows.map((r) => ({ hash: String(r.tx_hash), vaultId: String(r.vault_id), memoHash: String(r.memo_hash), memo: str(r.ciphertext), ledger: r.ledger === null ? undefined : Number(r.ledger), newDebt: str(r.new_debt), stressedHf: str(r.stressed_hf), borrowApy: str(r.borrow_apy), dRate: str(r.d_rate) }));
    },
    async putRepay(p) {
      const done = await insert("v4_repays", { tx_hash: p.hash, vault_id: p.vaultId, payer: p.payer, amount: p.amount, ledger: p.ledger ?? null, d_rate: p.dRate ?? null });
      if (done === null) await update((l) => upsert(l.repays, p));
    },
    async listRepays(vaultId) {
      const rows = (await db(`v4_repays?vault_id=eq.${encodeURIComponent(vaultId)}&order=ledger.desc&limit=${LIMIT}`)) as Record<string, string | number | null>[] | null;
      if (rows === null) return (await readFile()).repays.filter((s) => s.vaultId === vaultId).slice(-LIMIT);
      return rows.map((r) => ({ hash: String(r.tx_hash), vaultId: String(r.vault_id), payer: String(r.payer), amount: String(r.amount), ledger: r.ledger === null ? undefined : Number(r.ledger), dRate: r.d_rate === null ? undefined : String(r.d_rate) }));
    },
    async claimReceipt(txHash, resource) {
      const done = await insert("v4_receipts", { tx_hash: txHash, resource });
      if (done !== null) return done.length === 1;
      return update((l) => { if (l.receipts[txHash]) return false; l.receipts[txHash] = resource; return true; });
    },
  };
}

let shared: Store | null = null;
export const serverStore = () => (shared ??= createStore({ url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY, file: process.env.SWITCH_STORE_FILE }));
