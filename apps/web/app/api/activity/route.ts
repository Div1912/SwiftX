// Activity history in Supabase (server only: the service role key never reaches the browser).
// POST {hash, kind, note}: the transaction must be a successful Testnet tx; the wallet it is stored under is the tx
// source account read from the chain, never a value the client sends, so nobody can write history for another wallet.
// GET ?wallet=G...: that wallet's saved history. The table has RLS on with no policies, so the public anon key sees nothing.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HORIZON = "https://horizon-testnet.stellar.org";
const KINDS = new Set(["open", "repay", "switch", "pay"]);
const LIMIT = 60, WINDOW_MS = 60 * 60 * 1000;
const hits = new Map<string, number[]>(); // in-memory rate limit, resets on restart

const cfg = () => {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? { url: url.replace(/\/$/, ""), key } : null;
};
const fail = (status: number, error: string) => Response.json({ error }, { status });
const limited = (ip: string) => {
  const now = Date.now(), v = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  v.push(now); hits.set(ip, v);
  return v.length > LIMIT;
};
const headers = (key: string) => ({ apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" });

export async function GET(req: Request) {
  const db = cfg();
  if (!db) return Response.json({ enabled: false, items: [] });
  const wallet = new URL(req.url).searchParams.get("wallet") ?? "";
  if (!/^G[A-Z2-7]{55}$/.test(wallet)) return fail(400, "wallet must be a Stellar G-address");
  const r = await fetch(`${db.url}/rest/v1/activity?wallet=eq.${wallet}&select=hash,kind,note,at&order=at.desc&limit=50`, { headers: headers(db.key), cache: "no-store" });
  if (!r.ok) return fail(502, "database read failed");
  const rows = (await r.json()) as { hash: string; kind: string; note: string; at: string }[];
  return Response.json({ enabled: true, items: rows.map((x) => ({ hash: x.hash, kind: x.kind, note: x.note, at: Date.parse(x.at) })) });
}

export async function POST(req: Request) {
  const db = cfg();
  if (!db) return Response.json({ enabled: false });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  if (limited(ip)) return fail(429, "too many requests, try again later");
  let body: { hash?: unknown; kind?: unknown; note?: unknown };
  try { body = await req.json(); } catch { return fail(400, "invalid JSON"); }
  const { hash, kind, note } = body;
  if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) return fail(400, "hash must be 64 hex characters");
  if (typeof kind !== "string" || !KINDS.has(kind)) return fail(400, "unknown kind");
  const text = typeof note === "string" ? note.slice(0, 300) : "";

  const tx = await fetch(`${HORIZON}/transactions/${hash}`, { cache: "no-store" });
  if (tx.status === 404) return fail(404, "transaction not found on Testnet");
  if (!tx.ok) return fail(502, "could not read the transaction");
  const t = (await tx.json()) as { successful?: boolean; source_account?: string; ledger?: number };
  if (!t.successful) return fail(422, "transaction did not succeed");
  if (!t.source_account || !/^G[A-Z2-7]{55}$/.test(t.source_account)) return fail(422, "transaction has no usable source account");

  const r = await fetch(`${db.url}/rest/v1/activity?on_conflict=hash`, {
    method: "POST",
    headers: { ...headers(db.key), Prefer: "resolution=ignore-duplicates,return=minimal" },
    body: JSON.stringify({ hash, wallet: t.source_account, kind, note: text, ledger: t.ledger ?? null }),
  });
  if (!r.ok) return fail(502, "database write failed");
  return Response.json({ ok: true, wallet: t.source_account });
}
