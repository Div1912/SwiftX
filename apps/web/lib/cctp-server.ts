// The server side of /api/cctp/*: Circle's Testnet attestation service, and the checks before the relayer pays to mint.
import deploy from "../../cli/testnet.json";
import { IRIS_SANDBOX, STELLAR_DOMAIN, contractBytes32, decodeMessage, hookRecipient, to0x, type CctpMessage } from "../../../sdk/cctp";

export const irisBase = () => (process.env.CCTP_IRIS_API_URL || IRIS_SANDBOX).replace(/\/$/, "");
export const DOMAINS = new Set([STELLAR_DOMAIN, ...deploy.cctp.evm.chains.map((c) => c.domain)]);
export const fail = (status: number, error: string) => Response.json({ error }, { status });

/** Only a burn headed to Stellar through Circle's forwarder, with a readable recipient, is ever minted by the relayer. */
export function inboundToStellar(message: string): { message: CctpMessage; recipient: string } | string {
  let m: CctpMessage;
  try { m = decodeMessage(message); } catch (e) { return (e as Error).message; }
  if (m.destinationDomain !== STELLAR_DOMAIN) return `This message is for domain ${m.destinationDomain}, not Stellar (${STELLAR_DOMAIN}).`;
  if (!DOMAINS.has(m.sourceDomain) || m.sourceDomain === STELLAR_DOMAIN) return "This message does not come from a supported chain.";
  const forwarder = to0x(contractBytes32(deploy.cctp.stellar.forwarder));
  if (to0x(m.destinationCaller) !== forwarder || to0x(m.mintRecipient) !== forwarder) return "This burn was not addressed to Circle's Stellar forwarder.";
  const recipient = hookRecipient(m.hookData);
  return recipient ? { message: m, recipient } : "The burn does not name a Stellar recipient.";
}
