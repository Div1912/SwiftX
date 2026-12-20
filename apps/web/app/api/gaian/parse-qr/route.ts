// Reads a local bank QR. With Gaian keys the bank and account name come from Gaian; otherwise from the code itself.
import { parseEmv } from "../../../../lib/emvco";
import { gaian } from "../../../../lib/gaian";
import { Refused, body, json, throttle } from "../../../../lib/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = (req: Request) => json(async () => {
  throttle(req);
  const { qrPayload } = await body<{ qrPayload: string }>(req);
  const local = parseEmv(String(qrPayload ?? ""));
  if (typeof local === "string") throw new Refused(422, local);
  const live = await gaian<{ bankName?: string; beneficiaryName?: string }>("/api/v2/parseQr", { qrString: String(qrPayload).trim() });
  return live
    ? { ...local, bankName: live.bankName || local.bankName, accountName: live.beneficiaryName || local.accountName, mode: "LIVE" }
    : { ...local, mode: "SANDBOX" };
});
