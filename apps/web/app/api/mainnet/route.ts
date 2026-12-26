// Live Blend V2 status on Stellar Mainnet: which known pools still take new loans and how much debt sits in the ones
// that do not (sdk/exit.ts mainnetSnapshot). Read only. Cached for five minutes, so a busy page reads Mainnet rarely.
import { mainnetSnapshot, type MainnetSnapshot } from "../../../../../sdk/exit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const TTL_MS = 5 * 60 * 1000;
let cached: { at: number; body: string } | null = null;
let pending: Promise<MainnetSnapshot> | null = null;
const big = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);

export async function GET() {
  if (!cached || Date.now() - cached.at > TTL_MS) {
    try {
      pending ??= mainnetSnapshot();
      cached = { at: Date.now(), body: JSON.stringify(await pending, big) };
    } catch (e) {
      if (!cached) return Response.json({ error: `Could not read Mainnet just now: ${(e as Error).message.slice(0, 120)}` }, { status: 502 });
    } finally { pending = null; }
  }
  return new Response(cached.body, { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=60" } });
}
