// A wallet's private settings in Supabase (rescue rules, tracked credit lines, the encrypted card file). Server only.
// The wallet proves itself by signing one message (SEP-53; a passkey wallet signs it with its passkey instead). The proof
// is kept in an HttpOnly cookie and checked on every read and write, so nobody can see or change another wallet's rows.
// No server secret and no session table. POST is the one sign-in for every route under /api (see lib/wallet-auth.ts).
import { DATA_KEY } from "../../../lib/saved-message";
import { hostOf, passkeySignedBy, sessionCookie, signedBy, signedIn, type PasskeyProof } from "../../../lib/wallet-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const WALLET = /^G[A-Z2-7]{55}$/;
const MAX_VALUE = 16000, LIMIT = 300, WINDOW_MS = 60 * 60 * 1000;
const hits = new Map<string, number[]>(); // in-memory rate limit, resets on restart

const cfg = () => {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? { url: `${url.replace(/\/$/, "")}/rest/v1/user_data`, key } : null;
};
const fail = (status: number, error: string) => Response.json({ error }, { status });
const headers = (key: string) => ({ apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" });
const limited = (req: Request) => {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  const now = Date.now(), v = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  v.push(now); hits.set(ip, v);
  return v.length > LIMIT;
};

export async function POST(req: Request) {
  if (!cfg()) return Response.json({ enabled: false });
  if (limited(req)) return fail(429, "too many requests, try again later");
  const b = (await req.json().catch(() => null)) as { wallet?: unknown; until?: unknown; signature?: unknown; passkey?: PasskeyProof } | null;
  if (!b || typeof b.wallet !== "string" || typeof b.until !== "number") return fail(400, "wallet and until are required");
  if (b.passkey && typeof b.passkey === "object") {
    if (!(await passkeySignedBy(b.wallet, b.until, b.passkey, hostOf(req)))) return fail(401, "that passkey signature does not match the wallet");
    return Response.json({ ok: true }, { headers: { "Set-Cookie": sessionCookie(req, b.wallet, b.until, b.passkey) } });
  }
  if (typeof b.signature !== "string" || !signedBy(b.wallet, b.until, b.signature)) return fail(401, "that signature does not match the wallet");
  return Response.json({ ok: true }, { headers: { "Set-Cookie": sessionCookie(req, b.wallet, b.until, b.signature) } });
}

export async function GET(req: Request) {
  const db = cfg();
  if (!db) return Response.json({ enabled: false, items: {} });
  const wallet = new URL(req.url).searchParams.get("wallet") ?? "";
  if (!WALLET.test(wallet)) return fail(400, "wallet must be a Stellar G-address");
  if (!signedIn(req, wallet)) return fail(401, "sign in with the wallet first");
  const r = await fetch(`${db.url}?wallet=eq.${wallet}&select=key,value`, { headers: headers(db.key), cache: "no-store" });
  if (!r.ok) return fail(502, "database read failed");
  const rows = (await r.json()) as { key: string; value: string }[];
  return Response.json({ enabled: true, items: Object.fromEntries(rows.map((x) => [x.key, x.value])) });
}

export async function PUT(req: Request) {
  const db = cfg();
  if (!db) return Response.json({ enabled: false });
  if (limited(req)) return fail(429, "too many requests, try again later");
  const b = (await req.json().catch(() => null)) as { wallet?: unknown; key?: unknown; value?: unknown } | null;
  if (!b || typeof b.wallet !== "string" || !WALLET.test(b.wallet)) return fail(400, "wallet must be a Stellar G-address");
  if (!signedIn(req, b.wallet)) return fail(401, "sign in with the wallet first");
  if (typeof b.key !== "string" || !DATA_KEY.test(b.key)) return fail(400, "unknown key");
  if (typeof b.value !== "string" || b.value.length > MAX_VALUE) return fail(400, "value is missing or too large");
  const r = await fetch(`${db.url}?on_conflict=wallet,key`, {
    method: "POST",
    headers: { ...headers(db.key), Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ wallet: b.wallet, key: b.key, value: b.value, updated_at: new Date().toISOString() }),
  });
  return r.ok ? Response.json({ enabled: true, ok: true }) : fail(502, "database write failed");
}
