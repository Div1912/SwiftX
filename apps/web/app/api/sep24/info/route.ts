// What the anchor sells: its assets, limits and whether it charges a fee.
import { anchorAssets } from "../../../../../../sdk/sep24";
import { anchor, proxied } from "../../../../lib/sep24-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = () => proxied(async () => {
  const a = await anchor();
  return Response.json({ domain: a.domain, signingKey: a.signingKey, ...(await anchorAssets(a)) });
});
