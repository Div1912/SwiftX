// Exit desk API: GET ?account=G... or C... returns that Stellar Mainnet account's Blend V2 positions, which pools no
// longer lend, and the move SWITCH would make (sdk/exit.ts). Read only: it sends nothing and stores nothing.
import { exitReport } from "../../../../../sdk/exit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ACCOUNT = /^[GC][A-Z2-7]{55}$/;
const WINDOW_MS = 10 * 60 * 1000, PER_IP = 20;
const hits = new Map<string, number[]>();
const big = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);

export async function GET(req: Request) {
  const account = new URL(req.url).searchParams.get("account")?.trim() ?? "";
  if (!ACCOUNT.test(account)) return Response.json({ error: "Enter a Stellar Mainnet address (G... or C...)." }, { status: 400 });
  const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
  const now = Date.now(), v = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (v.length >= PER_IP) return Response.json({ error: "Too many lookups, try again in a few minutes." }, { status: 429 });
  v.push(now); hits.set(ip, v);
  try {
    return new Response(JSON.stringify(await exitReport(account), big), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: `Could not read Mainnet just now: ${(e as Error).message.slice(0, 120)}` }, { status: 502 });
  }
}
