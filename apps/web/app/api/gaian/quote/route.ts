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
  // Display rate only; the payment settles on our Testnet wallet either way.
  const live = await gaian<{ rates?: { fiatCurrency: string; exchangeRate: string }[] }>("/api/v2/exchange-rate", null, `country=${encodeURIComponent(qr.country)}&settlementCurrency=USDC`);
  const corridor = Number(live?.rates?.find((r) => r.fiatCurrency === qr.currency)?.exchangeRate);
  const rate = corridor > 0 ? scaleRate(corridor) : await fxRate(qr.currency);
  const q = await createQuote({ rail: "GAIAN_QR", currency: qr.currency, fiatMinor, rate, mask: `${qr.accountName} · ${qr.accountMasked}`, payer: b.payerAddress, vault: b.vaultId });
  return { ...q, feeUsdc: "0", mode: "SANDBOX", rateSource: corridor > 0 ? "gaian" : "market" };
});
