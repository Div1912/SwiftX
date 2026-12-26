// Keeper sweep: finds every passkey wallet that turned on automatic moves (from the relayer's own history), checks
// each wallet's MoveGuard rule, and sends the move for those whose rule holds. A schedule calls it (see
// .github/workflows/keeper.yml); anyone may call it, because MoveGuard decides on chain and nothing is sent when it
// would refuse. At most one sweep a minute.
import { Keypair } from "@stellar/stellar-sdk";
import deploy from "../../../../../cli/testnet.json";
import { guardState, keeperMove, walletsWithGuard } from "../../../../../../sdk/keeper";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const route = { guard: deploy.moveGuard.contract, router: deploy.router, poolA: deploy.pools.A, poolB: deploy.pools.B, debt: deploy.assets.USDC, collateral: deploy.assets.XLM };
const key = (s?: string) => { try { return s ? Keypair.fromSecret(s) : null; } catch { return null; } };
let last = 0;

export async function GET() {
  const relayer = key(process.env.SWITCH_RELAYER_SECRET);
  const payer = key(process.env.SWITCH_KEEPER_SECRET) ?? relayer;
  if (!relayer || !payer) return Response.json({ error: "The keeper is not set up on this server." }, { status: 503 });
  if (Date.now() - last < 60_000) return Response.json({ error: "A sweep ran less than a minute ago." }, { status: 429 });
  last = Date.now();
  const wallets = await walletsWithGuard(relayer.publicKey(), route.guard);
  const results: { wallet: string; result: string }[] = [];
  for (const w of wallets) {
    const st = await guardState(route.guard, w).catch(() => null);
    if (!st?.installed || !st.rule) { results.push({ wallet: w, result: "MoveGuard is not on this wallet now" }); continue; }
    if (!st.triggered) { results.push({ wallet: w, result: "rule does not hold" }); continue; }
    try {
      const r = await keeperMove(route, w, payer);
      results.push({ wallet: w, result: r.status === "confirmed" ? `moved ${r.hash}` : `not confirmed: ${r.error ?? r.status}` });
    } catch (e) { results.push({ wallet: w, result: (e as Error).message.slice(0, 160) }); }
  }
  return Response.json({ at: new Date().toISOString(), wallets: wallets.length, results });
}
