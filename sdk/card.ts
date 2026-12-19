// Card holder side of a V4 private card: the card file, its spend state, and building one spend. Uses the prover, so it
// is not exported from sdk/index.ts. The file holds the card secret: whoever reads it can spend up to the card limit.
import { ACTIVE_DEPTH, MerkleTree, buildSpend, cardLeaf, frBytes, prove, randomField, sorobanProof, type Artifacts, type Card } from "./zk";
import { claimOf, type PaymentPayload } from "./x402";
import { encryptMemo, randomBytes, toB64, toHex, type MemoFields } from "./memo";
import type { RelayPayload } from "./private";

export interface SpendNote { spent: string; salt: string; commit: string }
export interface CardFile {
  vaultId: string; nickname: string; secret: string; limit: string; expiryLedger: number; slot: number;
  /** Every active card's leaf hash by slot (public hashes, not secrets), needed to prove this card is in the set. */
  activeLeaves: Record<string, string>;
  viewPublicKey: string; // the sponsor's, for encrypting memos
  state?: { spent: string; salt: string; index: number };
  /** Spends sent but not yet seen on chain. */
  pending?: SpendNote[];
  recent?: number[]; // unix seconds of past spends, for the critic's burst check
  /** x402 payments made but not yet redeemed, by URL, so a failed retrieval never pays twice. */
  unclaimed?: Record<string, PaymentPayload>;
}

export const cardOf = (c: CardFile): Card => ({ secret: BigInt(c.secret), limit: BigInt(c.limit), expiryLedger: c.expiryLedger, slot: c.slot });
export function activeTreeOf(c: CardFile): MerkleTree {
  const tree = new MerkleTree(ACTIVE_DEPTH);
  for (const [slot, leaf] of Object.entries(c.activeLeaves)) tree.set(Number(slot), BigInt(leaf));
  return tree;
}
/** "active" only if this card's own leaf is in its list and that list is the set the vault has now. */
export function cardStatus(c: CardFile, onChainActiveRoot: bigint, ledger: number): "active" | "stale-or-revoked" | "expired" {
  if (ledger > c.expiryLedger) return "expired";
  const tree = activeTreeOf(c);
  return tree.root() === onChainActiveRoot && tree.get(c.slot) === cardLeaf(cardOf(c)) ? "active" : "stale-or-revoked";
}
export const spentOf = (c: CardFile) => BigInt(c.state?.spent ?? "0");
export const remainingOf = (c: CardFile) => BigInt(c.limit) - spentOf(c);

/** Move the state forward to the last pending spend that is in the vault's tree. */
export function reconcileCard(c: CardFile, stateTree: MerkleTree, leafCount: number): CardFile {
  let next = c;
  for (const p of c.pending ?? []) {
    for (let i = leafCount - 1; i >= 0; i--) {
      if (stateTree.get(i) !== BigInt(p.commit)) continue;
      if (BigInt(p.spent) > spentOf(next)) next = { ...next, state: { spent: p.spent, salt: p.salt, index: i } };
      break;
    }
  }
  return next === c ? c : { ...next, pending: (next.pending ?? []).filter((p) => BigInt(p.spent) > spentOf(next)) };
}

export interface SpendInput {
  card: CardFile; stateTree: MerkleTree; amount: bigint; recipient: string; maxFinalDebt: bigint; minLedgerBound: number;
  memo: Omit<MemoFields, "cardNickname" | "timestamp">; networkPassphrase: string; artifacts: Artifacts;
}
export interface BuiltSpend { payload: RelayPayload; note: SpendNote; claimSecret: string; contentKey: string; proveMs: number }

/** Encrypt the memo, prove, and return the /api/relay payload. Record `note` as pending before sending it. */
export async function buildCardSpend(i: SpendInput): Promise<BuiltSpend> {
  const c = i.card, claimSecret = toHex(randomBytes(32));
  const sealed = await encryptMemo(c.viewPublicKey, c.vaultId, { ...i.memo, notes: i.memo.notes.slice(0, 500), cardNickname: c.nickname, timestamp: new Date().toISOString() }, await claimOf(claimSecret));
  const memoHash = Uint8Array.from(sealed.memoHash.match(/../g)!, (x) => parseInt(x, 16));
  const state = c.state && { spent: BigInt(c.state.spent), salt: BigInt(c.state.salt), index: c.state.index };
  const s = buildSpend({
    card: cardOf(c), activeTree: activeTreeOf(c), stateTree: i.stateTree, state, amount: i.amount, recipient: i.recipient, vault: c.vaultId,
    networkPassphrase: i.networkPassphrase, memoHash, maxFinalDebt: i.maxFinalDebt, minLedgerBound: i.minLedgerBound, newSalt: randomField(),
  });
  const started = Date.now();
  const { proof, publicSignals: p } = await prove(s.input, i.artifacts);
  const hex = (v: bigint) => toHex(frBytes(v));
  return {
    claimSecret, contentKey: sealed.contentKey, proveMs: Date.now() - started,
    note: { spent: s.next.spent.toString(), salt: s.next.salt.toString(), commit: s.next.commit.toString() },
    payload: {
      vaultId: c.vaultId, proof: sorobanProof(proof), recipient: i.recipient, maxFinalDebt: i.maxFinalDebt.toString(), txExpiry: i.minLedgerBound,
      memoHash: sealed.memoHash, encryptedMemo: toB64(sealed.envelope),
      publicInputs: { active_cards_root: hex(p[0]), state_root: hex(p[1]), nullifier: hex(p[2]), new_state_commit: hex(p[3]), amount: p[4].toString(), min_ledger_bound: Number(p[5]), recipient_hash: hex(p[6]), vault_context_hash: hex(p[7]) },
    },
  };
}
