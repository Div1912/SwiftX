// V3 delegated-credit unit tests (node:test, no extra packages, max 4). Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair, StrKey, scValToNative } from "@stellar/stellar-sdk";
import { healthOf, type Market, type PricedLine } from "../sdk/credit";
import {
  DELEGATE_ERRORS, depositCall, effectiveLimit, grantCall, lineStatus, lineStress, parsePayLink, payLinkQuery, quoteDelegatedSpend, quoteVaultRepay,
  repayCall, revokeCall, spendCall, spendInput, vaultCapacity, type VaultConfig, type VaultLine, type VaultState,
} from "../sdk/delegate";
import { errorOrigin, explainError, explainFrom } from "../sdk/tx";

const ONE = 10_000_000n; // 1.0 in 7-decimal prices, factors and token units
const VAULT = StrKey.encodeContract(Buffer.alloc(32, 1)), POOL = StrKey.encodeContract(Buffer.alloc(32, 2)), TOKEN = StrKey.encodeContract(Buffer.alloc(32, 3));
const USDC = StrKey.encodeContract(Buffer.alloc(32, 4)), XLM = StrKey.encodeContract(Buffer.alloc(32, 5));
const SPONSOR = Keypair.random().publicKey(), DELEGATE = Keypair.random().publicKey(), MERCHANT = Keypair.random().publicKey();

const config: VaultConfig = { sponsor: SPONSOR, pool: POOL, debt_asset: USDC, coll_asset: XLM, ref_oracle: TOKEN, max_oracle_age: 1800n, max_deviation_bps: 100n, vault_min_stress_hf: 1_3000000n };
const line = (over: Partial<VaultLine> = {}): VaultLine => ({ limit: 50n * ONE, spent: 20n * ONE, expiry_ledger: 1000, shock_bps: 2000n, min_stress_hf: 1_3000000n, active: true, ...over });
const market = (over: Partial<Market> = {}): Market => ({
  pool: POOL, collAsset: XLM, debtAsset: USDC, collDecimals: 7, debtDecimals: 7, collPrice: ONE, debtPrice: ONE, cFactor: 10_000_000, lFactor: 10_000_000,
  supplied: 2000n * ONE, borrowed: 100n * ONE, available: 1000n * ONE, maxUtil: 9_000_000n, utilNow: 500_000n, ageSec: 10n, usable: true, why: null, ...over,
});
/** A vault holding `coll` XLM and `debt` USDC, every price 1.0 and every factor 1.0 so the numbers can be checked by hand. */
function state(coll: bigint, debt: bigint, m: Market = market(), ledger = 500): VaultState {
  const lines: PricedLine[] = [
    { asset: XLM, decimals: 7, collateral: coll, debt: 0n, cFactor: 10_000_000, lFactor: 10_000_000, price: ONE },
    { asset: USDC, decimals: 7, collateral: 0n, debt, cFactor: 0, lFactor: 10_000_000, price: ONE },
  ];
  return { vault: VAULT, config, risk: { pool: POOL, ledger, lines, health: healthOf(lines), oldestPriceSec: 10n, unpriced: [] }, market: m, vaultUsdc: 0n, ledger };
}

test("delegate: effectiveLimit is the smaller of the remaining limit and the stressed capacity, and 0 for revoked or expired lines", () => {
  const rich = state(2000n * ONE, 20n * ONE), thin = state(100n * ONE, 20n * ONE);
  const capRich = vaultCapacity(rich, lineStress(line(), config)), capThin = vaultCapacity(thin, lineStress(line(), config));
  assert.equal(capRich, 1000n * ONE); // pool liquidity binds
  assert.equal(capThin, 415_384_615n); // (100 * 0.8 / 1.3 - 20) = 41.5384615, rounded down
  assert.equal(effectiveLimit(line(), 500, capRich), 30n * ONE); // remaining 50 - 20 binds
  assert.equal(effectiveLimit(line({ limit: 500n * ONE }), 500, capThin), capThin); // capacity binds
  assert.equal(effectiveLimit(line({ active: false }), 500, capRich), 0n);
  assert.equal(effectiveLimit(line(), 1001, capRich), 0n); // ledger 1001 > expiry 1000
  assert.equal(effectiveLimit(line(), 1000, capRich), 30n * ONE); // the expiry ledger itself is still valid
  assert.equal(effectiveLimit(null, 500, capRich), 0n);
  assert.equal(lineStatus(line({ active: false }), 1001), "revoked"); // contract order: revoked before expired
  assert.equal(lineStress(line({ min_stress_hf: 1_1000000n }), config).minHf, 1_3000000n); // the vault floor wins when higher
});

test("delegate: block reasons for revoked, expired, stale oracle, over limit and over capacity; quote and signed guards", () => {
  const s = state(2000n * ONE, 20n * ONE);
  const ok = quoteDelegatedSpend(10n * ONE, s, line(), MERCHANT);
  assert.ok(ok.ok && ok.blocks.length === 0);
  assert.equal(ok.finalDebt, 30n * ONE);
  assert.equal(ok.effective, 30n * ONE);
  const guards = spendInput(DELEGATE, MERCHANT, ok, 500);
  assert.equal(guards.maxFinalDebt, 30n * ONE + 30n * ONE / 1000n + 1000n); // 0.1% + 0.0001 USDC headroom for interest
  assert.equal(guards.txExpiry, 620);
  const codes = (q: ReturnType<typeof quoteDelegatedSpend>) => q.blocks.map((b) => b.code);
  assert.deepEqual(codes(quoteDelegatedSpend(10n * ONE, s, line({ active: false }), MERCHANT)), ["revoked"]);
  assert.deepEqual(codes(quoteDelegatedSpend(10n * ONE, state(2000n * ONE, 20n * ONE, market(), 1001), line(), MERCHANT)), ["expired"]);
  assert.deepEqual(codes(quoteDelegatedSpend(10n * ONE, s, null, MERCHANT)), ["none"]);
  assert.deepEqual(codes(quoteDelegatedSpend(10n * ONE, state(2000n * ONE, 20n * ONE, market({ ageSec: 1801n })), line(), MERCHANT)), ["stale"]);
  assert.deepEqual(codes(quoteDelegatedSpend(10n * ONE, state(2000n * ONE, 20n * ONE, market({ usable: false, why: "oracle price missing" })), line(), MERCHANT)), ["stale"]);
  assert.deepEqual(codes(quoteDelegatedSpend(30n * ONE + 1n, s, line(), MERCHANT)), ["limit"]); // one stroop above the remaining 30
  assert.deepEqual(codes(quoteDelegatedSpend(10n * ONE, state(100n * ONE, 20n * ONE), line({ limit: 500n * ONE }), MERCHANT)), []);
  assert.deepEqual(codes(quoteDelegatedSpend(41_5384616n, state(100n * ONE, 20n * ONE), line({ limit: 500n * ONE }), MERCHANT)).slice(-1), ["capacity"]);
  assert.deepEqual(codes(quoteDelegatedSpend(0n, s, line(), MERCHANT)), ["amount"]);
  assert.deepEqual(codes(quoteDelegatedSpend(10n * ONE, s, line(), VAULT)), ["recipient"]);
});

test("delegate: Cashflow Shield quoteRepay on the vault's own debt", () => {
  const s = state(100n * ONE, 50n * ONE); // C = 100, L = 50, HF 2.00
  const target = { targetHf: 3_0000000n };
  const full = quoteVaultRepay(s, 100n * ONE, target)!; // payer holds plenty: repay exactly what reaches HF 3.00
  assert.equal(full.needed, 166_666_667n); // L - C/3 = 50 - 33.3333333, rounded up
  assert.ok(full.reachesTarget && full.repay === full.needed && (full.newHf ?? 0n) >= 3_0000000n);
  const short = quoteVaultRepay(s, 10n * ONE, target)!; // payer holds only 10: capped, target missed by the gap
  assert.equal(short.repay, 10n * ONE);
  assert.ok(!short.reachesTarget && short.gap === full.needed - 10n * ONE);
  assert.equal(quoteVaultRepay(s, 100n * ONE, { targetHf: 3_0000000n, protectedCash: 95n * ONE })!.repay, 5n * ONE); // protected cash is never spent
  assert.equal(quoteVaultRepay(state(100n * ONE, 0n), 100n * ONE, target), null); // no debt, nothing to repay
});

test("delegate: ScVal args, DELEGATE_ERRORS, vault-vs-token error attribution and pay links", () => {
  const n = (c: { args: Parameters<typeof scValToNative>[0][] }) => c.args.map((a) => scValToNative(a));
  assert.deepEqual(n(spendCall(VAULT, { delegate: DELEGATE, recipient: MERCHANT, amount: 20n * ONE, maxFinalDebt: 30n * ONE, txExpiry: 620 })), [DELEGATE, MERCHANT, 20n * ONE, 30n * ONE, 620]);
  assert.deepEqual(n(grantCall(VAULT, { delegate: DELEGATE, limit: 50n * ONE, expiryLedger: 900 })), [DELEGATE, 50n * ONE, 900, 2000n, 1_3000000n, false]);
  assert.deepEqual(n(depositCall(VAULT, 5n)), [5n]);
  assert.deepEqual(n(revokeCall(VAULT, DELEGATE)), [DELEGATE]);
  assert.deepEqual(n(repayCall(VAULT, SPONSOR, 7n)), [SPONSOR, 7n]);
  assert.equal(spendCall(VAULT, { delegate: DELEGATE, recipient: MERCHANT, amount: 1n, maxFinalDebt: 1n, txExpiry: 1 }).fn, "spend");
  // the vault's own #10 is Reconcile; the same number from the USDC token is a balance error, never "Reconcile"
  assert.match(explainError("HostError: Error(Contract, #2)", DELEGATE_ERRORS), /LineRevoked/);
  assert.match(explainError("HostError: Error(Contract, #10)", DELEGATE_ERRORS), /Reconcile/);
  const ev = (id: string, code: number) => ({ event: { contract_id: id, type: "diagnostic", body: { v0: { topics: [{ symbol: "error" }, { error: { contract: code } }] } } } });
  const fromToken = [{ event: { contract_id: null, body: { v0: { topics: [{ symbol: "fn_call" }] } } } }, ev(TOKEN, 10), ev(VAULT, 10)];
  assert.equal(errorOrigin(fromToken), TOKEN);
  assert.equal(errorOrigin([ev(VAULT, 4)]), VAULT);
  assert.equal(errorOrigin([]), undefined);
  assert.match(explainFrom("HostError: Error(Contract, #10)", errorOrigin(fromToken), VAULT, DELEGATE_ERRORS), /token balance too low/);
  assert.match(explainFrom("HostError: Error(Contract, #10)", errorOrigin([ev(VAULT, 10)]), VAULT, DELEGATE_ERRORS), /Reconcile/);
  assert.match(explainFrom("HostError: Error(Contract, #4)", undefined, VAULT, DELEGATE_ERRORS), /LimitExceeded/); // origin unknown: keep the owner's table
  const link = payLinkQuery({ vault: VAULT, to: MERCHANT, amount: "12.5", label: "Coffee" });
  assert.deepEqual(parsePayLink(`?${link}`), { vault: VAULT, to: MERCHANT, amount: "12.5", label: "Coffee" });
  assert.deepEqual(parsePayLink("vault=nope&to=nope&amount=-3&label=%3Cb%3Ehi"), { label: "bhi" }); // bad values are dropped, never sent anywhere
});
