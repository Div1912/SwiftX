// GET: the vault's encrypted spend records and repayments (ciphertext only, useless without the sponsor's view key).
// POST {kind, hash, memo?}: add a record that the chain confirms.
import { VAULT, recordsDeps, registerRecord } from "../../../../lib/records";
import { serverStore } from "../../../../lib/store";
import { isPrivateVault } from "../../../../lib/private-vaults";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const hits = new Map<string, number[]>();
const limited = (ip: string) => { const now = Date.now(), v = (hits.get(ip) ?? []).filter((t) => now - t < 600_000); v.push(now); hits.set(ip, v); return v.length > 30; };

export async function GET(req: Request) {
  const vault = new URL(req.url).searchParams.get("vault") ?? VAULT;
  if (!vault) return Response.json({ error: "no vault is configured" }, { status: 503 });
  try {
    if (vault !== VAULT && !(await isPrivateVault(vault))) return Response.json({ error: "not a private card vault of this app" }, { status: 404 });
    const store = serverStore();
    const [spends, repayments] = await Promise.all([store.listSpends(vault), store.listRepays(vault)]);
    return Response.json({ vaultId: vault, spends, repayments });
  } catch { return Response.json({ error: "could not read the records" }, { status: 502 }); }
}

export async function POST(req: Request) {
  if (limited((req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim())) return Response.json({ error: "too many requests" }, { status: 429 });
  const text = await req.text();
  if (text.length > 8_192) return Response.json({ error: "body too large" }, { status: 413 });
  let body: unknown;
  try { body = JSON.parse(text); } catch { return Response.json({ error: "body must be JSON" }, { status: 400 }); }
  try {
    const asked = (body as { vault?: unknown } | null)?.vault;
    const vaultId = typeof asked === "string" && (await isPrivateVault(asked)) ? asked : VAULT;
    const r = await registerRecord(body, { ...recordsDeps(), vaultId });
    return Response.json(r.body, { status: r.status });
  }
  catch { return Response.json({ error: "could not verify or store the record" }, { status: 502 }); }
}
