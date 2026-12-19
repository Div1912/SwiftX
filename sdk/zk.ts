// SWITCH V4 private spend: card and state trees, witness input, BLS12-381 Groth16 proving and Soroban byte encoding.
// Not exported from sdk/index.ts (it needs snarkjs). Testnet only, unaudited, single-contributor setup.
/// <reference path="./snarkjs.d.ts" />
import { Address, hash } from "@stellar/stellar-sdk";
import * as snarkjs from "snarkjs";
import { FR, hashNode, hashTagged } from "./poseidon";
import { read } from "./positions";
import { u32 } from "./private";

export * from "./zk-errors";

export const ACTIVE_DEPTH = 8;
export const STATE_DEPTH = 16;
/** Base field modulus p of BLS12-381, needed to negate a G1 point. */
export const FP = 0x1a0111ea397fe69a4b1ba7b6434bacd764774b84f38512bf6730d2a0f6b0f6241eabfffeb153ffffb9feffffffffaaabn;
/** Domain tags; they must match private_spend.circom. */
export const TAG = { activeLeaf: 1n, stateLeaf: 2n, nullifierFirst: 3n, nullifierSpend: 4n } as const;
/** Order of the circuit's public signals, and therefore of the verifying key's IC[1..8]. */
export const PUBLIC_SIGNALS = ["active_cards_root", "state_root", "nullifier", "new_state_commit", "amount", "min_ledger_bound", "recipient_hash", "vault_context_hash"] as const;

// ---------- hashes ----------
export interface Card { secret: bigint; limit: bigint; expiryLedger: number; slot: number }
export const cardLeaf = (c: Card): bigint => hashTagged(TAG.activeLeaf, c.secret, c.limit, BigInt(c.expiryLedger), BigInt(c.slot));
export const stateCommit = (secret: bigint, spent: bigint, salt: bigint, slot: number): bigint => hashTagged(TAG.stateLeaf, secret, spent, salt, BigInt(slot));
export const firstNullifier = (secret: bigint, slot: number): bigint => hashTagged(TAG.nullifierFirst, secret, BigInt(slot), 0n, 0n);
export const spendNullifier = (secret: bigint, spent: bigint, salt: bigint): bigint => hashTagged(TAG.nullifierSpend, secret, spent, salt, 1n);

// ---------- incremental Merkle tree (empty leaf = 0) ----------
export class MerkleTree {
  private levels: Map<number, bigint>[];
  private zeros: bigint[] = [0n];
  constructor(readonly depth: number) {
    for (let i = 0; i < depth; i++) this.zeros.push(hashNode(this.zeros[i], this.zeros[i]));
    this.levels = Array.from({ length: depth + 1 }, () => new Map<number, bigint>());
  }
  private node(level: number, index: number): bigint { return this.levels[level].get(index) ?? this.zeros[level]; }
  get(index: number): bigint { return this.node(0, index); }
  /** Set a leaf. Revoking a card sets its slot to 0. */
  set(index: number, leaf: bigint): void {
    if (!Number.isInteger(index) || index < 0 || index >= 2 ** this.depth) throw new Error("leaf index out of range");
    let value = leaf, i = index;
    this.levels[0].set(i, value);
    for (let level = 0; level < this.depth; level++) {
      const left = i % 2 === 0 ? value : this.node(level, i - 1);
      const right = i % 2 === 0 ? this.node(level, i + 1) : value;
      value = hashNode(left, right);
      i = Math.floor(i / 2);
      this.levels[level + 1].set(i, value);
    }
  }
  root(): bigint { return this.node(this.depth, 0); }
  /** Sibling of the leaf at every level, bottom first. */
  path(index: number): bigint[] {
    return Array.from({ length: this.depth }, (_, level) => this.node(level, Math.floor(index / 2 ** level) ^ 1));
  }
}

/** Rebuild the spend state tree from the vault's stored commitments, so no event history is needed. */
export async function loadStateTree(vault: string): Promise<MerkleTree> {
  const tree = new MerkleTree(STATE_DEPTH);
  const { value: count } = await read<number>(vault, "leaf_count");
  for (let i = 0; i < count; i++) tree.set(i, BigInt((await read<bigint>(vault, "get_leaf", u32(i))).value));
  return tree;
}

// ---------- call binding ----------
const bytesToBig = (b: Uint8Array) => BigInt("0x" + Buffer.from(b).toString("hex"));
export function toBytes(value: bigint, size: number): Uint8Array {
  if (value < 0n || value >= 1n << BigInt(size * 8)) throw new Error("value does not fit");
  return Buffer.from(value.toString(16).padStart(size * 2, "0"), "hex");
}
const scval = (address: string) => new Address(address).toScVal().toXDR();
/** SHA-256 with the top byte cleared: 248 bits, always below the field order, and cheap to recompute on-chain. */
const fieldHash = (...parts: Uint8Array[]): bigint => bytesToBig(hash(Buffer.concat(parts)).subarray(1));
/** Binds the recipient: sha256 of the address as ScVal XDR (soroban `Address::to_xdr`). */
export const recipientHash = (recipient: string): bigint => fieldHash(scval(recipient));
/** Binds network, vault, memo and the signed debt cap: network_id(32) | vault XDR | memo_hash(32) | max_final_debt(16, big-endian). */
export function contextHash(networkPassphrase: string, vault: string, memoHash: Uint8Array, maxFinalDebt: bigint): bigint {
  if (memoHash.length !== 32) throw new Error("memo hash must be 32 bytes");
  return fieldHash(hash(Buffer.from(networkPassphrase)), scval(vault), memoHash, toBytes(maxFinalDebt, 16));
}

// ---------- witness ----------
/** The spend state a card holder keeps after its last spend (absent before the first one). */
export interface SpendState { spent: bigint; salt: bigint; index: number }
export interface SpendRequest {
  card: Card; activeTree: MerkleTree; stateTree: MerkleTree; state?: SpendState;
  amount: bigint; recipient: string; vault: string; networkPassphrase: string; memoHash: Uint8Array; maxFinalDebt: bigint;
  /** The proof is usable up to this ledger; keep it close to now. Must not exceed the card's expiry. */
  minLedgerBound: number;
  newSalt: bigint;
}
export type WitnessInput = Record<string, string | string[]>;

export function buildSpend(r: SpendRequest): { input: WitnessInput; publicSignals: bigint[]; next: Omit<SpendState, "index"> & { commit: bigint } } {
  const { card, state } = r;
  const spent = state?.spent ?? 0n;
  const nullifier = state ? spendNullifier(card.secret, state.spent, state.salt) : firstNullifier(card.secret, card.slot);
  const commit = stateCommit(card.secret, spent + r.amount, r.newSalt, card.slot);
  const pub = {
    active_cards_root: r.activeTree.root(), state_root: r.stateTree.root(), nullifier, new_state_commit: commit,
    amount: r.amount, min_ledger_bound: BigInt(r.minLedgerBound),
    recipient_hash: recipientHash(r.recipient), vault_context_hash: contextHash(r.networkPassphrase, r.vault, r.memoHash, r.maxFinalDebt),
  };
  const priv = {
    card_secret: card.secret, card_limit: card.limit, expiry_ledger: BigInt(card.expiryLedger), slot_index: BigInt(card.slot),
    is_first_spend: state ? 0n : 1n, old_spent: spent, old_salt: state?.salt ?? 0n, new_salt: r.newSalt, state_index: BigInt(state?.index ?? 0),
  };
  const input: WitnessInput = Object.fromEntries(Object.entries({ ...pub, ...priv }).map(([k, v]) => [k, v.toString()]));
  input.active_path = r.activeTree.path(card.slot).map(String);
  input.state_path = r.stateTree.path(state?.index ?? 0).map(String);
  return { input, publicSignals: PUBLIC_SIGNALS.map((k) => pub[k]), next: { spent: spent + r.amount, salt: r.newSalt, commit } };
}

/** A uniformly random field element, for card secrets and salts. */
export function randomField(): bigint {
  for (;;) {
    const b = globalThis.crypto.getRandomValues(new Uint8Array(32));
    b[0] &= 0x7f;
    const v = bytesToBig(b);
    if (v < FR) return v;
  }
}

// ---------- proving ----------
export interface Artifacts { wasm: string | Uint8Array; zkey: string | Uint8Array }
export interface Proof { pi_a: string[]; pi_b: string[][]; pi_c: string[] }
export interface VerifyingKeyJson { curve: string; nPublic: number; vk_alpha_1: string[]; vk_beta_2: string[][]; vk_gamma_2: string[][]; vk_delta_2: string[][]; IC: string[][] }

export async function prove(input: WitnessInput, a: Artifacts): Promise<{ proof: Proof; publicSignals: bigint[] }> {
  const r = await snarkjs.groth16.fullProve(input, a.wasm, a.zkey);
  return { proof: r.proof as Proof, publicSignals: r.publicSignals.map(BigInt) };
}
export const verify = (vk: VerifyingKeyJson, publicSignals: bigint[], proof: Proof): Promise<boolean> =>
  snarkjs.groth16.verify(vk, publicSignals.map(String), proof);

// ---------- Soroban encoding (soroban-sdk 25.3.2 bls12_381) ----------
const fp = (s: string) => { const v = BigInt(s); if (v < 0n || v >= FP) throw new Error("coordinate out of range"); return toBytes(v, 48); };
/** G1Affine, 96 bytes: be(x) | be(y). `negate` returns (x, p - y), used for the proof's A. */
export function g1Bytes(p: string[], negate = false): Uint8Array {
  if (p[2] !== "1") throw new Error("expected an affine, finite G1 point");
  const y = BigInt(p[1]);
  return Buffer.concat([fp(p[0]), fp((negate && y !== 0n ? FP - y : y).toString())]);
}
/** G2Affine, 192 bytes: be(x.c1) | be(x.c0) | be(y.c1) | be(y.c0). snarkjs stores [c0, c1], so each pair is swapped. */
export function g2Bytes(p: string[][]): Uint8Array {
  if (p[2][0] !== "1" || p[2][1] !== "0") throw new Error("expected an affine, finite G2 point");
  return Buffer.concat([fp(p[0][1]), fp(p[0][0]), fp(p[1][1]), fp(p[1][0])]);
}
/** A public input as 32 big-endian bytes. Values >= r are refused: the host reduces them, so x and x + r would verify alike. */
export function frBytes(v: bigint): Uint8Array {
  if (v < 0n || v >= FR) throw new Error("public input is not a canonical field element");
  return toBytes(v, 32);
}

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
/** Groth16 check on-chain: e(neg_a, b) * e(alpha, beta) * e(vk_x, gamma) * e(c, delta) == 1. */
export const sorobanProof = (p: Proof) => ({ neg_a: hex(g1Bytes(p.pi_a, true)), b: hex(g2Bytes(p.pi_b)), c: hex(g1Bytes(p.pi_c)) });
export function sorobanVk(vk: VerifyingKeyJson) {
  if (vk.curve !== "bls12381" || vk.nPublic !== PUBLIC_SIGNALS.length || vk.IC.length !== PUBLIC_SIGNALS.length + 1) throw new Error("not the private_spend verifying key");
  return { alpha: hex(g1Bytes(vk.vk_alpha_1)), beta: hex(g2Bytes(vk.vk_beta_2)), gamma: hex(g2Bytes(vk.vk_gamma_2)), delta: hex(g2Bytes(vk.vk_delta_2)), ic: vk.IC.map((p) => hex(g1Bytes(p))) };
}
