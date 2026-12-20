// INR cash-out quote: validate the destination, lock an FX rate and a USDC amount for two minutes. The raw UPI ID or
// account number is checked here and dropped: only its mask is stored.
import { Refused, body, createQuote, fxRate, json, throttle } from "../../../../lib/orders";
import { INR_MAX, INR_MIN, beneficiaryMask, beneficiaryProblem, toMinor, type Beneficiary } from "../../../../lib/payout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = (req: Request) => json(async () => {
  throttle(req);
  const b = await body<{ beneficiary: Beneficiary; inrAmount: string; payerAddress: string; vaultId: string }>(req);
  const who = b.beneficiary;
  const shaped = who && (who.method === "UPI" ? typeof who.upiId === "string" : who.method === "BANK" && [who.account, who.ifsc, who.holderName].every((v) => typeof v === "string"));
  if (!who || !shaped) throw new Refused(400, "beneficiary must be a UPI ID or a bank account with IFSC and holder name");
  const problem = beneficiaryProblem(who);
  if (problem) throw new Refused(422, problem);
  const fiatMinor = toMinor(String(b.inrAmount ?? ""));
  if (fiatMinor === null || fiatMinor < INR_MIN || fiatMinor > INR_MAX) throw new Refused(422, "Amount must be between ₹100 and ₹2,00,000.");
  return createQuote({ rail: who.method === "UPI" ? "INR_UPI" : "INR_BANK", currency: "INR", fiatMinor, rate: await fxRate("INR"), mask: beneficiaryMask(who), payer: b.payerAddress, vault: b.vaultId });
});
