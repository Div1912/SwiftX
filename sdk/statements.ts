// 3-leg credit statement for a V4 vault: (1) private spends, (2) the Blend borrow behind them, (3) repayments and
// refinancing. Amounts, recipients and memo hashes are re-read from the chain; nothing is taken on a server's word
// except the figures marked "recorded at spend time", which RPC can no longer replay after about 7 days.
import { fromB64, openWithContentKey, sha256Hex, type MemoFields } from "./memo";
import { decodeCall, decodeZkSpend, type ChainTx } from "./private";

export interface SpendRecord {
  hash: string; memo?: string; // base64 envelope
  ledger?: number; newDebt?: string; stressedHf?: string; borrowApy?: string; dRate?: string; // recorded by the relayer at confirmation
}
export interface RepayRecord { hash: string; payer: string; amount: string; ledger?: number; dRate?: string }

export interface SpendLeg {
  hash: string; at: number; ledger: number; verified: boolean; via: "rpc" | "horizon" | "none"; problem?: string;
  amount: bigint; recipient: string; memoHash: string; memoVerified: boolean; memo: MemoFields | null;
  newDebt: bigint | null; stressedHf: bigint | null; borrowApy: bigint | null; interestSince: bigint | null;
}
export interface RepayLeg { hash: string; at: number; ledger: number; verified: boolean; payer: string; amount: bigint; problem?: string }
export interface Statement {
  vaultId: string; spends: SpendLeg[]; repayments: RepayLeg[];
  totals: { spent: bigint; repaid: bigint; debtNow: bigint; interest: bigint | null; listedSpends: number; chainSpends: number };
}

const opt = (v: string | undefined) => (v === undefined ? null : BigInt(v));

/** Verify one spend against the chain and open its memo if a content key is given. */
export async function spendLeg(r: SpendRecord, vaultId: string, contentKey: string | undefined, fetchTx: (h: string) => Promise<ChainTx | null>, dRateNow: bigint | null): Promise<SpendLeg> {
  const leg: SpendLeg = {
    hash: r.hash, at: 0, ledger: r.ledger ?? 0, verified: false, via: "none", amount: 0n, recipient: "", memoHash: "", memoVerified: false, memo: null,
    newDebt: opt(r.newDebt), stressedHf: opt(r.stressedHf), borrowApy: opt(r.borrowApy), interestSince: null,
  };
  const tx = await fetchTx(r.hash).catch(() => null);
  if (!tx) return { ...leg, problem: "transaction not found" };
  const call = decodeZkSpend(tx.envelope);
  if (!tx.successful || !call || call.vaultId !== vaultId) return { ...leg, problem: "not a successful zk_spend of this vault" };
  Object.assign(leg, { verified: true, via: tx.via, at: tx.createdAt, ledger: tx.ledger, amount: call.amount, recipient: call.recipient, memoHash: call.memoHash });
  const dThen = opt(r.dRate);
  if (dThen && dRateNow) leg.interestSince = (call.amount * (dRateNow - dThen)) / dThen;
  if (!r.memo) return { ...leg, problem: "no memo envelope stored" };
  const envelope = fromB64(r.memo);
  if ((await sha256Hex(envelope)) !== call.memoHash) return { ...leg, problem: "stored memo does not match the on-chain memo_hash" };
  leg.memoVerified = true;
  if (contentKey) leg.memo = await openWithContentKey(envelope, contentKey).catch(() => null);
  return leg;
}

export async function repayLeg(r: RepayRecord, vaultId: string, fetchTx: (h: string) => Promise<ChainTx | null>): Promise<RepayLeg> {
  const leg: RepayLeg = { hash: r.hash, at: 0, ledger: r.ledger ?? 0, verified: false, payer: r.payer, amount: BigInt(r.amount) };
  const tx = await fetchTx(r.hash).catch(() => null);
  const call = tx && decodeCall(tx.envelope);
  if (!tx || !tx.successful || !call || call.contract !== vaultId || call.fn !== "repay") return { ...leg, problem: "not a successful repay of this vault" };
  return { ...leg, verified: true, at: tx.createdAt, ledger: tx.ledger };
}

/** Totals over verified legs. Interest is what the vault owes beyond principal, known only if every spend is listed. */
export function totalsOf(spends: SpendLeg[], repayments: RepayLeg[], debtNow: bigint, chainSpends: number): Statement["totals"] {
  const spent = spends.filter((s) => s.verified).reduce((a, s) => a + s.amount, 0n);
  const repaid = repayments.filter((r) => r.verified).reduce((a, r) => a + r.amount, 0n);
  const listedSpends = spends.filter((s) => s.verified).length;
  const interest = listedSpends === chainSpends ? debtNow + repaid - spent : null;
  return { spent, repaid, debtNow, interest, listedSpends, chainSpends };
}

export async function buildStatement(o: {
  vaultId: string; spends: SpendRecord[]; repayments: RepayRecord[]; contentKeys: Record<string, string>;
  fetchTx: (h: string) => Promise<ChainTx | null>; debtNow: bigint; dRateNow: bigint | null; chainSpends: number;
}): Promise<Statement> {
  const spends = await Promise.all(o.spends.map((r) => spendLeg(r, o.vaultId, o.contentKeys[r.hash], o.fetchTx, o.dRateNow)));
  const repayments = await Promise.all(o.repayments.map((r) => repayLeg(r, o.vaultId, o.fetchTx)));
  spends.sort((a, b) => a.ledger - b.ledger);
  repayments.sort((a, b) => a.ledger - b.ledger);
  return { vaultId: o.vaultId, spends, repayments, totals: totalsOf(spends, repayments, o.debtNow, o.chainSpends) };
}

const usdc = (v: bigint) => { const n = v < 0n ? -v : v; return `${v < 0n ? "-" : ""}${n / 10_000_000n}.${(n % 10_000_000n).toString().padStart(7, "0")}`; };
// A cell that starts with = + - @ is run as a formula by spreadsheets, and memo text comes from the payer.
const cell = (v: string) => { const s = /^[=+\-@\t\r]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? "'" + v : v; return `"${s.replace(/"/g, '""')}"`; };

/** QuickBooks bank-import columns (Date, Description, Amount) plus audit columns. Spends are negative. */
export function statementCsv(s: Statement): string {
  const rows = [["Date", "Description", "Amount", "Type", "Category", "Invoice", "Card", "Recipient", "Transaction", "Verified on chain", "Memo hash"]];
  const day = (t: number) => (t ? new Date(t * 1000).toISOString().slice(0, 10) : "");
  for (const l of s.spends) rows.push([day(l.at), l.memo ? `${l.memo.merchantName} ${l.memo.notes}`.trim() : "Private card spend", usdc(-l.amount), "spend", l.memo?.category ?? "", l.memo?.invoiceId ?? "", l.memo?.cardNickname ?? "", l.recipient, l.hash, l.verified && l.memoVerified ? "yes" : "no", l.memoHash]);
  for (const r of s.repayments) rows.push([day(r.at), "Vault repayment to Blend", usdc(r.amount), "repayment", "", "", "", "", r.hash, r.verified ? "yes" : "no", ""]);
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

// ---------- auditor disclosure link ----------
/** Path token: what is disclosed and until when. Content keys and envelopes travel in the URL fragment only. */
export interface Disclosure { v: 1; vault: string; exp: number; tx: string[] }
export type DisclosureKeys = Record<string, string>; // tx hash -> content key of that one memo
const b64url = (o: unknown) => { const u = new TextEncoder().encode(JSON.stringify(o)); return btoa(Array.from(u, (c) => String.fromCharCode(c)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
function unb64url<T>(s: string): T | null {
  try { return JSON.parse(new TextDecoder().decode(fromB64(s.replace(/-/g, "+").replace(/_/g, "/")))) as T; } catch { return null; }
}
export function disclosurePath(d: Disclosure, keys: DisclosureKeys): string {
  return `/audit/${b64url(d)}#key=${b64url(keys)}`;
}
export function readDisclosure(token: string, fragment: string): { d: Disclosure; keys: DisclosureKeys } | null {
  const d = unb64url<Disclosure>(token), keys = unb64url<DisclosureKeys>(fragment.replace(/^#key=/, ""));
  if (d?.v !== 1 || !Array.isArray(d.tx) || typeof d.vault !== "string" || typeof d.exp !== "number" || !keys) return null;
  return { d, keys };
}
