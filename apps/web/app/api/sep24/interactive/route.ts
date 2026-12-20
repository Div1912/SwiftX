// SEP-24: start a hosted deposit. Returns the anchor's own page for the user to complete.
import { startDeposit } from "../../../../../../sdk/sep24";
import { ACCOUNT, anchor, fail, jwtOf, proxied } from "../../../../lib/sep24-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = (req: Request) => proxied(async () => {
  const jwt = jwtOf(req);
  if (!jwt) return fail(401, "sign in to the anchor first");
  const b = (await req.json().catch(() => null)) as { asset_code?: unknown; account?: unknown; amount?: unknown } | null;
  if (typeof b?.asset_code !== "string" || !/^(native|[A-Za-z0-9]{1,12})$/.test(b.asset_code)) return fail(400, "asset_code is required");
  if (typeof b.account !== "string" || !ACCOUNT.test(b.account)) return fail(400, "account must be a G address");
  if (b.amount !== undefined && !(typeof b.amount === "string" && /^\d{1,12}(\.\d{1,7})?$/.test(b.amount))) return fail(400, "amount must be a number");
  return Response.json(await startDeposit(await anchor(), jwt, { assetCode: b.asset_code, account: b.account, amount: b.amount as string | undefined }));
});
