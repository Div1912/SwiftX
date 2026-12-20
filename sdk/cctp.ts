// SWITCH V6: Circle CCTP V2 between Stellar Testnet (domain 27) and EVM testnets. USDC is burned on one chain and
// minted on the other after Circle attests the burn. Byte layouts follow developers.circle.com/cctp/references/stellar.
// Integer units only: Stellar USDC has 7 decimals, CCTP messages and EVM USDC have 6.
import { Asset, Networks, StrKey, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { addr } from "./positions";
import { i128 } from "./private";

export const IRIS_SANDBOX = "https://iris-api-sandbox.circle.com";
export const STELLAR_DOMAIN = 27;
export const FINALITY = { fast: 1000, standard: 2000 } as const;
export type Speed = keyof typeof FINALITY;

/** The SAC id of Circle's Testnet USDC (classic asset). */
export const circleUsdcContract = (issuer: string) => new Asset("USDC", issuer).contractId(Networks.TESTNET);

// ---------- bytes ----------
export const to0x = (b: Uint8Array) => `0x${Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")}` as `0x${string}`;
export const from0x = (h: string) => {
  const s = h.startsWith("0x") ? h.slice(2) : h;
  if (s.length % 2 || /[^0-9a-fA-F]/.test(s)) throw new Error("not hex");
  return Uint8Array.from({ length: s.length / 2 }, (_, i) => parseInt(s.slice(i * 2, i * 2 + 2), 16));
};
/** A Stellar contract as a CCTP bytes32. */
export const contractBytes32 = (c: string) => new Uint8Array(StrKey.decodeContract(c));
/** An EVM address left-padded to bytes32. */
export function evmBytes32(a: string): Uint8Array {
  if (!/^0x[0-9a-fA-F]{40}$/.test(a)) throw new Error("Enter an EVM address: 0x followed by 40 characters.");
  const out = new Uint8Array(32);
  out.set(from0x(a), 12);
  return out;
}
/** CctpForwarder hook data: 24 zero bytes, version 0, length, then the recipient strkey as text. */
export function forwarderHookData(recipient: string): Uint8Array {
  if (!StrKey.isValidEd25519PublicKey(recipient) && !StrKey.isValidContract(recipient)) throw new Error("The recipient must be a G or C Stellar address.");
  const text = new TextEncoder().encode(recipient);
  const out = new Uint8Array(32 + text.length);
  new DataView(out.buffer).setUint32(28, text.length);
  out.set(text, 32);
  return out;
}
/** Hook data that asks Circle's Forwarding Service to submit the mint on an EVM destination: "cctp-forward", version 0, length 0. */
export const circleForwardHook = () => { const out = new Uint8Array(32); out.set(new TextEncoder().encode("cctp-forward")); return out; };

// ---------- amounts and fees ----------
/** Stellar units that CCTP can carry: the seventh decimal stays in the wallet. */
export const burnable = (stellarUnits: bigint) => stellarUnits - (stellarUnits % 10n);
export const toEvmUnits = (stellarUnits: bigint) => stellarUnits / 10n;
/** Highest fee to sign, from Iris's minimum in basis points (may be fractional, e.g. 1.3) plus 20% headroom, rounded up. */
export function maxFeeFor(amount: bigint, minimumFeeBps: number): bigint {
  const milliBps = BigInt(Math.ceil(minimumFeeBps * 1000));
  return milliBps === 0n ? 0n : (amount * milliBps * 12n + 99_999_999n) / 100_000_000n;
}

// ---------- the message ----------
export interface CctpMessage {
  sourceDomain: number; destinationDomain: number; nonce: Uint8Array;
  destinationCaller: Uint8Array; mintRecipient: Uint8Array; amount: bigint; hookData: Uint8Array;
}
export function decodeMessage(hex: string): CctpMessage {
  const b = from0x(hex);
  if (b.length < 376) throw new Error("This is not a CCTP V2 burn message.");
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const big = (from: number) => BigInt(to0x(b.slice(from, from + 32)));
  return {
    sourceDomain: view.getUint32(4), destinationDomain: view.getUint32(8), nonce: b.slice(12, 44),
    destinationCaller: b.slice(108, 140), mintRecipient: b.slice(184, 216), amount: big(216), hookData: b.slice(376),
  };
}
/** The Stellar address a forwarder message pays, or null when its hook data is not the forwarder layout. */
export function hookRecipient(hook: Uint8Array): string | null {
  if (hook.length < 32 || hook.slice(0, 28).some((x) => x !== 0)) return null;
  const len = new DataView(hook.buffer, hook.byteOffset).getUint32(28);
  const text = new TextDecoder().decode(hook.slice(32, 32 + len));
  return StrKey.isValidEd25519PublicKey(text) || StrKey.isValidContract(text) ? text : null;
}

// ---------- Stellar contract calls ----------
export interface CctpCall { contract: string; fn: string; args: xdr.ScVal[] }
const u32 = (n: number) => nativeToScVal(n, { type: "u32" });
const bytes = (b: Uint8Array) => xdr.ScVal.scvBytes(b as never);
/** Circle's contract takes the USDC with transfer_from, so the exact amount is approved first, for about ten minutes. */
export const stellarApproveCall = (usdc: string, owner: string, spender: string, amount: bigint, currentLedger: number): CctpCall =>
  ({ contract: usdc, fn: "approve", args: [addr(owner), addr(spender), i128(amount), u32(currentLedger + 120)] });
export function stellarBurnCall(tokenMessenger: string, i: {
  caller: string; amount: bigint; destinationDomain: number; mintRecipient: Uint8Array; burnToken: string;
  destinationCaller: Uint8Array; maxFee: bigint; speed: Speed; hookData?: Uint8Array;
}): CctpCall {
  const args = [addr(i.caller), i128(i.amount), u32(i.destinationDomain), bytes(i.mintRecipient), addr(i.burnToken), bytes(i.destinationCaller), i128(i.maxFee), u32(FINALITY[i.speed])];
  return i.hookData
    ? { contract: tokenMessenger, fn: "deposit_for_burn_with_hook", args: [...args, bytes(i.hookData)] }
    : { contract: tokenMessenger, fn: "deposit_for_burn", args };
}
export const forwarderMintCall = (forwarder: string, message: string, attestation: string): CctpCall =>
  ({ contract: forwarder, fn: "mint_and_forward", args: [bytes(from0x(message)), bytes(from0x(attestation))] });

// ---------- Circle Iris ----------
export interface IrisFee { finalityThreshold: number; minimumFee: number; forwardFee?: { low: number; med: number; high: number } }
export async function irisFees(base: string, from: number, to: number, forward: boolean, f: typeof fetch = fetch): Promise<IrisFee[]> {
  const r = await f(`${base}/v2/burn/USDC/fees/${from}/${to}${forward ? "?forward=true" : ""}`);
  if (!r.ok) throw new Error("Circle did not return a fee for this route.");
  return (await r.json()) as IrisFee[];
}
export interface Attestation { status: "pending_confirmations" | "complete"; message?: string; attestation?: string; forwardTx?: string; forwardState?: string }
export async function irisAttestation(base: string, sourceDomain: number, burnTx: string, f: typeof fetch = fetch): Promise<Attestation> {
  const r = await f(`${base}/v2/messages/${sourceDomain}?transactionHash=${burnTx}`);
  if (r.status === 404) return { status: "pending_confirmations" }; // not seen yet
  if (!r.ok) throw new Error("Circle's attestation service did not answer.");
  const m = ((await r.json()) as { messages?: { status?: string; message?: string; attestation?: string; forwardTxHash?: string; forwardState?: string }[] }).messages?.[0];
  const done = m?.status === "complete" && !!m.message?.startsWith("0x") && !!m.attestation?.startsWith("0x");
  return { status: done ? "complete" : "pending_confirmations", ...(done ? { message: m!.message, attestation: m!.attestation } : {}), forwardTx: m?.forwardTxHash, forwardState: m?.forwardState };
}

export interface BridgeRecord { tx: string; direction: "in" | "out"; domain: number; amount: string; at: number }
type HorizonOp = { transaction_hash: string; created_at: string; parameters?: { value: string }[]; asset_balance_changes?: { type: string; from?: string; to?: string; amount: string }[] };
/** This wallet's finished bridge transactions, read from Stellar itself: its burns (out) and the mints that paid it (in). */
export async function bridgeHistory(horizon: string, wallet: string, c: { tokenMessenger: string; forwarder: string }): Promise<BridgeRecord[]> {
  const r = await fetch(`${horizon}/accounts/${wallet}/payments?order=desc&limit=100`);
  if (r.status === 404) return [];
  if (!r.ok) throw new Error(`Horizon did not answer (${r.status}).`);
  const ops = ((await r.json()) as { _embedded: { records: HorizonOp[] } })._embedded.records;
  return ops.flatMap((o): BridgeRecord[] => {
    const changes = o.asset_balance_changes ?? [];
    const out = changes.find((x) => x.type === "transfer" && x.from === wallet && x.to === c.tokenMessenger);
    const got = changes.find((x) => x.type === "transfer" && x.from === c.forwarder && x.to === wallet);
    const move = out ?? got, arg = o.parameters?.[out ? 4 : 2]?.value;
    if (!move || !arg) return [];
    const v = scValToNative(xdr.ScVal.fromXDR(arg, "base64"));
    const domain = out ? Number(v) : decodeMessage(to0x(v as Uint8Array)).sourceDomain;
    return [{ tx: o.transaction_hash, direction: out ? "out" : "in", domain, amount: move.amount, at: Date.parse(o.created_at) }];
  });
}
