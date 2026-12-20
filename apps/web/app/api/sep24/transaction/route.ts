// SEP-24: the live status of one deposit.
import { depositStatus } from "../../../../../../sdk/sep24";
import { anchor, fail, jwtOf, proxied } from "../../../../lib/sep24-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = (req: Request) => proxied(async () => {
  const jwt = jwtOf(req), id = new URL(req.url).searchParams.get("id") ?? "";
  if (!jwt) return fail(401, "sign in to the anchor first");
  if (!/^[\w-]{8,64}$/.test(id)) return fail(400, "id is required");
  return Response.json(await depositStatus(await anchor(), jwt, id));
});
