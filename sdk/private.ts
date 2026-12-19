// The /api/relay payload for PrivateCreditVault.zk_spend: its shape, strict parsing and contract arguments.
// No snarkjs import, so servers can use it without the prover.
import { Address, Networks, StrKey, TransactionBuilder, hash, nativeToScVal, scValToNative, rpc, xdr } from "@stellar/stellar-sdk";

export const PUBLIC_FIELDS = ["active_cards_root", "state_root", "nullifier", "new_state_commit", "recipient_hash", "vault_context_hash"] as const;
export interface RelayPublicInputs {
  active_cards_root: string; state_root: string; nullifier: string; new_state_commit: string; // 32 bytes, hex
  amount: string; min_ledger_bound: number; recipient_hash: string; vault_context_hash: string;
}
export interface RelayPayload {
  vaultId: string; proof: { neg_a: string; b: string; c: string }; publicInputs: RelayPublicInputs;
  recipient: string; maxFinalDebt: string; txExpiry: number; memoHash: string;
  /** Base64 ciphertext; when present its SHA-256 must be memoHash. The vault never sees it. */
  encryptedMemo?: string;
}

const isHex = (v: unknown, bytes: number): v is string => typeof v === "string" && v.length === bytes * 2 && /^[0-9a-f]+$/.test(v);
const isU32 = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 0xffffffff;
const isAmount = (v: unknown): v is string => typeof v === "string" && /^(0|[1-9]\d{0,38})$/.test(v) && BigInt(v) < 1n << 127n;

/** Returns the payload, or the reason it is unacceptable. Field values are still judged by the contract in simulation. */
export function parseRelayPayload(raw: unknown): RelayPayload | string {
  const r = raw as Partial<RelayPayload> | null;
  if (!r || typeof r !== "object") return "body must be a JSON object";
  if (!r.vaultId || !StrKey.isValidContract(r.vaultId)) return "vaultId must be a contract address";
  if (!r.proof || !isHex(r.proof.neg_a, 96) || !isHex(r.proof.b, 192) || !isHex(r.proof.c, 96)) return "proof must be {neg_a: 96 bytes, b: 192 bytes, c: 96 bytes} in lowercase hex";
  const p = r.publicInputs;
  if (!p || typeof p !== "object") return "publicInputs is missing";
  for (const f of PUBLIC_FIELDS) if (!isHex(p[f], 32)) return `publicInputs.${f} must be 32 bytes in lowercase hex`;
  if (!isAmount(p.amount)) return "publicInputs.amount must be a decimal string of stroops";
  if (!isU32(p.min_ledger_bound)) return "publicInputs.min_ledger_bound must be a u32";
  if (!r.recipient || !(StrKey.isValidEd25519PublicKey(r.recipient) || StrKey.isValidContract(r.recipient))) return "recipient must be a G or C address";
  if (!isAmount(r.maxFinalDebt)) return "maxFinalDebt must be a decimal string of stroops";
  if (!isU32(r.txExpiry)) return "txExpiry must be a ledger number";
  if (!isHex(r.memoHash, 32)) return "memoHash must be 32 bytes in lowercase hex";
  if (r.encryptedMemo !== undefined) {
    if (typeof r.encryptedMemo !== "string" || r.encryptedMemo.length > 4096 || !/^[A-Za-z0-9+/]+={0,2}$/.test(r.encryptedMemo)) return "encryptedMemo must be base64, at most 4096 characters";
    if (Buffer.from(hash(Buffer.from(r.encryptedMemo, "base64"))).toString("hex") !== r.memoHash) return "memoHash is not the SHA-256 of encryptedMemo";
  }
  return r as RelayPayload;
}

const bytes = (h: string) => xdr.ScVal.scvBytes(Buffer.from(h, "hex"));
/** Soroban struct = ScMap with symbol keys in sorted order. */
export const scStruct = (fields: Record<string, xdr.ScVal>): xdr.ScVal =>
  xdr.ScVal.scvMap(Object.keys(fields).sort().map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k] })));
export const u256 = (v: bigint) => nativeToScVal(v, { type: "u256" });
export const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
export const u32 = (v: number) => nativeToScVal(v, { type: "u32" });

/** Arguments of zk_spend(proof, pub_inputs, recipient, max_final_debt, tx_expiry, memo_hash). */
export function zkSpendArgs(r: RelayPayload): xdr.ScVal[] {
  const p = r.publicInputs;
  const field = (h: string) => u256(BigInt("0x" + h));
  return [
    scStruct({ b: bytes(r.proof.b), c: bytes(r.proof.c), neg_a: bytes(r.proof.neg_a) }),
    scStruct({
      active_cards_root: field(p.active_cards_root), amount: i128(BigInt(p.amount)), min_ledger_bound: u32(p.min_ledger_bound),
      new_state_commit: field(p.new_state_commit), nullifier: field(p.nullifier), recipient_hash: field(p.recipient_hash),
      state_root: field(p.state_root), vault_context_hash: field(p.vault_context_hash),
    }),
    new Address(r.recipient).toScVal(), i128(BigInt(r.maxFinalDebt)), u32(r.txExpiry), bytes(r.memoHash),
  ];
}

// ---------- reading a spend back from the chain ----------
export interface ChainTx { successful: boolean; createdAt: number /* unix seconds */; ledger: number; envelope: string; via: "rpc" | "horizon" }
const HORIZON = "https://horizon-testnet.stellar.org";

/** A Testnet transaction from Soroban RPC, or from Horizon once it has left the RPC's ~7 day window. */
export async function fetchTx(server: rpc.Server, txHash: string): Promise<ChainTx | null> {
  if (!/^[0-9a-f]{64}$/.test(txHash)) return null;
  const r = await server.getTransaction(txHash);
  if (r.status !== "NOT_FOUND") return { successful: r.status === "SUCCESS", createdAt: Number(r.createdAt), ledger: r.ledger, envelope: r.envelopeXdr.toXDR("base64"), via: "rpc" };
  const h = await fetch(`${HORIZON}/transactions/${txHash}`);
  if (!h.ok) return null;
  const j = (await h.json()) as { successful: boolean; created_at: string; ledger: number; envelope_xdr: string };
  return { successful: j.successful, createdAt: Math.floor(Date.parse(j.created_at) / 1000), ledger: j.ledger, envelope: j.envelope_xdr, via: "horizon" };
}

export interface VaultCall { contract: string; fn: string; args: xdr.ScVal[]; source: string }
/** The single contract call of a transaction, or null if it is anything else. */
export function decodeCall(envelope: string): VaultCall | null {
  const parsed = TransactionBuilder.fromXDR(envelope, Networks.TESTNET);
  const tx = "innerTransaction" in parsed ? parsed.innerTransaction : parsed;
  const op = tx.operations[0] as { type: string; func?: { type: string; invokeContract?: { contractAddress: unknown; functionName: { toString(): string }; args: xdr.ScVal[] } } };
  const call = op?.func?.invokeContract;
  if (tx.operations.length !== 1 || op.type !== "invokeHostFunction" || !call) return null;
  return { contract: Address.fromScAddress(call.contractAddress as Parameters<typeof Address.fromScAddress>[0]).toString(), fn: call.functionName.toString(), args: call.args, source: tx.source };
}

export interface ZkSpendCall { vaultId: string; amount: bigint; recipient: string; memoHash: string; nullifier: string; source: string }
export function decodeZkSpend(envelope: string): ZkSpendCall | null {
  const c = decodeCall(envelope);
  if (!c || c.fn !== "zk_spend" || c.args.length !== 6) return null;
  const p = scValToNative(c.args[1]) as { amount: bigint; nullifier: bigint };
  return {
    vaultId: c.contract, amount: BigInt(p.amount), recipient: String(scValToNative(c.args[2])),
    memoHash: Buffer.from(scValToNative(c.args[5]) as Uint8Array).toString("hex"), nullifier: BigInt(p.nullifier).toString(16).padStart(64, "0"), source: c.source,
  };
}

/** Decoded data of every `name` event a contract emitted in an RPC getTransaction result. */
export function contractEvents(result: rpc.Api.GetSuccessfulTransactionResponse, contract: string, name: string): { topics: unknown[]; data: unknown }[] {
  const out: { topics: unknown[]; data: unknown }[] = [];
  for (const ev of result.events?.contractEventsXdr?.flat() ?? []) {
    const id = ev.contractId;
    if (!id || StrKey.encodeContract(id.toXdrObject() as Parameters<typeof StrKey.encodeContract>[0]) !== contract) continue;
    const body = ev.body.value;
    if (!body.topics.length || scValToNative(body.topics[0]) !== name) continue;
    out.push({ topics: body.topics.slice(1).map((t) => scValToNative(t)), data: scValToNative(body.data) });
  }
  return out;
}
