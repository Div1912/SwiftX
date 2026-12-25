// Can savers leave today? GET returns how much USDC is saved in each known place on Stellar Mainnet and how much cash is
// there to pay it out; GET ?account=G... or C... adds what that account holds and could take out now (sdk/cash.ts).
// Read only: it sends nothing and stores nothing. The shared part is cached for one minute.
import { cashSnapshot, mySavings, type CashSnapshot } from "../../../../../sdk/cash";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const ACCOUNT = /^[GC][A-Z2-7]{55}$/;
const TTL_MS = 60 * 1000, WINDOW_MS = 10 * 60 * 1000, PER_IP = 20;
const hits = new Map<string, number[]>();
let cached: { at: number; body: string } | null = null;
let pending: Promise<CashSnapshot> | null = null;
const big = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);
const json = (body: string, cache: string) => new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": cache } });
const failed = (e: unknown) => Response.json({ error: `Could not read Mainnet just now: ${(e as Error).message.slice(0, 120)}` }, { status: 502 });

export async function GET(req: Request) {
  const account = new URL(req.url).searchParams.get("account")?.trim();
  if (account !== undefined) {
    if (!ACCOUNT.test(account)) return Response.json({ error: "Enter a Stellar Mainnet address (G... or C...)." }, { status: 400 });
    const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
    const now = Date.now(), v = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
    if (v.length >= PER_IP) return Response.json({ error: "Too many lookups, try again in a few minutes." }, { status: 429 });
    v.push(now); hits.set(ip, v);
    try { return json(JSON.stringify({ savings: await mySavings(account) }, big), "no-store"); } catch (e) { return failed(e); }
  }
  if (!cached || Date.now() - cached.at > TTL_MS) {
    try {
      pending ??= cashSnapshot();
      cached = { at: Date.now(), body: JSON.stringify(await pending, big) };
    } catch (e) {
      if (!cached) return failed(e);
    } finally { pending = null; }
  }
  return json(cached.body, "public, max-age=30");
}
