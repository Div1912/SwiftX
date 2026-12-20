// 3-leg credit statement for a V4 vault: (1) private spends, (2) the Blend borrow behind them, (3) repayments and
// refinancing. Amounts, recipients and memo hashes are re-read from the chain; nothing is taken on a server's word
// except the figures marked "recorded at spend time", which RPC can no longer replay after about 7 days.
import { scValToNative } from "@stellar/stellar-sdk";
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

// ---------- V5: the 4-leg CFO statement ----------
// (1) spend, payout or salary draw, (2) the Blend borrow and its estimated interest, (3) repayments and refinancing,
// (4) on-chain proof. Every figure in a leg is decoded from the transaction itself; descriptions come from invoices and
// payouts the sponsor holds.
export type CfoKind = "payment" | "borrow" | "repayment" | "refinance" | "collateral" | "other";
export interface CfoLeg {
  hash: string; at: number; ledger: number; verified: boolean; via: "rpc" | "horizon" | "none"; kind: CfoKind; fn: string; contract: string;
  amount: bigint; /** new Blend debt this transaction created */ borrowed: bigint; counterparty: string; memoHash: string; problem?: string;
}
export interface CfoNote { description: string; category: string; reference: string }
/** The encrypted invoice record (version 2). Only the sponsor's view key, or an auditor given its content key, reads it. */
export interface InvoiceMeta {
  version: 2; type: "VENDOR_INVOICE" | "INR_CASHOUT" | "GAIAN_QR" | "STREAM_DRAW" | "AGENT_X402";
  merchantName: string; category: string; invoiceNumber: string; gstinOrTaxId?: string;
  fiatRail?: { currency: string; fiatAmount: string; fxRate?: string; beneficiaryMasked: string; ref?: string };
  cardLabel?: string; timestamp: number;
}
export const noteOfInvoice = (m: InvoiceMeta): CfoNote => ({
  description: `${m.merchantName}${m.fiatRail ? ` ${m.fiatRail.currency} ${m.fiatRail.fiatAmount}` : ""}`, category: m.category,
  reference: [m.invoiceNumber, m.gstinOrTaxId].filter(Boolean).join(" / "),
});

const num = (v: unknown) => BigInt(v as bigint | number | string);
type Decoded = Pick<CfoLeg, "kind" | "amount" | "borrowed" | "counterparty" | "memoHash">;

/** What one contract call did with USDC. `usdc` is the debt asset; `pools` are the Blend pools a wallet calls directly. */
export function classifyCall(envelope: string, usdc: string, pools: string[]): (Decoded & { fn: string; contract: string }) | null {
  const c = decodeCall(envelope);
  if (!c) return null;
  const arg = (i: number) => scValToNative(c.args[i]);
  const hex = (i: number) => Array.from(arg(i) as Uint8Array, (x) => x.toString(16).padStart(2, "0")).join("");
  const leg = (kind: CfoKind, amount = 0n, borrowed = 0n, counterparty = "", memoHash = "") => ({ fn: c.fn, contract: c.contract, kind, amount, borrowed, counterparty, memoHash });
  if (c.fn === "transfer" && c.contract === usdc) return leg("payment", num(arg(2)), 0n, String(arg(1)));
  if (c.fn === "borrow_and_pay") { const i = arg(0) as Record<string, unknown>; return leg("payment", num(i.payment_amount), num(i.borrow_amount), String(i.recipient)); }
  if (c.fn === "draw") return leg("payment", num(arg(2)), num(arg(2)), String(arg(1)), hex(5));
  if (c.fn === "spend") return leg("payment", num(arg(2)), num(arg(2)), String(arg(1)));
  if (c.fn === "zk_spend") { const z = decodeZkSpend(envelope)!; return leg("payment", z.amount, z.amount, z.recipient, z.memoHash); }
  if (c.fn === "repay") return leg("repayment", num(arg(1)), 0n, String(arg(0)));
  if (c.fn === "migrate") { const i = arg(0) as Record<string, unknown>; return leg("refinance", num(i.repay_cap), 0n, String(i.dest_pool)); }
  if (c.fn === "deposit_collateral" || c.fn === "withdraw_collateral") return leg("collateral", num(arg(0)));
  if (c.fn === "submit" && pools.includes(c.contract)) { // a wallet's own Blend requests: 4 borrow, 5 repay
    const reqs = (arg(3) as { address: string; amount: bigint; request_type: number }[]).filter((r) => String(r.address) === usdc);
    const sum = (t: number) => reqs.filter((r) => Number(r.request_type) === t).reduce((a, r) => a + num(r.amount), 0n);
    if (sum(4) > 0n) return leg("borrow", sum(4), sum(4), c.contract);
    if (sum(5) > 0n) return leg("repayment", sum(5), 0n, c.contract);
    return leg("collateral");
  }
  return leg("other");
}

export async function cfoLeg(hash: string, fetchTx: (h: string) => Promise<ChainTx | null>, usdc: string, pools: string[]): Promise<CfoLeg> {
  const empty: CfoLeg = { hash, at: 0, ledger: 0, verified: false, via: "none", kind: "other", fn: "", contract: "", amount: 0n, borrowed: 0n, counterparty: "", memoHash: "" };
  const tx = await fetchTx(hash).catch(() => null);
  if (!tx) return { ...empty, problem: "transaction not found" };
  const d = classifyCall(tx.envelope, usdc, pools);
  const base = { ...empty, at: tx.createdAt, ledger: tx.ledger, via: tx.via };
  if (!d) return { ...base, problem: "not a single contract call" };
  return { ...base, ...d, verified: tx.successful, problem: tx.successful ? undefined : "reverted on chain" };
}

/** Interest on one borrow for a year-fraction at today's APY (7 decimals). An estimate: Blend accrues it inside the debt. */
export const interestEstimate = (l: CfoLeg, apy: bigint, now: number): bigint =>
  l.verified && l.borrowed > 0n && now > l.at ? (l.borrowed * apy * BigInt(Math.floor(now - l.at))) / (10_000_000n * 31_536_000n) : 0n;

export function cfoTotals(legs: CfoLeg[]) {
  const sum = (f: (l: CfoLeg) => bigint) => legs.filter((l) => l.verified).reduce((a, l) => a + f(l), 0n);
  return {
    paid: sum((l) => (l.kind === "payment" ? l.amount : 0n)), borrowed: sum((l) => l.borrowed),
    repaid: sum((l) => (l.kind === "repayment" ? l.amount : 0n)), refinanced: sum((l) => (l.kind === "refinance" ? l.amount : 0n)),
    verified: legs.filter((l) => l.verified).length, total: legs.length,
  };
}

const day = (t: number) => (t ? new Date(t * 1000).toISOString().slice(0, 10) : "");
const money = (l: CfoLeg) => usdc(l.kind === "payment" || l.kind === "borrow" ? -l.amount : l.amount);
const csv = (rows: string[][]) => rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
const rowsOf = (legs: CfoLeg[]) => legs.filter((l) => l.verified && ["payment", "borrow", "repayment", "refinance"].includes(l.kind));
const describe = (l: CfoLeg, n: CfoNote | undefined) => n?.description || { payment: "USDC payment", borrow: "Blend borrow", repayment: "Blend repayment", refinance: "Loan moved between pools", collateral: "Collateral", other: l.fn }[l.kind];

/** QuickBooks bank import: Date, Description, Amount (money out is negative), then audit columns. */
export const cfoQuickBooksCsv = (legs: CfoLeg[], notes: Record<string, CfoNote>) => csv([
  ["Date", "Description", "Amount", "Category", "Reference", "Type", "Borrowed", "Counterparty", "Transaction"],
  ...rowsOf(legs).map((l) => [day(l.at), describe(l, notes[l.hash]), money(l), notes[l.hash]?.category ?? "", notes[l.hash]?.reference ?? "", l.kind, usdc(l.borrowed), l.counterparty, l.hash]),
]);
/** Tally voucher import: a payment or receipt voucher per transaction. Amounts are USDC and positive. */
export const cfoTallyCsv = (legs: CfoLeg[], notes: Record<string, CfoNote>) => csv([
  ["Voucher Date", "Voucher Type", "Voucher Number", "Ledger Name", "Amount (USDC)", "Narration"],
  ...rowsOf(legs).map((l) => [
    day(l.at).split("-").reverse().join("-"), l.kind === "payment" ? "Payment" : l.kind === "repayment" ? "Contra" : "Journal", l.hash.slice(0, 16),
    notes[l.hash]?.category || (l.kind === "payment" ? "Vendor payments" : "Blend loan"), usdc(l.amount), `${describe(l, notes[l.hash])} | ${notes[l.hash]?.reference ?? ""} | tx ${l.hash}`,
  ]),
]);
