// Has Circle attested this burn yet? The browser asks every few seconds.
import { irisAttestation } from "../../../../../../sdk/cctp";
import { DOMAINS, fail, irisBase } from "../../../../lib/cctp-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const src = Number(q.get("src") ?? "x"), tx = q.get("tx") ?? "";
  if (!DOMAINS.has(src)) return fail(400, "src must be a supported domain");
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(tx)) return fail(400, "tx must be a transaction hash");
  try { return Response.json(await irisAttestation(irisBase(), src, tx)); }
  catch (e) { return fail(502, (e as Error).message); }
}
