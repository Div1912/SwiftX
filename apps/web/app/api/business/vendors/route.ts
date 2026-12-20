// Approved vendors of a vault. The destination never reaches the server in clear text: it stores a SHA-256, a mask and
// ciphertext only the owner can open. Owner only.
import { ADDRESS, HEX64, UUID, requireSponsor } from "../../../../lib/business-server";
import { Refused, body, db, insert, json, stroops, throttle } from "../../../../lib/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const RAILS = ["STELLAR", "GAIAN_QR", "INR_UPI", "INR_BANK"];
const COLUMNS = "id,vault_id,vendor_name,rail_type,destination_hash,destination_mask,encrypted_details,max_per_tx_usdc,category,active";

export const GET = (req: Request) => json(async () => {
  throttle(req);
  const q = new URL(req.url).searchParams;
  const { vault } = await requireSponsor(req, q.get("wallet"), q.get("vault"));
  return { items: await db<object[]>(`v5_vendors?vault_id=eq.${vault}&active=eq.true&select=${COLUMNS}&order=created_at.asc&limit=200`) };
});

export const POST = (req: Request) => json(async () => {
  throttle(req);
  const b = await body<{ wallet: string; vault: string; name: string; rail: string; destinationHash: string; destinationMask: string; encryptedDetails: string; maxPerTx: string; category: string }>(req);
  const { wallet, vault } = await requireSponsor(req, b.wallet, b.vault);
  const text = (v: unknown, max: number, what: string) => { if (typeof v !== "string" || !v.trim() || v.length > max) throw new Refused(400, `${what} is missing or too long`); return v.trim(); };
  if (!RAILS.includes(b.rail ?? "")) throw new Refused(400, "unknown rail");
  if (!HEX64.test(b.destinationHash ?? "")) throw new Refused(400, "destinationHash must be 64 hex characters");
  if (b.rail === "STELLAR" && ADDRESS.test(b.destinationMask ?? "")) throw new Refused(400, "send a masked address");
  if (!/^\d{1,9}(\.\d{1,7})?$/.test(b.maxPerTx ?? "") || stroops(b.maxPerTx!) <= 0n) throw new Refused(400, "maxPerTx must be a USDC amount");
  return insert("v5_vendors", {
    vault_id: vault, sponsor: wallet, vendor_name: text(b.name, 80, "name"), rail_type: b.rail, destination_hash: b.destinationHash,
    destination_mask: text(b.destinationMask, 80, "destination"), encrypted_details: text(b.encryptedDetails, 4096, "details"),
    max_per_tx_usdc: b.maxPerTx, category: text(b.category, 40, "category"),
  });
});

export const DELETE = (req: Request) => json(async () => {
  throttle(req);
  const b = await body<{ wallet: string; vault: string; id: string }>(req);
  const { vault } = await requireSponsor(req, b.wallet, b.vault);
  if (!UUID.test(b.id ?? "")) throw new Refused(400, "unknown vendor");
  await db(`v5_vendors?id=eq.${b.id}&vault_id=eq.${vault}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ active: false }) });
  return { ok: true };
});
