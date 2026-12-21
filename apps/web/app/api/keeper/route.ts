// SWITCH's keeper for automatic moves. GET ?wallet=C...: MoveGuard's state for that wallet. POST {wallet}: if the
// wallet's rule holds, send SwitchRouter.migrate for it with only a Policy signature (MoveGuard decides; the owner
// signs nothing) and pay the fee. Anyone can run a keeper (`npm run switch -- keeper <wallet>`); this is ours.
// Nothing is sent when MoveGuard or the router would refuse, so a refused call costs no fee.
import { Keypair } from "@stellar/stellar-sdk";
import deploy from "../../../../cli/testnet.json";
import { guardState, keeperMove } from "../../../../../sdk/keeper";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const route = { guard: deploy.moveGuard.contract, router: deploy.router, poolA: deploy.pools.A, poolB: deploy.pools.B, debt: deploy.assets.USDC, collateral: deploy.assets.XLM };
const WALLET = /^C[A-Z2-7]{55}$/;
const WINDOW_MS = 10 * 60 * 1000, PER_IP = 10;
const hits = new Map<string, number[]>();
const fail = (status: number, error: string) => Response.json({ error }, { status });
const payer = () => {
  for (const s of [process.env.SWITCH_KEEPER_SECRET, process.env.SWITCH_RELAYER_SECRET]) { try { if (s) return Keypair.fromSecret(s); } catch { /* next */ } }
  return null;
};
const big = (v: bigint) => v.toString();

export async function GET(req: Request) {
  const wallet = new URL(req.url).searchParams.get("wallet") ?? "";
  if (!WALLET.test(wallet)) return fail(400, "wallet must be a smart wallet (C...) address");
  const st = await guardState(route.guard, wallet);
  return Response.json({ guard: route.guard, installed: st.installed, triggered: st.triggered, keeper: !!payer(),
    rule: st.rule && { trigger_hf: big(st.rule.trigger_hf), min_hf_after: big(st.rule.min_hf_after), cooldown: big(st.rule.cooldown) } });
}

export async function POST(req: Request) {
  const k = payer();
  if (!k) return fail(503, "The keeper is not set up on this server.");
  const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
  const now = Date.now(), v = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (v.length >= PER_IP) return fail(429, "Too many requests, try again in a few minutes.");
  v.push(now); hits.set(ip, v);
  const { wallet } = (await req.json().catch(() => ({}))) as { wallet?: string };
  if (!wallet || !WALLET.test(wallet)) return fail(400, "wallet must be a smart wallet (C...) address");
  try {
    const r = await keeperMove(route, wallet, k);
    return r.status === "confirmed" ? Response.json({ hash: r.hash }) : fail(502, r.error ?? "The move did not confirm.");
  } catch (e) {
    return fail(409, (e as Error).message.slice(0, 200));
  }
}
