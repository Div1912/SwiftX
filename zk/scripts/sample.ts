// Writes zk/build/sample_spend.json: one real proof plus the values zk/soroban-check recomputes on a Soroban host.
// Addresses come from apps/cli/testnet.json; the V3 demo vault only stands in for a vault address here.
import { readFileSync, writeFileSync } from "node:fs";
import { Networks } from "@stellar/stellar-sdk";
import { hashNode } from "../../sdk/poseidon";
import { ACTIVE_DEPTH, MerkleTree, STATE_DEPTH, buildSpend, cardLeaf, frBytes, prove, sorobanProof, verify } from "../../sdk/zk";

const testnet = JSON.parse(readFileSync("apps/cli/testnet.json", "utf8"));
const { vault, demoMerchant } = testnet.delegate.vaults.B;
const card = { secret: 111n, limit: 500_000_000n, expiryLedger: 9_000_000, slot: 3 };
const activeTree = new MerkleTree(ACTIVE_DEPTH), stateTree = new MerkleTree(STATE_DEPTH);
activeTree.set(card.slot, cardLeaf(card));
const emptyStateRoot = stateTree.root();
const memoHash = new Uint8Array(32).fill(7), maxFinalDebt = 1_000_000_000n;
const spend = buildSpend({ card, activeTree, stateTree, amount: 100_000_000n, recipient: demoMerchant, vault, networkPassphrase: Networks.TESTNET, memoHash, maxFinalDebt, minLedgerBound: 8_000_000, newSalt: 222n });
const { proof, publicSignals } = await prove(spend.input, { wasm: "zk/build/private_spend.wasm", zkey: "zk/build/private_spend.zkey" });
if (!(await verify(JSON.parse(readFileSync("zk/build/vkey.json", "utf8")), publicSignals, proof))) throw new Error("sample proof does not verify");
const hex = (v: bigint) => Buffer.from(frBytes(v)).toString("hex");
writeFileSync("zk/build/sample_spend.json", JSON.stringify({
  proof: sorobanProof(proof), public: publicSignals.map(hex),
  networkPassphrase: Networks.TESTNET, vault, recipient: demoMerchant, memoHash: Buffer.from(memoHash).toString("hex"), maxFinalDebt: maxFinalDebt.toString(),
  node: { left: hex(1n), right: hex(2n), out: hex(hashNode(1n, 2n)) }, emptyStateRoot: hex(emptyStateRoot),
}, null, 2) + "\n");
await (globalThis as { curve_bls12381?: { terminate(): Promise<void> } }).curve_bls12381?.terminate();
