// Live SWITCH usage on Testnet, read only from chain events (sdk/stats.ts): every SwitchRouter `migrated` event and
// every MoveGuard approval in the RPC's event window. Cached for a minute so page views do not hammer the RPC.
import deploy from "../../../../cli/testnet.json";
import { moveStats, type MoveStats } from "../../../../../sdk/stats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TTL_MS = 60_000;
let cached: { at: number; body: MoveStats } | null = null;

export async function GET() {
  if (!cached || Date.now() - cached.at > TTL_MS) {
    const routers = [...new Set([...deploy.history.routers, ...deploy.routes.map((r) => r.router)])];
    try {
      cached = { at: Date.now(), body: await moveStats(routers, [deploy.moveGuard.contract]) };
    } catch (e) {
      if (!cached) return Response.json({ error: `RPC read failed: ${(e as Error).message.slice(0, 120)}` }, { status: 502 });
    }
  }
  return Response.json(cached!.body, { headers: { "Cache-Control": "public, max-age=60" } });
}
