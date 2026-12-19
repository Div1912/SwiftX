// V4 Gate 1: real BLS12-381 Groth16 proofs against the committed artifacts in zk/build. Run: npm run test:zk
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { Networks } from "@stellar/stellar-sdk";
import { FR } from "../sdk/poseidon";
import {
  ACTIVE_DEPTH, MerkleTree, PUBLIC_SIGNALS, STATE_DEPTH, buildSpend, cardLeaf, contextHash, frBytes, prove, recipientHash, sorobanProof, sorobanVk, spendNullifier, verify,
  type SpendRequest, type VerifyingKeyJson,
} from "../sdk/zk";

const artifacts = { wasm: "zk/build/private_spend.wasm", zkey: "zk/build/private_spend.zkey" };
const vk = JSON.parse(readFileSync("zk/build/vkey.json", "utf8")) as VerifyingKeyJson;
const { vault, demoMerchant, demoDelegate } = JSON.parse(readFileSync("apps/cli/testnet.json", "utf8")).delegate.vaults.B;
after(async () => { await (globalThis as { curve_bls12381?: { terminate(): Promise<void> } }).curve_bls12381?.terminate(); });

const USDC = 10_000_000n;
const card = { secret: 0x5ec2e7n, limit: 50n * USDC, expiryLedger: 7_000_000, slot: 5 };
const activeTree = new MerkleTree(ACTIVE_DEPTH), stateTree = new MerkleTree(STATE_DEPTH);
activeTree.set(card.slot, cardLeaf(card));
activeTree.set(9, cardLeaf({ ...card, secret: 99n, slot: 9 })); // a second cardholder in the same set
const request: SpendRequest = {
  card, activeTree, stateTree, amount: 20n * USDC, recipient: demoMerchant, vault, networkPassphrase: Networks.TESTNET,
  memoHash: new Uint8Array(32).fill(1), maxFinalDebt: 100n * USDC, minLedgerBound: 6_500_000, newSalt: 1001n,
};

const first = buildSpend(request);
let firstProof: Awaited<ReturnType<typeof prove>>;
/** Second spend: the first commitment is now leaf 0 of the state tree. */
function secondRequest(amount: bigint): SpendRequest {
  const tree = new MerkleTree(STATE_DEPTH);
  tree.set(0, first.next.commit);
  return { ...request, stateTree: tree, state: { spent: first.next.spent, salt: first.next.salt, index: 0 }, amount, newSalt: 2002n };
}
async function timed(input: Parameters<typeof prove>[0]) {
  const t = performance.now();
  const r = await prove(input, artifacts);
  return { ...r, ms: performance.now() - t };
}
/** No witness exists, so no proof can be made. */
async function unprovable(input: Parameters<typeof prove>[0]) {
  const log = console.log, err = console.error;
  console.log = console.error = () => {}; // the witness calculator prints the failing line
  try { await assert.rejects(prove(input, artifacts), /Assert Failed/); } finally { console.log = log; console.error = err; }
}

test("first spend proves in under 10s, verifies, and publishes the 8 signals in order", async () => {
  firstProof = await timed(first.input);
  const ms = (firstProof as Awaited<ReturnType<typeof timed>>).ms;
  console.log(`  first spend: ${Math.round(ms)} ms`);
  assert.ok(ms < 10_000, `prove took ${ms} ms`);
  assert.equal(PUBLIC_SIGNALS.length, 8);
  assert.deepEqual(firstProof.publicSignals, first.publicSignals);
  assert.equal(await verify(vk, firstProof.publicSignals, firstProof.proof), true);
});

test("chained second spend consumes the first commitment and verifies", async () => {
  const second = buildSpend(secondRequest(30n * USDC)); // exactly the rest of the 50 USDC limit
  const p = await timed(second.input);
  console.log(`  second spend: ${Math.round(p.ms)} ms`);
  assert.ok(p.ms < 10_000, `prove took ${p.ms} ms`);
  assert.equal(await verify(vk, p.publicSignals, p.proof), true);
  assert.equal(second.next.spent, card.limit);
  assert.notEqual(second.publicSignals[2], first.publicSignals[2], "each state has its own nullifier");
});

test("changing any public input breaks a valid proof: amount, recipient, max_final_debt and the other five", async () => {
  const at = (name: (typeof PUBLIC_SIGNALS)[number]) => PUBLIC_SIGNALS.indexOf(name);
  const tampered = async (i: number, value: bigint) => verify(vk, firstProof.publicSignals.map((v, k) => (k === i ? value : v)), firstProof.proof);
  assert.equal(await tampered(at("amount"), 21n * USDC), false, "amount");
  assert.equal(await tampered(at("recipient_hash"), recipientHash(demoDelegate)), false, "recipient");
  assert.equal(await tampered(at("vault_context_hash"), contextHash(Networks.TESTNET, vault, request.memoHash, 101n * USDC)), false, "max_final_debt");
  for (let i = 0; i < PUBLIC_SIGNALS.length; i++) assert.equal(await tampered(i, (firstProof.publicSignals[i] + 1n) % FR), false, PUBLIC_SIGNALS[i]);
});

test("over-limit spends cannot be proven, first or chained", async () => {
  await unprovable(buildSpend({ ...request, amount: card.limit + 1n }).input);
  await unprovable(buildSpend(secondRequest(30n * USDC + 1n)).input);
  await unprovable(buildSpend({ ...request, amount: 0n }).input);
  // pretending nothing was spent yet does not reset the limit: the first-spend nullifier is the one already used
  const replay = buildSpend({ ...request, newSalt: 3003n });
  assert.equal(replay.publicSignals[2], first.publicSignals[2]);
});

test("wrong or revoked active root cannot be proven", async () => {
  await unprovable({ ...first.input, active_cards_root: String(BigInt(first.input.active_cards_root as string) + 1n) });
  const revoked = new MerkleTree(ACTIVE_DEPTH);
  revoked.set(9, activeTree.get(9)); // slot 5 set back to 0
  await unprovable({ ...first.input, active_cards_root: revoked.root().toString() });
  await unprovable({ ...buildSpend({ ...request, activeTree: revoked }).input });
  await unprovable(buildSpend({ ...request, card: { ...card, limit: 500n * USDC } }).input); // self-raised limit
});

test("wrong nullifier, forged old state and expired bound cannot be proven", async () => {
  await unprovable({ ...first.input, nullifier: spendNullifier(card.secret, 0n, 0n).toString() });
  const second = buildSpend(secondRequest(1n * USDC));
  await unprovable({ ...second.input, nullifier: String(first.publicSignals[2]) });
  await unprovable(buildSpend({ ...secondRequest(1n * USDC), state: { spent: 0n, salt: first.next.salt, index: 0 } }).input); // claims less spent than committed
  await unprovable({ ...second.input, new_state_commit: String(first.next.commit) });
  await unprovable(buildSpend({ ...request, minLedgerBound: card.expiryLedger + 1 }).input);
});

test("Soroban encoding: sizes, IC[9], negated A, and only canonical field elements", () => {
  const p = sorobanProof(firstProof.proof), k = sorobanVk(vk);
  assert.deepEqual([p.neg_a.length, p.b.length, p.c.length], [192, 384, 192]); // hex of 96 / 192 / 96 bytes
  assert.equal(k.ic.length, 9);
  assert.deepEqual(JSON.parse(readFileSync("zk/build/vk.soroban.json", "utf8")), k);
  assert.equal(p.neg_a.slice(0, 96), BigInt(firstProof.proof.pi_a[0]).toString(16).padStart(96, "0"));
  assert.notEqual(p.neg_a.slice(96), BigInt(firstProof.proof.pi_a[1]).toString(16).padStart(96, "0"));
  assert.equal(frBytes(FR - 1n).length, 32);
  assert.throws(() => frBytes(first.publicSignals[2] + FR), /canonical/); // nullifier + r must never reach the chain
});
