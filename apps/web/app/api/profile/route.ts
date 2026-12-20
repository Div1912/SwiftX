// A wallet's profile in Supabase (public.profiles). Server only. Works for both kinds of wallet: the request must carry
// the sign-in cookie that POST /api/data sets (a SEP-53 signature, or a passkey assertion for a passkey wallet).
import { checkProfile, type Profile } from "../../../lib/profile-shape";
import { walletSignedIn } from "../../../lib/wallet-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const WALLET = /^[GC][A-Z2-7]{55}$/;
const LIMIT = 120, WINDOW_MS = 60 * 60 * 1000;
const hits = new Map<string, number[]>(); // in-memory rate limit on writes, resets on restart

const cfg = () => {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? { url: `${url.replace(/\/$/, "")}/rest/v1/profiles`, key } : null;
};
const fail = (status: number, error: string) => Response.json({ error }, { status });
const headers = (key: string) => ({ apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" });
const limited = (req: Request) => {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  const now = Date.now(), v = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  v.push(now); hits.set(ip, v);
  return v.length > LIMIT;
};

type Row = { display_name: string; email: string | null; country: string | null; goals: string[] | null; experience: string | null; updated_at: string };
const fromRow = (r: Row): Profile => ({
  displayName: r.display_name, email: r.email ?? "", country: r.country ?? "", goals: (r.goals ?? []) as Profile["goals"],
  experience: (r.experience ?? "") as Profile["experience"], updatedAt: r.updated_at,
});

async function guard(req: Request, wallet: unknown): Promise<Response | null> {
  if (typeof wallet !== "string" || !WALLET.test(wallet)) return fail(400, "wallet must be a Stellar G- or C-address");
  if (!(await walletSignedIn(req, wallet))) return fail(401, "sign in with the wallet first");
  return null;
}

export async function GET(req: Request) {
  const db = cfg();
  if (!db) return Response.json({ enabled: false, profile: null });
  const wallet = new URL(req.url).searchParams.get("wallet") ?? "";
  const no = await guard(req, wallet);
  if (no) return no;
  const r = await fetch(`${db.url}?wallet=eq.${wallet}&select=display_name,email,country,goals,experience,updated_at`, { headers: headers(db.key), cache: "no-store" });
  if (!r.ok) return fail(502, "database read failed");
  const rows = (await r.json()) as Row[];
  return Response.json({ enabled: true, profile: rows[0] ? fromRow(rows[0]) : null });
}

export async function PUT(req: Request) {
  const db = cfg();
  if (!db) return Response.json({ enabled: false });
  if (limited(req)) return fail(429, "too many requests, try again later");
  const b = (await req.json().catch(() => null)) as { wallet?: unknown; profile?: unknown } | null;
  const no = await guard(req, b?.wallet);
  if (no) return no;
  const c = checkProfile(b!.profile);
  if (!c.ok) return fail(400, c.error);
  const p = c.profile, now = new Date().toISOString();
  const r = await fetch(`${db.url}?on_conflict=wallet`, {
    method: "POST",
    headers: { ...headers(db.key), Prefer: "resolution=merge-duplicates,return=representation" },
    body: JSON.stringify({ wallet: b!.wallet, display_name: p.displayName, email: p.email || null, country: p.country || null, goals: p.goals, experience: p.experience || null, updated_at: now }),
  });
  if (!r.ok) return fail(502, "database write failed");
  const rows = (await r.json().catch(() => [])) as Row[];
  return Response.json({ enabled: true, ok: true, profile: rows[0] ? fromRow(rows[0]) : { ...p, updatedAt: now } });
}

/** Deletes the profile row. The wallet, its ID and anything on chain are not touched. */
export async function DELETE(req: Request) {
  const db = cfg();
  if (!db) return Response.json({ enabled: false });
  if (limited(req)) return fail(429, "too many requests, try again later");
  const wallet = new URL(req.url).searchParams.get("wallet") ?? "";
  const no = await guard(req, wallet);
  if (no) return no;
  const r = await fetch(`${db.url}?wallet=eq.${wallet}`, { method: "DELETE", headers: headers(db.key) });
  return r.ok ? Response.json({ enabled: true, ok: true }) : fail(502, "database delete failed");
}
