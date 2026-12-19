// A wallet's private settings in Supabase (rescue rules, tracked credit lines, the encrypted card file). Server only.
// The wallet proves itself by signing one message (SEP-53). The signature is kept in an HttpOnly cookie and checked on
// every read and write, so nobody can see or change another wallet's rows. No server secret and no session table.
import { Keypair, hash } from "@stellar/stellar-sdk";
import { DATA_KEY, signInMessage } from "../../../lib/saved-message";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const WALLET = /^G[A-Z2-7]{55}$/;
const COOKIE = "switch_data", MAX_DAYS = 30, MAX_VALUE = 16000, LIMIT = 300, WINDOW_MS = 60 * 60 * 1000;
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

function signedBy(wallet: string, until: number, signature: string) {
  const now = Math.floor(Date.now() / 1000);
  if (!WALLET.test(wallet) || !Number.isInteger(until) || until < now || until > now + MAX_DAYS * 86400 + 600) return false;
  try {
    const digest = hash(Buffer.from(`Stellar Signed Message:\n${signInMessage(wallet, until)}`, "utf8"));
    return Keypair.fromPublicKey(wallet).verify(Buffer.from(digest), Buffer.from(signature, "base64"));
  } catch { return false; }
}
function signedIn(req: Request, wallet: string) {
  const raw = new RegExp(`(?:^|;\\s*)${COOKIE}_${wallet}=([^;]+)`).exec(req.headers.get("cookie") ?? "")?.[1];
  if (!raw) return false;
  const [until, sig] = decodeURIComponent(raw).split(".");
  return signedBy(wallet, Number(until), sig ?? "");
}

export async function POST(req: Request) {
  if (!cfg()) return Response.json({ enabled: false });
  if (limited(req)) return fail(429, "too many requests, try again later");
  const b = (await req.json().catch(() => null)) as { wallet?: unknown; until?: unknown; signature?: unknown } | null;
  if (!b || typeof b.wallet !== "string" || typeof b.until !== "number" || typeof b.signature !== "string" || !signedBy(b.wallet, b.until, b.signature)) return fail(401, "that signature does not match the wallet");
  const secure = new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
  const age = b.until - Math.floor(Date.now() / 1000);
  return Response.json({ ok: true }, { headers: { "Set-Cookie": `${COOKIE}_${b.wallet}=${encodeURIComponent(`${b.until}.${b.signature}`)}; Path=/api/data; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? "; Secure" : ""}` } });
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
