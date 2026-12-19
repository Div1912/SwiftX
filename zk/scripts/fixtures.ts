// Real Gate 1 proofs for the contract's Rust tests: npm run zk:fixtures (needed again only if the keys change).
// A proof binds the network, the vault address and the recipient, so the tests deploy at these fixed addresses.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { Networks, StrKey } from "@stellar/stellar-sdk";
import { ACTIVE_DEPTH, MerkleTree, STATE_DEPTH, buildSpend, cardLeaf, frBytes, prove, sorobanProof, type Card, type SpendState } from "../../sdk/zk";

const USDC = 10_000_000n;
const contract = (label: string) => StrKey.encodeContract(createHash("sha256").update(label).digest());
const vault = contract("switch-v4-test-vault"), merchant = contract("switch-v4-test-merchant");
const memoHash = new Uint8Array(32).fill(7);
const cardA: Card = { secret: 111n, limit: 500n * USDC, expiryLedger: 10_000, slot: 3 };
const cardB: Card = { secret: 222n, limit: 100n * USDC, expiryLedger: 10_000, slot: 7 };
const activeTree = new MerkleTree(ACTIVE_DEPTH);
activeTree.set(cardA.slot, cardLeaf(cardA));
activeTree.set(cardB.slot, cardLeaf(cardB));
const withoutA = new MerkleTree(ACTIVE_DEPTH);
withoutA.set(cardB.slot, cardLeaf(cardB));

const hex = (v: bigint) => Buffer.from(frBytes(v)).toString("hex");
async function fixture(o: { card: Card; tree: MerkleTree; active?: MerkleTree; state?: SpendState; amount: bigint; maxFinalDebt?: bigint; newSalt: bigint }) {
  const maxFinalDebt = o.maxFinalDebt ?? 1_000n * USDC;
  const s = buildSpend({
    card: o.card, activeTree: o.active ?? activeTree, stateTree: o.tree, state: o.state, amount: o.amount, recipient: merchant, vault,
    networkPassphrase: Networks.TESTNET, memoHash, maxFinalDebt, minLedgerBound: 150, newSalt: o.newSalt,
  });
  const { proof, publicSignals: p } = await prove(s.input, { wasm: "zk/build/private_spend.wasm", zkey: "zk/build/private_spend.zkey" });
  return {
    next: s.next,
    out: {
      proof: sorobanProof(proof), maxFinalDebt: maxFinalDebt.toString(),
      public: { active_cards_root: hex(p[0]), state_root: hex(p[1]), nullifier: hex(p[2]), new_state_commit: hex(p[3]), amount: p[4].toString(), min_ledger_bound: Number(p[5]), recipient_hash: hex(p[6]), vault_context_hash: hex(p[7]) },
    },
  };
}

const empty = new MerkleTree(STATE_DEPTH);
// Card A spends five times in a row; each proof uses the tree as the contract has it after the previous one.
const tree = new MerkleTree(STATE_DEPTH);
const chain: unknown[] = [];
let state: SpendState | undefined;
for (const [i, amount] of [20n, 30n, 5n, 5n, 5n].entries()) {
  const f = await fixture({ card: cardA, tree, state, amount: amount * USDC, newSalt: 1_000n + BigInt(i) });
  tree.set(i, f.next.commit);
  state = { spent: f.next.spent, salt: f.next.salt, index: i };
  chain.push({ ...f.out, rootAfter: hex(tree.root()) });
}
writeFileSync("contracts/private-credit-vault/tests/fixtures.json", JSON.stringify({
  networkPassphrase: Networks.TESTNET, vault, merchant, memoHash: Buffer.from(memoHash).toString("hex"),
  activeRoot: hex(activeTree.root()), activeRootWithoutA: hex(withoutA.root()), emptyStateRoot: hex(empty.root()),
  chain,
  sameStateAgain: (await fixture({ card: cardA, tree: empty, amount: 25n * USDC, newSalt: 9_000n })).out, // a second, different proof for A's first state
  overStressLimit: (await fixture({ card: cardA, tree: empty, amount: 401n * USDC, newSalt: 9_001n })).out,
  tightDebtCap: (await fixture({ card: cardA, tree: empty, amount: 20n * USDC, maxFinalDebt: 10n * USDC, newSalt: 9_002n })).out,
  cardBAfterRevokingA: (await fixture({ card: cardB, tree: empty, active: withoutA, amount: 10n * USDC, newSalt: 9_003n })).out,
}, null, 1) + "\n");
console.log("wrote contracts/private-credit-vault/tests/fixtures.json");
await (globalThis as { curve_bls12381?: { terminate(): Promise<void> } }).curve_bls12381?.terminate();
