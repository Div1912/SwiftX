// Invoices of a vault. POST runs the Policy Critic again on the server; PATCH marks one paid only when the chain (or a
// settled payout, itself checked on chain) shows the money arriving, and one transaction pays one invoice. Owner only,
// except GET ?hashes=, which returns ciphertext for transactions the caller already knows (used by auditor links).
import { createHash } from "node:crypto";
import { criticize } from "../../../../../../sdk/critic";
import { ADDRESS, HEX64, UUID, requireSponsor } from "../../../../lib/business-server";
import { Refused, body, db, fxRate, insert, json, readPayment, stroops, throttle, units, type Order } from "../../../../lib/orders";
import { SANDBOX_STATUS, usdcFor } from "../../../../lib/payout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

interface Vendor { id: string; rail_type: string; destination_hash: string; destination_mask: string; max_per_tx_usdc: number; active: boolean }
interface Invoice { id: string; vault_id: string; vendor_id: string; invoice_no: string; amount_usdc: number; rail_type: string; status: string; memo_hash: string | null; encrypted_invoice: string; tx_hash: string | null; created_at: string }
const COLUMNS = "id,vault_id,vendor_id,invoice_no,amount_usdc,rail_type,status,memo_hash,encrypted_invoice,tx_hash,created_at";
const fixed = (v: number) => v.toFixed(7);

export const GET = (req: Request) => json(async () => {
  throttle(req);
  const q = new URL(req.url).searchParams, hashes = q.get("hashes");
  if (hashes) {
    const list = hashes.split(",").filter((h) => HEX64.test(h)).slice(0, 50);
    return { items: list.length ? await db<object[]>(`v5_invoices?tx_hash=in.(${list.join(",")})&select=tx_hash,encrypted_invoice`) : [] };
  }
  const { vault } = await requireSponsor(req, q.get("wallet"), q.get("vault"));
  return { items: await db<Invoice[]>(`v5_invoices?vault_id=eq.${vault}&select=${COLUMNS}&order=created_at.desc&limit=100`) };
});

export const POST = (req: Request) => json(async () => {
  throttle(req);
  const b = await body<{ wallet: string; vault: string; vendorId: string; invoiceNo: string; amount: string; currency: string; encryptedInvoice: string }>(req);
  const { vault } = await requireSponsor(req, b.wallet, b.vault);
  if (!UUID.test(b.vendorId ?? "")) throw new Refused(400, "unknown vendor");
  const [vendor] = await db<Vendor[]>(`v5_vendors?id=eq.${b.vendorId}&vault_id=eq.${vault}&active=eq.true&select=*`);
  if (!vendor) throw new Refused(404, "That vendor is not on the approved list.");
  const invoiceNo = (b.invoiceNo ?? "").trim();
  if (!invoiceNo || invoiceNo.length > 64) throw new Refused(400, "invoice number is missing or too long");
  if (typeof b.encryptedInvoice !== "string" || !b.encryptedInvoice || b.encryptedInvoice.length > 8192) throw new Refused(400, "encryptedInvoice is missing or too large");
  if (!/^\d{1,9}(\.\d{1,7})?$/.test(b.amount ?? "") || stroops(b.amount!) <= 0n) throw new Refused(400, "amount must be a number");
  const currency = String(b.currency ?? "USDC").toUpperCase();
  // A fiat invoice is converted at today's market rate for the cap check; the rate is locked only when it is paid.
  const usdc = currency === "USDC" ? stroops(b.amount!) : usdcFor(stroops(b.amount!) / 100_000n, await fxRate(currency));
  const earlier = await db<{ status: string }[]>(`v5_invoices?vault_id=eq.${vault}&vendor_id=eq.${vendor.id}&invoice_no=eq.${encodeURIComponent(invoiceNo)}&status=neq.REJECTED&select=status`);
  if (earlier.length) throw new Refused(409, "This vendor already has an invoice with that number.");
  const since = new Date(Date.now() - 600_000).toISOString();
  const recent = await db<{ created_at: string }[]>(`v5_invoices?vault_id=eq.${vault}&status=eq.PAID&created_at=gt.${since}&select=created_at`);
  const verdict = criticize(
    { allowedMerchants: [vendor.destination_hash], maxSingleTx: stroops(fixed(vendor.max_per_tx_usdc)), burstMax: 3, burstWindowSec: 600, minMarginBps: 0 },
    // An invoice is a cost, not a resale, so there is no margin test; spending room is enforced by the funding source.
    { merchant: vendor.destination_hash, amount: usdc, expectedRevenue: usdc, estimatedCost: 0n, remaining: usdc, recentSpends: recent.map((r) => Date.parse(r.created_at) / 1000), now: Date.now() / 1000 },
  );
  const envelope = Buffer.from(b.encryptedInvoice, "utf8");
  const row = await insert<Invoice>("v5_invoices", {
    vault_id: vault, vendor_id: vendor.id, invoice_no: invoiceNo, amount_usdc: units(usdc), rail_type: vendor.rail_type,
    status: verdict.approved ? "PENDING" : "REJECTED", memo_hash: createHash("sha256").update(envelope).digest("hex"), encrypted_invoice: b.encryptedInvoice,
  });
  return { invoice: row, approved: verdict.approved, reasons: verdict.reasons };
});

export const PATCH = (req: Request) => json(async () => {
  throttle(req);
  const b = await body<{ wallet: string; vault: string; id: string; txHash: string; destination: string }>(req);
  const { wallet, vault } = await requireSponsor(req, b.wallet, b.vault);
  if (!UUID.test(b.id ?? "") || !HEX64.test(b.txHash ?? "")) throw new Refused(400, "id and txHash are required");
  const [invoice] = await db<Invoice[]>(`v5_invoices?id=eq.${b.id}&vault_id=eq.${vault}&select=${COLUMNS}`);
  if (!invoice || invoice.status !== "PENDING") throw new Refused(409, "That invoice is not waiting for payment.");
  const [vendor] = await db<Vendor[]>(`v5_vendors?id=eq.${invoice.vendor_id}&select=*`);
  let paid = stroops(fixed(invoice.amount_usdc));
  if (invoice.rail_type === "STELLAR") {
    if (!ADDRESS.test(b.destination ?? "") || createHash("sha256").update(b.destination!).digest("hex") !== vendor.destination_hash) throw new Refused(422, "That is not this vendor's address.");
    const p = await readPayment(b.txHash!, b.destination!);
    if (p.amount !== paid) throw new Refused(422, `The transaction sent ${units(p.amount)} USDC, but the invoice is for ${fixed(invoice.amount_usdc)}.`);
    if (p.at < Date.parse(invoice.created_at) / 1000 - 60) throw new Refused(422, "That payment is older than the invoice.");
  } else {
    const [order] = await db<Order[]>(`v5_cashout_orders?tx_hash=eq.${b.txHash}&status=eq.${SANDBOX_STATUS}&select=*`);
    if (!order || order.destination_mask !== vendor.destination_mask) throw new Refused(422, "No settled payout to this vendor uses that transaction.");
    if (order.payer_address && order.payer_address !== wallet && order.source_rail !== "V5_STREAM") throw new Refused(422, "That payout was made by another wallet.");
    paid = stroops(order.usdc_amount);
    if (paid > stroops(fixed(vendor.max_per_tx_usdc))) throw new Refused(422, "That payout is above the vendor's cap.");
  }
  const rows = await db<Invoice[]>(`v5_invoices?id=eq.${invoice.id}&status=eq.PENDING&select=${COLUMNS}`, {
    method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify({ status: "PAID", tx_hash: b.txHash, amount_usdc: units(paid) }),
  });
  if (!rows.length) throw new Refused(409, "That invoice was already marked paid.");
  return rows[0];
});
