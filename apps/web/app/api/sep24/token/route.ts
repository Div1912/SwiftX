// SEP-10 step 2: exchange the wallet-signed challenge for the anchor's short-lived token.
import { getToken } from "../../../../../../sdk/sep24";
import { anchor, fail, proxied } from "../../../../lib/sep24-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = (req: Request) => proxied(async () => {
  const b = (await req.json().catch(() => null)) as { transaction?: unknown } | null;
  if (typeof b?.transaction !== "string" || b.transaction.length > 20_000) return fail(400, "transaction is required");
  return Response.json(await getToken(await anchor(), b.transaction));
});
