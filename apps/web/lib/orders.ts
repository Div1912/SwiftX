// Server only: fiat quotes and settlement claims (v5_cashout_orders). A claim is accepted once, and only when the chain
// shows that exact USDC amount arriving at the settlement wallet inside the quote's window. The fiat leg is simulated.
import { createHash, randomBytes, randomInt } from "node:crypto";
import { rpc, scValToNative } from "@stellar/stellar-sdk";
import deploy from "../../cli/testnet.json";
import { contractEvents, decodeCall } from "../../../sdk/private";
import { server } from "../../../sdk/positions";
import { QUOTE_TTL_SEC, SANDBOX_STATUS, rateText, scaleRate, usdcFor, type SourceRail } from "./payout";

export const anchorAddress = () => process.env.SWITCH_INR_ANCHOR_ADDRESS || deploy.cashout.anchor;

export class Refused extends Error { constructor(readonly status: number, message: string) { super(message); } }
export const json = async (handler: () => Promise<unknown>) => {
  try { return Response.json(await handler()); }
  catch (e) {
    if (e instanceof Refused) return Response.json({ error: e.message }, { status: e.status });
    console.error("orders:", e instanceof Error ? e.message.slice(0, 200) : "unknown error");
    return Response.json({ error: "Something went wrong on the server." }, { status: 500 });
  }
};

const LIMIT = 120, WINDOW_MS = 10 * 60 * 1000;
const hits = new Map<string, number[]>(); // in memory, resets on restart
export function throttle(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  const now = Date.now(), v = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  v.push(now); hits.set(ip, v);
  if (v.length > LIMIT) throw new Refused(429, "Too many requests, try again in a few minutes.");
}
export async function body<T>(req: Request): Promise<Partial<T>> {
  const text = await req.text();
  if (text.length > 12_000) throw new Refused(413, "body too large");
  try { const v = JSON.parse(text); if (v && typeof v === "object") return v as Partial<T>; } catch { /* below */ }
  throw new Refused(400, "body must be a JSON object");
}

// ---------- database (service role, server only) ----------
export async function db<T>(path: string, init: RequestInit = {}): Promise<T> {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Refused(503, "The database is not configured on this server.");
  const r = await fetch(`${url.replace(/\/$/, "")}/rest/v1/${path}`, {
    ...init, cache: "no-store", headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(init.headers as object) },
  });
  if (r.status === 409) throw new Refused(409, "That record already exists (a transaction can only be used once).");
  if (!r.ok) throw new Refused(502, "database request failed");
  const text = await r.text();
  return (text ? JSON.parse(text) : null) as T;
}
export const insert = <T>(table: string, row: object) => db<T[]>(table, { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(row) }).then((rows) => rows[0]);

// ---------- market FX ----------
let fxCache: { at: number; rates: Record<string, number> } | null = null;
/** Fiat per US dollar (taken as USDC), cached 60 s. Source: https://www.exchangerate-api.com (open access, no key). */
export async function fxRate(currency: string): Promise<bigint> {
  if (!fxCache || Date.now() - fxCache.at > 60_000) {
    const r = await fetch("https://open.er-api.com/v6/latest/USD", { cache: "no-store" });
    const j = (await r.json().catch(() => null)) as { result?: string; rates?: Record<string, number> } | null;
    if (!r.ok || j?.result !== "success" || !j.rates) throw new Refused(502, "Could not read the exchange rate. Try again.");
    fxCache = { at: Date.now(), rates: j.rates };
  }
  const rate = fxCache.rates[currency];
  if (!rate || !(rate > 0)) throw new Refused(422, `No exchange rate for ${currency}.`);
  return scaleRate(rate);
}

// ---------- quotes ----------
export type FiatRail = "GAIAN_QR" | "INR_UPI" | "INR_BANK";
export interface Order {
  quote_id: string; rail_type: FiatRail; fiat_currency: string; fiat_amount: string; fx_rate: string; usdc_amount: string;
  settlement_address: string; destination_mask: string; source_rail: SourceRail | null; payer_address: string | null; vault_id: string | null;
  tx_hash: string | null; status: string; payout_ref: string | null; expires_at: string; created_at: string;
}
const COLUMNS = "quote_id,rail_type,fiat_currency,fiat_amount,fx_rate,usdc_amount,settlement_address,destination_mask,source_rail,payer_address,vault_id,tx_hash,status,payout_ref,expires_at,created_at";
const ADDRESS = /^[GC][A-Z2-7]{55}$/, VAULT = /^C[A-Z2-7]{55}$/;
export const units = (stroops: bigint) => `${stroops / 10_000_000n}.${String(stroops % 10_000_000n).padStart(7, "0")}`;
export const stroops = (decimal: string | number) => { const [i, f = ""] = String(decimal).split("."); return BigInt(i) * 10_000_000n + BigInt(f.padEnd(7, "0").slice(0, 7)); };

export async function createQuote(o: { rail: FiatRail; currency: string; fiatMinor: bigint; rate: bigint; mask: string; payer?: unknown; vault?: unknown }) {
  // A few random stroops make every quoted amount its own, so one payment cannot be claimed against another quote.
  const usdc = usdcFor(o.fiatMinor, o.rate) + BigInt(randomInt(1, 1000));
  const quoteId = `q_${randomBytes(16).toString("hex")}`;
  const expiresAt = new Date(Date.now() + QUOTE_TTL_SEC * 1000).toISOString();
  await insert("v5_cashout_orders", {
    quote_id: quoteId, rail_type: o.rail, fiat_currency: o.currency, fiat_amount: `${o.fiatMinor / 100n}.${String(o.fiatMinor % 100n).padStart(2, "0")}`,
    fx_rate: rateText(o.rate), usdc_amount: units(usdc), settlement_address: anchorAddress(), destination_mask: o.mask.slice(0, 80), status: "QUOTED",
    payer_address: typeof o.payer === "string" && ADDRESS.test(o.payer) ? o.payer : null,
    vault_id: typeof o.vault === "string" && VAULT.test(o.vault) ? o.vault : null, expires_at: expiresAt,
  });
  return { quoteId, usdcAmount: usdc.toString(), fxRate: rateText(o.rate), anchorAddress: anchorAddress(), expiresAt, destinationMask: o.mask };
}

// ---------- reading the payment back from the chain ----------
export interface Payment { rail: SourceRail; payer: string | null; vaultId: string | null; ledger: number; at: number; memoHash: string | null }
const USDC = deploy.assets.USDC;

/** The USDC this successful transaction delivered to `to`, and which SWITCH source made it. */
export async function readPayment(txHash: string, to: string): Promise<Payment & { amount: bigint }> {
  let r = await server().getTransaction(txHash);
  for (let i = 0; r.status === "NOT_FOUND" && i < 4; i++) { await new Promise((ok) => setTimeout(ok, 1500)); r = await server().getTransaction(txHash); }
  if (r.status === "NOT_FOUND") throw new Refused(404, "Transaction not found on Testnet.");
  if (r.status !== "SUCCESS") throw new Refused(422, "That transaction did not succeed.");
  const ok = r as rpc.Api.GetSuccessfulTransactionResponse;
  let amount = 0n, from = "";
  for (const e of contractEvents(ok, USDC, "transfer")) {
    const [sender, receiver] = e.topics as [string, string];
    if (receiver !== to) continue;
    amount += typeof e.data === "bigint" ? e.data : BigInt((e.data as { amount: bigint }).amount);
    from = sender;
  }
  if (amount === 0n) throw new Refused(422, "That transaction did not send USDC to the settlement wallet.");
  const call = decodeCall(ok.envelopeXdr.toXDR("base64"));
  if (!call) throw new Refused(422, "That is not a single contract call.");
  const arg = (i: number) => scValToNative(call.args[i]);
  const hex = (v: unknown) => Buffer.from(v as Uint8Array).toString("hex");
  const base = { ledger: ok.ledger, at: Number(ok.createdAt), amount };
  if (call.fn === "zk_spend") return { ...base, rail: "V4_ZK", payer: null, vaultId: call.contract, memoHash: hex(arg(5)) }; // the card holder stays private
  if (call.fn === "draw") return { ...base, rail: "V5_STREAM", payer: String(arg(0)), vaultId: call.contract, memoHash: hex(arg(5)) };
  if (call.fn === "spend") return { ...base, rail: "V3_CARD", payer: String(arg(0)), vaultId: call.contract, memoHash: null };
  return { ...base, rail: "V2_CREDIT", payer: from, vaultId: null, memoHash: null };
}

const ref = (kind: "UTR" | "GAIAN", quoteId: string, txHash: string, at: number) =>
  `SIM-${kind}-${new Date(at * 1000).toISOString().slice(0, 10).replaceAll("-", "")}-${createHash("sha256").update(`${quoteId}|${txHash}`).digest("hex").slice(0, 6).toUpperCase()}`;

export interface Claim { quoteId?: unknown; txHash?: unknown; memoHash?: unknown; encryptedBeneficiary?: unknown }
/** Accepts one payment for one quote and returns the receipt. Replays, late payments and wrong amounts are refused. */
export async function settle(c: Claim, rails: FiatRail[]): Promise<Order & { memo_hash: string | null; ledger: number }> {
  const { quoteId, txHash, memoHash, encryptedBeneficiary } = c;
  if (typeof quoteId !== "string" || !/^q_[0-9a-f]{32}$/.test(quoteId)) throw new Refused(400, "unknown quoteId");
  if (typeof txHash !== "string" || !/^[0-9a-f]{64}$/.test(txHash)) throw new Refused(400, "txHash must be 64 hex characters");
  if (memoHash !== undefined && (typeof memoHash !== "string" || !/^[0-9a-f]{64}$/.test(memoHash))) throw new Refused(400, "memoHash must be 64 hex characters");
  if (encryptedBeneficiary !== undefined && (typeof encryptedBeneficiary !== "string" || encryptedBeneficiary.length > 4096 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encryptedBeneficiary))) throw new Refused(400, "encryptedBeneficiary must be base64");
  const [order] = await db<Order[]>(`v5_cashout_orders?quote_id=eq.${quoteId}&select=${COLUMNS}`);
  if (!order || !rails.includes(order.rail_type)) throw new Refused(404, "No such quote.");
  const used = await db<{ quote_id: string }[]>(`v5_cashout_orders?tx_hash=eq.${txHash}&select=quote_id`);
  if (used.length) throw new Refused(409, "That transaction has already been used for a payout.");
  if (order.status !== "QUOTED") throw new Refused(409, "That quote has already been settled or has expired.");
  const p = await readPayment(txHash, order.settlement_address);
  if (p.amount !== stroops(order.usdc_amount)) throw new Refused(422, `The transaction sent ${units(p.amount)} USDC, but the quote is for ${order.usdc_amount}.`);
  const opened = Date.parse(order.created_at) / 1000 - 10, closed = Date.parse(order.expires_at) / 1000 + 10;
  if (p.at < opened || p.at > closed) throw new Refused(410, "The payment was made outside the quote's two minutes.");
  if (p.rail === "V5_STREAM" && memoHash !== p.memoHash) throw new Refused(422, "memoHash does not match the one committed on chain.");
  const update = {
    status: SANDBOX_STATUS, tx_hash: txHash, source_rail: p.rail, payer_address: p.payer, vault_id: p.vaultId ?? order.vault_id,
    payout_ref: ref(order.rail_type === "GAIAN_QR" ? "GAIAN" : "UTR", quoteId, txHash, p.at), encrypted_beneficiary: encryptedBeneficiary ?? null,
  };
  const rows = await db<Order[]>(`v5_cashout_orders?quote_id=eq.${quoteId}&status=eq.QUOTED&select=${COLUMNS}`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(update) });
  if (!rows.length) throw new Refused(409, "That quote has already been settled.");
  return { ...rows[0], memo_hash: p.memoHash ?? (memoHash as string | undefined) ?? null, ledger: p.ledger };
}

/** Settled payouts of one wallet or one vault, newest first (masked destinations only). */
export function history(url: string): Promise<Order[]> {
  const q = new URL(url).searchParams, payer = q.get("payer"), vault = q.get("vault");
  const filter = payer && ADDRESS.test(payer) ? `payer_address=eq.${payer}` : vault && VAULT.test(vault) ? `vault_id=eq.${vault}` : null;
  if (!filter) return Promise.reject(new Refused(400, "payer or vault is required"));
  return db<Order[]>(`v5_cashout_orders?${filter}&status=eq.${SANDBOX_STATUS}&select=${COLUMNS}&order=created_at.desc&limit=50`);
}
