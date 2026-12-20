// Live CCTP V2 fees from Circle for one route. One end is always Stellar.
import { STELLAR_DOMAIN, irisFees } from "../../../../../../sdk/cctp";
import { DOMAINS, fail, irisBase } from "../../../../lib/cctp-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const src = Number(q.get("src") ?? "x"), dst = Number(q.get("dst") ?? "x");
  if (!DOMAINS.has(src) || !DOMAINS.has(dst) || src === dst || (src !== STELLAR_DOMAIN && dst !== STELLAR_DOMAIN)) return fail(400, "src and dst must be Stellar (27) and a supported EVM testnet");
  try { return Response.json({ fees: await irisFees(irisBase(), src, dst, q.get("forward") === "true") }); }
  catch (e) { return fail(502, (e as Error).message); }
}
