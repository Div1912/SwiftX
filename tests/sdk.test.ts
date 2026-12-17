// SDK unit tests (node:test, no extra packages). Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { Address, Keypair, StrKey, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { parseUnits } from "../sdk/positions";
import { borrowApr, pctText, toApy, utilization, type RateConfig, type RateData } from "../sdk/rates";
import { DEFAULT_MIN_HF, EXPIRY_LEDGERS, withGuards } from "../sdk/tx";
import { DEFAULT_RESCUE, evaluatePolicy, loadPolicy, savePolicy } from "../sdk/policy";
import { mergeHistory, verifySaved, type HistoryItem } from "../sdk/history";
import type { Candidate } from "../sdk/discover";

const C: RateConfig = { util: 8_000_000, max_util: 9_500_000, r_base: 100_000, r_one: 500_000, r_two: 5_000_000, r_three: 1_5_000_000 };
const D = (borrowed: bigint): RateData => ({ b_rate: 1_000_000_000_000n, b_supply: 1_000_0000000n, d_rate: 1_000_000_000_000n, d_supply: borrowed, ir_mod: 1_0000000n });

test("rates: utilization and the 3-leg Blend borrow curve", () => {
  assert.equal(utilization(D(0n)), 0n);
  assert.equal(utilization(D(500_0000000n)), 5_000_000n); // 50%
  assert.equal(borrowApr(C, D(0n)), 100_000n); // r_base at 0%
  assert.equal(borrowApr(C, D(800_0000000n)), 600_000n); // r_base + r_one at target
  assert.equal(borrowApr(C, D(950_0000000n)), 5_600_000n); // + r_two at the 95% cutoff
  const a = borrowApr(C, D(300_0000000n)), b = borrowApr(C, D(600_0000000n)), c = borrowApr(C, D(970_0000000n));
  assert.ok(a < b && b < c, "rate rises with utilization");
});

test("rates: APY >= APR and percent text", () => {
  assert.equal(toApy(0n), 0n);
  const apy = toApy(500_000n); // 5% APR -> ~5.127% APY
  assert.ok(apy > 500_000n && apy < 513_000n, `apy ${apy}`);
  assert.equal(pctText(546_000n), "5.46%");
  assert.equal(pctText(-12_300n), "-0.12%");
});

test("parseUnits: integer math, rejects bad input", () => {
  assert.equal(parseUnits("1.25", 7), 1_2500000n);
  assert.equal(parseUnits("300", 7), 300_0000000n);
  assert.equal(parseUnits("0.0000001", 7), 1n);
  for (const bad of ["", "abc", "1.00000001", "-1", "1e5", "1.2.3"]) assert.equal(parseUnits(bad, 7), null, bad);
});

test("withGuards: expiry, default min HF and max dest debt", () => {
  const base = { borrower: "G", source_pool: "A", dest_pool: "B", repay_cap: 300_0000000n, withdraw_cap: 1n, deposit: 1n };
  const i = withGuards(base, 1000);
  assert.equal(i.expiry_ledger, 1000 + EXPIRY_LEDGERS);
  assert.equal(i.min_hf, DEFAULT_MIN_HF);
  assert.equal(i.max_dest_debt, 300_0000010n);
  const j = withGuards(base, 1000, { minHf: 1_5000000n, maxDestDebt: 5n });
  assert.equal(j.min_hf, 1_5000000n);
  assert.equal(j.max_dest_debt, 5n);
});

const cand = (pool: string, apy: bigint, hf: bigint, block: string[] = []): Candidate => ({
  rates: { pool } as Candidate["rates"], route: { hf } as Candidate["route"], borrowApyAfter: apy,
  savingsPerYear: 0n, cost: 0n, breakEvenDays: null, router: "R", blockReasons: block,
});

test("policy: triggers and picks only a destination meeting every rule", () => {
  const p = { ...DEFAULT_RESCUE, allowedPools: ["P2", "P3"] };
  const r = evaluatePolicy(p, { hf: 1_2000000n, sourceBorrowApy: 1_200_000n, sourceSignals: [] }, [
    cand("P1", 100_000n, 2_0000000n), // not allowed
    cand("P2", 2_000_000n, 2_0000000n), // APY above max
    cand("P3", 100_000n, 1_4000000n), // HF after below 1.5
    cand("P4", 100_000n, 2_0000000n, ["oracle stale"]),
  ]);
  assert.equal(r.triggered, true);
  assert.equal(r.reasons.length, 2); // HF and APY
  assert.equal(r.pick, null);
  assert.deepEqual(r.rejected.map((x) => x.why.split(" ")[0]), ["not", "borrow", "health", "oracle"]);
  const ok = evaluatePolicy({ ...DEFAULT_RESCUE }, { hf: 3_0000000n, sourceBorrowApy: 100_000n, sourceSignals: [] }, [cand("P5", 100_000n, 2_0000000n)]);
  assert.equal(ok.triggered, false);
  assert.equal(ok.pick?.rates.pool, "P5");
});

test("policy: save/load round trip, bad data falls back to default", () => {
  const p = { ...DEFAULT_RESCUE, triggerHf: 1_3000000n, allowedPools: ["X"] };
  assert.deepEqual(loadPolicy(savePolicy(p)), p);
  assert.deepEqual(loadPolicy("{not json"), DEFAULT_RESCUE);
  assert.deepEqual(loadPolicy(null), DEFAULT_RESCUE);
});

// --- history verification with a stubbed RPC (no network) ---
const ROUTER = "CBRUXKXWKQR445IZ3VIB5CUYLXCB5RJPGNLCZAP7I5AT5D7EJVKFAPEK";
const OTHER = "CCAAPKSOQRXCZB72XIQJWTGEJ3GT3DIZCPEBSHRDEBYJRCRPHEUI5CX6";
const ME = Keypair.random().publicKey(), SOMEONE = Keypair.random().publicKey();
function migratedEvent(contract: string, borrower: string) {
  const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
  const data = xdr.ScVal.scvMap(["deposit", "dest_debt", "dest_hf", "repay", "source_dev_bps", "withdraw"].map((k, n) =>
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: i128(BigInt(100 + n)) })));
  return new xdr.ContractEvent({
    ext: xdr.ExtensionPoint.v0(),
    contractId: xdr.ContractId.fromXdrObject(StrKey.decodeContract(contract)),
    type: xdr.ContractEventType.contract,
    body: xdr.ContractEventBody.v0(new xdr.ContractEventV0({ topics: [xdr.ScVal.scvSymbol("migrated"), new Address(borrower).toScVal()], data })),
  });
}

test("history: only successful SWITCH migrations for this wallet are confirmed", async (t) => {
  const txs: Record<string, unknown> = {
    good: { status: rpc.Api.GetTransactionStatus.SUCCESS, ledger: 7, createdAt: 1_700_000_000, events: { contractEventsXdr: [[migratedEvent(ROUTER, ME)]] } },
    otherWallet: { status: rpc.Api.GetTransactionStatus.SUCCESS, ledger: 8, createdAt: 1, events: { contractEventsXdr: [[migratedEvent(ROUTER, SOMEONE)]] } },
    otherRouter: { status: rpc.Api.GetTransactionStatus.SUCCESS, ledger: 9, createdAt: 1, events: { contractEventsXdr: [[migratedEvent(OTHER, ME)]] } },
    failed: { status: rpc.Api.GetTransactionStatus.FAILED, ledger: 10 },
    missing: { status: rpc.Api.GetTransactionStatus.NOT_FOUND },
  };
  t.mock.method(rpc.Server.prototype, "getTransaction", async (h: string) => txs[h]);
  const r = await verifySaved(Object.keys(txs), [ROUTER], ME);
  assert.deepEqual(r.confirmed.map((c) => c.hash), ["good"]);
  assert.equal(r.confirmed[0].repay, 103n);
  assert.equal(r.confirmed[0].destHf, 102n);
  assert.deepEqual(r.unverified, ["otherWallet", "otherRouter", "failed", "missing"]);
});

test("history: merge dedupes by hash, newest first", () => {
  const h = (hash: string, ledger: number) => ({ hash, ledger } as HistoryItem);
  assert.deepEqual(mergeHistory([h("a", 1), h("b", 3)], [h("a", 1), h("c", 2)]).map((x) => x.hash), ["b", "c", "a"]);
});
