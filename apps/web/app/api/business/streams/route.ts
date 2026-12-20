// Which wallets a salary vault pays. GET ?employee= (the vaults that registered this wallet, for the Pay screen),
// GET ?vault= (the employees of a vault; the chain already shows them), POST (the owner registers one, checked on chain).
import { readStream } from "../../../../../../sdk/streaming";
import { ADDRESS, VAULT, requireSponsor } from "../../../../lib/business-server";
import { Refused, body, db, json, throttle } from "../../../../lib/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export const GET = (req: Request) => json(async () => {
  throttle(req);
  const q = new URL(req.url).searchParams, employee = q.get("employee"), vault = q.get("vault");
  const filter = employee && ADDRESS.test(employee) ? `employee=eq.${employee}` : vault && VAULT.test(vault) ? `vault_id=eq.${vault}` : null;
  if (!filter) throw new Refused(400, "employee or vault is required");
  return { items: await db<object[]>(`v5_streaming_lines?${filter}&select=vault_id,employee,label&limit=100`) };
});

export const POST = (req: Request) => json(async () => {
  throttle(req);
  const b = await body<{ wallet: string; vault: string; employee: string; label: string }>(req);
  const { wallet, vault } = await requireSponsor(req, b.wallet, b.vault);
  if (typeof b.employee !== "string" || !ADDRESS.test(b.employee)) throw new Refused(400, "employee must be a Stellar address");
  if (!(await readStream(vault, b.employee))) throw new Refused(422, "That wallet has no stream on this vault.");
  await db("v5_streaming_lines?on_conflict=vault_id,employee", {
    method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ vault_id: vault, sponsor: wallet, employee: b.employee, label: typeof b.label === "string" ? b.label.slice(0, 80) : null }),
  });
  return { ok: true };
});
