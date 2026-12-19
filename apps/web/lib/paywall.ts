// The x402 resource side: ask for payment, verify a zk_spend receipt on-chain, release the data once per payment.
import { X402_NETWORK, X402_SCHEME, decodeHeader, encodeHeader, verifyPayment, type PaymentRequired, type PaymentRequirements } from "../../../sdk/x402";
import type { ChainTx } from "../../../sdk/private";

export interface PaywallDeps {
  requirements: PaymentRequirements;
  description: string;
  fetchTx: (hash: string) => Promise<ChainTx | null>;
  claim: (hash: string, resource: string) => Promise<boolean>;
  data: () => Promise<unknown>;
  now?: () => number; // unix seconds
}
export { X402_NETWORK, X402_SCHEME };

export function createPaywall(d: PaywallDeps) {
  const now = d.now ?? (() => Math.floor(Date.now() / 1000));
  return async function handle(req: Request): Promise<Response> {
    const resource = { url: req.url, description: d.description, mimeType: "application/json" };
    const ask = (error: string) => {
      const body: PaymentRequired = { x402Version: 2, error, resource, accepts: [d.requirements] };
      return Response.json(body, { status: 402, headers: { "PAYMENT-REQUIRED": encodeHeader(body), "Cache-Control": "no-store" } });
    };
    const header = req.headers.get("PAYMENT-SIGNATURE");
    if (!header) return ask("PAYMENT-SIGNATURE header is required");
    if (header.length > 8_192) return ask("payment payload is too large");
    try {
      const v = await verifyPayment(decodeHeader(header), d.requirements, { fetchTx: d.fetchTx, now });
      if (!v.ok) return ask(v.reason);
      const data = await d.data(); // before claiming, so a failure here does not use up the payment
      if (!(await d.claim(v.transaction, resource.url))) return ask("this payment was already used");
      const receipt = { success: true, transaction: v.transaction, network: X402_NETWORK };
      return Response.json({ data, receipt }, { headers: { "PAYMENT-RESPONSE": encodeHeader(receipt), "Cache-Control": "no-store" } });
    } catch {
      return Response.json({ error: "could not check the payment, try again" }, { status: 502 });
    }
  };
}
