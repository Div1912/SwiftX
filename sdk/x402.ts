// x402 (v2 message shapes) for a Soroban zk_spend receipt. Unlike the standard "exact" scheme, the client pays first
// (through the gasless relayer) and then proves it: the transaction hash, the memo envelope whose SHA-256 is locked in
// that transaction, and the claim secret the envelope commits to. A hash copied from an explorer is not enough.
import { fromB64, fromHex, parseEnvelope, sha256Hex, toB64 } from "./memo";
import { decodeZkSpend, type ChainTx } from "./private";

export const X402_NETWORK = "stellar:testnet";
export const X402_SCHEME = "zk-spend";

export interface PaymentRequirements {
  scheme: string; network: string; amount: string; asset: string; payTo: string; maxTimeoutSeconds: number;
  extra: { vaultId: string; relay: string; decimals: number; assetCode: string };
}
export interface Resource { url: string; description: string; mimeType: string }
export interface PaymentRequired { x402Version: 2; error?: string; resource: Resource; accepts: PaymentRequirements[] }
export interface PaymentPayload { x402Version: 2; resource?: Resource; accepted?: PaymentRequirements; payload: { transaction: string; memo: string; claimSecret: string } }

export const encodeHeader = (o: unknown) => toB64(new TextEncoder().encode(JSON.stringify(o)));
export function decodeHeader<T>(header: string): T | null {
  try { return JSON.parse(new TextDecoder().decode(fromB64(header))) as T; } catch { return null; }
}
export const claimOf = (claimSecret: string) => sha256Hex(fromHex(claimSecret));

export type Verification = { ok: true; transaction: string; amount: bigint; payer: string } | { ok: false; reason: string };

/** Check a payment against what this server asked for. Replay protection (one use per hash) is the caller's job. */
export async function verifyPayment(raw: unknown, want: PaymentRequirements, deps: { fetchTx: (hash: string) => Promise<ChainTx | null>; now: () => number }): Promise<Verification> {
  const no = (reason: string): Verification => ({ ok: false, reason });
  const p = raw as PaymentPayload | null;
  const { transaction, memo, claimSecret } = p?.payload ?? {};
  if (p?.x402Version !== 2 || typeof transaction !== "string" || typeof memo !== "string" || typeof claimSecret !== "string") return no("malformed payment payload");
  if (!/^[0-9a-f]{64}$/.test(transaction) || !/^[0-9a-f]{64}$/.test(claimSecret) || memo.length > 4096) return no("malformed payment payload");
  const tx = await deps.fetchTx(transaction);
  if (!tx) return no("transaction not found on Testnet");
  if (!tx.successful) return no("transaction did not succeed");
  if (deps.now() - tx.createdAt > want.maxTimeoutSeconds) return no("payment is too old");
  const spend = decodeZkSpend(tx.envelope);
  if (!spend || spend.vaultId !== want.extra.vaultId) return no("not a zk_spend on the expected vault");
  if (spend.recipient !== want.payTo) return no("payment went to a different recipient");
  if (spend.amount < BigInt(want.amount)) return no("payment amount is too low");
  let envelope: Uint8Array, claim: string | undefined;
  try { envelope = fromB64(memo); claim = parseEnvelope(envelope).claim; } catch { return no("memo is not a memo envelope"); }
  if ((await sha256Hex(envelope)) !== spend.memoHash) return no("memo does not match the on-chain memo_hash");
  if (!claim || claim !== (await claimOf(claimSecret))) return no("claim secret does not match this payment");
  return { ok: true, transaction, amount: spend.amount, payer: spend.source };
}
