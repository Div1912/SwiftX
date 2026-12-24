// Musical chairs rules (sdk/chairs.ts): when the music stops, and who is out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ROUND_LEDGERS, bestRun, fitMemo, judge, stopLedger, type Move } from "../sdk/chairs";

test("chairs: the music stops at the first low ledger hash after the minimum, and every screen agrees", () => {
  const h = new Map<number, string>([[101, "00aa"], [102, "ff00"], [103, "f000"], [104, "6300"], [105, "0000"]]);
  assert.equal(stopLedger(100, h), 104, "101 is inside the minimum music; 102 and 103 are high; 0x63 is below 100");
  assert.equal(stopLedger(100, new Map([[102, "ff"], [103, "aa"]])), null, "still playing");
  assert.equal(stopLedger(100, new Map([[102, "00"], [104, "00"]])), 102);
});

test("chairs: order comes from the chain, the last mover or anyone late is out, false starts are out", () => {
  const m = (player: string, ledger: number, order: number): Move => ({ player, hash: player, ledger, token: String((BigInt(ledger) << 32n) + BigInt(order)) });
  const players = ["A", "B", "C"];
  // Same ledger: the place in the ledger decides.
  let r = judge(players, 200, [m("C", 201, 9), m("A", 201, 3), m("B", 202, 1)], 202);
  assert.deepEqual([r.order.map((x) => x.player), r.out, r.closed], [["A", "C", "B"], ["B"], true]);
  // Still open while someone has time left; closed with them out once the time runs out.
  r = judge(players, 200, [m("A", 201, 1), m("B", 201, 2)], 205);
  assert.deepEqual([r.closed, r.out], [false, []]);
  r = judge(players, 200, [m("A", 201, 1), m("B", 201, 2)], 200 + ROUND_LEDGERS + 1);
  assert.deepEqual([r.closed, r.out], [true, ["C"]]);
  // A move in the stop ledger or before it is a false start; a second move by the same player is ignored.
  r = judge(players, 200, [m("A", 200, 1), m("B", 201, 1), m("C", 202, 1), m("B", 203, 1)], 203);
  assert.deepEqual([r.falseStart, r.out, r.order.map((x) => x.player)], [["A"], ["A"], ["B", "C"]]);
  // Nobody moved: the round does not count.
  r = judge(players, 200, [], 200 + ROUND_LEDGERS + 1);
  assert.deepEqual(r.out, []);
});

test("chairs race: a posted time counts only right after a real move, and the fastest one wins", () => {
  const tx = (hash: string, memo: string | undefined, isMove = false, source = "G1") => ({ hash, ledger: 10, source_account: source, successful: true, memo_type: memo ? "text" : "none", memo, isMove });
  // newest first, as Horizon gives them
  const txs = [tx("t6", "r:300:Div"), tx("t5", "r:410:Div"), tx("m4", undefined, true), tx("t3", "r:900:Div"), tx("m2", undefined, true), tx("t1", "r:100:Div", false, "G2")];
  const best = bestRun("G1", txs);
  assert.deepEqual([best?.ms, best?.hash], [410, "m4"], "300 has no move just before it, 100 was sent by someone else");
  assert.equal(bestRun("G1", [tx("x", "r:1:me")]), null);
  assert.equal(new TextEncoder().encode(fitMemo("r:512:ÅsaÅsaÅsaÅsaÅsaÅsa")).length <= 28, true);
});
