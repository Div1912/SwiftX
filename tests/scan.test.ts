// Market scan planning math (node:test, no network).
import assert from "node:assert/strict";
import { test } from "node:test";
import { MIN_GAP, apyAt, planMoves, roomOf, type PoolReserve } from "../sdk/scan";

const S12 = 1_000_000_000_000n;
const cfg = { util: 8_000_000, max_util: 9_500_000, r_base: 100_000, r_one: 500_000, r_two: 5_000_000, r_three: 15_000_000 };
// supplied and borrowed in whole tokens (7 decimals), rates at 1.0
function reserve(pool: string, supplied: bigint, borrowed: bigint, asset = "USDC"): PoolReserve {
  return {
    pool, asset, decimals: 7, price: 10_000_000n,
    supplied: supplied * 10_000_000n, borrowed: borrowed * 10_000_000n, config: cfg,
    data: { b_rate: S12, b_supply: supplied * 10_000_000n, d_rate: S12, d_supply: borrowed * 10_000_000n, ir_mod: 10_000_000n },
  };
}

test("expensive debt moves to the cheaper pool, never past its room", () => {
  const hot = reserve("HOT", 1_000_000n, 920_000n); // 92% used, on the steep leg
  const cool = reserve("COOL", 1_000_000n, 300_000n); // 30% used
  const { moves, assets } = planMoves([hot, cool]);
  assert.equal(moves.length, 1);
  const m = moves[0];
  assert.equal(m.from, "HOT");
  assert.equal(m.to, "COOL");
  assert.ok(m.amount > 0n && m.amount <= roomOf(cool));
  assert.ok(m.apyTo + MIN_GAP <= m.apyFrom);
  assert.ok(m.savingsUsd > 0n);
  assert.equal(assets[0].savingsUsd, m.savingsUsd);
});

test("pools with nearly the same rate produce no move", () => {
  const a = reserve("A", 1_000_000n, 500_000n);
  const b = reserve("B", 1_000_000n, 499_000n);
  assert.equal(planMoves([a, b]).moves.length, 0);
});

test("a full destination takes nothing", () => {
  const hot = reserve("HOT", 1_000_000n, 920_000n);
  const full = reserve("FULL", 100_000n, 95_000n); // already at max_util
  assert.equal(roomOf(full), 0n);
  assert.equal(planMoves([hot, full]).moves.filter((m) => m.to === "FULL").length, 0);
});

test("each destination's room is shared, not counted twice", () => {
  const hot1 = reserve("HOT1", 1_000_000n, 930_000n);
  const hot2 = reserve("HOT2", 1_000_000n, 920_000n);
  const cool = reserve("COOL", 400_000n, 100_000n);
  const { moves } = planMoves([hot1, hot2, cool]);
  const into = moves.filter((m) => m.to === "COOL").reduce((t, m) => t + m.amount, 0n);
  assert.ok(into <= roomOf(cool));
});

test("different assets are planned separately", () => {
  const usdc = reserve("HOT", 1_000_000n, 920_000n, "USDC");
  const xlm = reserve("COOL", 1_000_000n, 100_000n, "XLM");
  assert.equal(planMoves([usdc, xlm]).moves.length, 0);
});

test("apy rises with utilization", () => {
  const r = reserve("P", 1_000_000n, 0n);
  assert.ok(apyAt(r, 9_000_000n) > apyAt(r, 5_000_000n));
});

test("an On Ice or Frozen pool lets debt leave but takes none in", () => {
  const iced = { ...reserve("ICED", 1_000_000n, 920_000n), open: false };
  const cool = reserve("COOL", 1_000_000n, 300_000n);
  const coolClosed = { ...reserve("SHUT", 1_000_000n, 100_000n), open: false };
  const { moves, assets } = planMoves([iced, cool, coolClosed]);
  assert.ok(moves.length >= 1);
  assert.ok(moves.every((m) => m.to === "COOL"));
  assert.equal(assets[0].stuckUsd, (920_000n + 100_000n) * 10_000_000n);
});

test("health of a position uses Blend's collateral and liability factors", async () => {
  const { scanHealth } = await import("../sdk/scan");
  const r = (index: number, c_factor: number, l_factor: number): PoolReserve => ({ ...reserve(`P`, 1_000n, 0n, `A${index}`), index, c_factor, l_factor });
  // 1000 USD collateral at c 0.75, 500 USD debt at l 0.8: (750) / (625) = 1.2
  const h = scanHealth({ collateral: new Map([[0, 1_000n * 10_000_000n]]), liabilities: { "1": 500n * 10_000_000n } }, [r(0, 7_500_000, 1), r(1, 0, 8_000_000)]);
  assert.equal(h.collateralUsd, 1_000n * 10_000_000n);
  assert.equal(h.debtUsd, 500n * 10_000_000n);
  assert.equal(h.health, 12_000_000n);
  assert.equal(scanHealth({ collateral: {}, liabilities: {} }, [r(0, 1, 1)]).health, null);
});
