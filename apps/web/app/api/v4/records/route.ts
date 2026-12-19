// GET: the vault's encrypted spend records and repayments (ciphertext only, useless without the sponsor's view key).
// POST {kind, hash, memo?}: add a record that the chain confirms.
import { VAULT, recordsDeps, registerRecord } from "../../../../lib/records";
import { serverStore } from "../../../../lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const hits = new Map<string, number[]>();
const limited = (ip: string) => { const now = Date.now(), v = (hits.get(ip) ?? []).filter((t) => now - t < 600_000); v.push(now); hits.set(ip, v); return v.length > 30; };

export async function GET() {
  if (!VAULT) return Response.json({ error: "no vault is configured" }, { status: 503 });
  try {
    const store = serverStore();
    const [spends, repayments] = await Promise.all([store.listSpends(VAULT), store.listRepays(VAULT)]);
    return Response.json({ vaultId: VAULT, spends, repayments });
  } catch { return Response.json({ error: "could not read the records" }, { status: 502 }); }
}

export async function POST(req: Request) {
  if (limited((req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim())) return Response.json({ error: "too many requests" }, { status: 429 });
  const text = await req.text();
  if (text.length > 8_192) return Response.json({ error: "body too large" }, { status: 413 });
  let body: unknown;
  try { body = JSON.parse(text); } catch { return Response.json({ error: "body must be JSON" }, { status: 400 }); }
  try { const r = await registerRecord(body, recordsDeps()); return Response.json(r.body, { status: r.status }); }
  catch { return Response.json({ error: "could not verify or store the record" }, { status: 502 }); }
}
