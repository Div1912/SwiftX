// Quote for paying a local bank QR with USDC, locked for two minutes.
import { parseEmv } from "../../../../lib/emvco";
import { gaian } from "../../../../lib/gaian";
import { Refused, body, createQuote, fxRate, json, throttle } from "../../../../lib/orders";
import { scaleRate, toMinor } from "../../../../lib/payout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = (req: Request) => json(async () => {
  throttle(req);
  const b = await body<{ qrPayload: string; fiatAmount: string; currency: string; payerAddress: string; vaultId: string }>(req);
  const qr = parseEmv(String(b.qrPayload ?? ""));
  if (typeof qr === "string") throw new Refused(422, qr);
  if (b.currency !== qr.currency) throw new Refused(422, `This code is paid in ${qr.currency}.`);
  const fiatMinor = toMinor(qr.fixedAmount ?? String(b.fiatAmount ?? ""));
  if (fiatMinor === null) throw new Refused(422, "Enter the amount to pay.");
  // Gaian's Stellar chain id is 148; the rate is display only, the payment settles on our Testnet wallet either way.
  const live = b.payerAddress ? await gaian<{ exchangeRate?: string }>("/api/v2/quote", {
    qrString: String(b.qrPayload).trim(), amount: Number(fiatMinor) / 100, chainId: 148, settlementCurrency: "USDC", walletAddress: b.payerAddress,
  }) : null;
  const rate = live?.exchangeRate && Number(live.exchangeRate) > 0 ? scaleRate(Number(live.exchangeRate)) : await fxRate(qr.currency);
  const q = await createQuote({ rail: "GAIAN_QR", currency: qr.currency, fiatMinor, rate, mask: `${qr.accountName} · ${qr.accountMasked}`, payer: b.payerAddress, vault: b.vaultId });
  return { ...q, feeUsdc: "0", mode: "SANDBOX", rateSource: live ? "gaian" : "market" };
});
