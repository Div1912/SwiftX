// V2 credit unit tests (node:test, no extra packages, max 6). Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { scValToNative } from "@stellar/stellar-sdk";
import { DEFAULT_STRESS, REQUEST, healthOf, openPositionRequests, quoteRepay, repayEffect, repayRequests, splitPayment, stressedCapacity, submitArgs, type PricedLine, type RepayInput } from "../sdk/credit";

const ONE = 10_000_000n; // 1.0 in 7-decimal factors/prices and in 7-decimal token units
const line = (collateral: bigint, debt: bigint, cFactor = 10_000_000, lFactor = 10_000_000): PricedLine =>
  ({ asset: "A", decimals: 7, collateral, debt, cFactor, lFactor, price: ONE });

test("credit: stress-adjusted limit, spec example ($200 coll / $100 debt / 20% shock / 1.30)", () => {
  const h = healthOf([line(200n * ONE, 100n * ONE)]);
  assert.equal(h.hf, 20_000_000n); // HF 2.00
  const c = stressedCapacity(h, { price: ONE, decimals: 7, lFactor: 10_000_000 }, DEFAULT_STRESS);
  assert.equal(c.stressedC, 160n * ONE);
  assert.equal(c.stressedHf, 16_000_000n); // 1.60 after the shock at today's debt
  assert.equal(c.maxExtra, 230_769_230n); // (160/1.3 - 100) = 23.0769230 rounded down
  const after = (extra: bigint) => healthOf([line(200n * ONE, 100n * ONE + extra)]);
  const stressedHf = (extra: bigint) => (after(extra).C * 8_000n * ONE) / (10_000n * after(extra).L);
  assert.equal(stressedHf(20n * ONE), 13_333_333n); // $20 borrow: 1.3333 allowed
  assert.ok(stressedHf(40n * ONE) < DEFAULT_STRESS.minHf, "$40 borrow: 1.1429 is blocked");
  assert.ok(40n * ONE > c.maxExtra && 20n * ONE <= c.maxExtra);
});

test("credit: collateral/liability factors, caps and under-water positions", () => {
  // c_factor 0.75, l_factor 0.80: C = 150, L = 100 / 0.8 = 125
  const h = healthOf([line(200n * ONE, 100n * ONE, 7_500_000, 8_000_000)]);
  assert.equal(h.C, 150n * ONE);
  assert.equal(h.L, 125n * ONE);
  const dbt = { price: ONE, decimals: 7, lFactor: 8_000_000 };
  const open = stressedCapacity(h, dbt, DEFAULT_STRESS);
  assert.equal(open.maxExtra, 0n); // 120/1.3 = 92.3 < 125: already past the stress bound, never negative
  const roomy = healthOf([line(1000n * ONE, 100n * ONE)]);
  const cap = stressedCapacity(roomy, { price: ONE, decimals: 7, lFactor: 10_000_000 }, DEFAULT_STRESS, { liquidity: 50n * ONE, userMax: 30n * ONE });
  assert.ok(cap.maxExtra > 50n * ONE);
  assert.equal(cap.eligible, 30n * ONE); // min(Bmax, liquidity, user max)
  assert.equal(stressedCapacity(roomy, { price: 0n, decimals: 7, lFactor: 10_000_000 }).maxExtra, 0n); // no price: no credit
});

test("A4: cash-only payment routes to a normal transfer (B = 0)", () => {
  assert.deepEqual(splitPayment(20n * ONE, 50n * ONE), { cash: 20n * ONE, borrow: 0n, route: "cash" });
  assert.deepEqual(splitPayment(20n * ONE, 20n * ONE), { cash: 20n * ONE, borrow: 0n, route: "cash" });
  assert.deepEqual(splitPayment(40n * ONE, 20n * ONE), { cash: 20n * ONE, borrow: 20n * ONE, route: "credit" });
  assert.deepEqual(splitPayment(40n * ONE, 0n), { cash: 0n, borrow: 40n * ONE, route: "credit" });
});

const shield = (o: Partial<RepayInput> = {}): RepayInput =>
  ({ debt: 120n, decimals: 0, price: ONE, lFactor: 10_000_000, C: 160n * ONE, targetHf: 15_000_000n, spendable: 1000n, ...o });

test("A8 Cashflow Shield: spec example, repay $14 -> debt $106, HF 1.5094", () => {
  const q = quoteRepay(shield());
  assert.equal(q.needed, 14n); // 120 - 160/1.5 = 13.33 rounded up
  assert.equal(q.repay, 14n);
  assert.equal(q.newHf, 15_094_339n);
  assert.ok(q.reachesTarget && !q.cleared && q.gap === 0n);
  assert.equal(quoteRepay(shield({ C: 200n * ONE })).repay, 0n); // target already met: suggest zero
  assert.equal(repayEffect(shield(), 20n).newHf, 160n * ONE * ONE / (100n * ONE)); // manual amount still computed
});

test("A8 Cashflow Shield: caps bind (wallet, protected cash, limit, settled) and report the gap", () => {
  const poor = quoteRepay(shield({ spendable: 10n }));
  assert.equal(poor.repay, 10n);
  assert.ok(!poor.reachesTarget && poor.gap === 4n);
  assert.equal(quoteRepay(shield({ spendable: 30n, protectedCash: 25n })).repay, 5n); // never dips into protected cash
  assert.equal(quoteRepay(shield({ spendable: 5n, protectedCash: 25n })).cap, 0n); // protected > balance: nothing spendable
  assert.equal(quoteRepay(shield({ limit: 8n })).repay, 8n);
  assert.equal(quoteRepay(shield({ settled: 6n })).repay, 6n);
  const clear = quoteRepay(shield({ targetHf: 1_000_000_000_000n, debt: 20n, C: 100n * ONE })); // huge target: repay it all
  assert.ok(clear.cleared && clear.newHf === null && clear.repay === 20n);
});

test("blend builders: open position, borrow, repay encode the exact submit requests", () => {
  const A = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
  const U = "CACBQB2YRZSIHRKN4HIZ2H7R7MBKNNCQI4CKXFINV3A74EOWPEHQU4II";
  const O = "GCUKD3EH54SOWFXZHFGLW56VR5DAJPRADNYWLVJJKJZGXIWD3BBU7QLL";
  assert.deepEqual(openPositionRequests(A, 5n).map((r) => r.type), [REQUEST.SupplyCollateral]);
  const both = openPositionRequests(A, 5n, { asset: U, amount: 3n });
  assert.deepEqual(both.map((r) => [r.type, r.amount]), [[2, 5n], [4, 3n]]);
  assert.throws(() => openPositionRequests(A, 0n));
  assert.throws(() => repayRequests(U, 0n));
  const args = submitArgs(O, repayRequests(U, 7n));
  assert.equal(args.length, 4);
  const [from, spender, to, reqs] = args.map((a) => scValToNative(a));
  assert.equal(from, O); assert.equal(spender, O); assert.equal(to, O);
  assert.deepEqual(reqs, [{ address: U, amount: 7n, request_type: 5 }]);
});
