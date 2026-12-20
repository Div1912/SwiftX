// SEP-10 step 1: the unsigned challenge for this wallet. The browser checks it and the wallet signs it.
import { getChallenge } from "../../../../../../sdk/sep24";
import { ACCOUNT, anchor, fail, proxied } from "../../../../lib/sep24-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = (req: Request) => proxied(async () => {
  const account = new URL(req.url).searchParams.get("account") ?? "";
  if (!ACCOUNT.test(account)) return fail(400, "account must be a G address");
  return Response.json(await getChallenge(await anchor(), account));
});
