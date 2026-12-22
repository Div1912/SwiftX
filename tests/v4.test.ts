// V4 Gate 4: relayer refusals, encrypted memos and statements, Policy Critic, x402 verifier and the MCP tools. No network.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { Account, BASE_FEE, Contract, Keypair, Networks, TransactionBuilder, type rpc } from "@stellar/stellar-sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { contentKeyOf, encryptMemo, openMemo, openWithContentKey, sha256Hex, toB64, viewKeyFromSignature } from "../sdk/memo";
import { zkSpendArgs, type ChainTx, type RelayPayload } from "../sdk/private";
import { criticize, type CriticPolicy, type CriticRequest } from "../sdk/critic";
import { claimOf, decodeHeader, encodeHeader, verifyPayment, type PaymentPayload, type PaymentRequired, type PaymentRequirements } from "../sdk/x402";
import { disclosurePath, readDisclosure, spendLeg, statementCsv, totalsOf } from "../sdk/statements";
import { createRelay } from "../apps/web/lib/relay";
import { createPaywall } from "../apps/web/lib/paywall";
import { createStore } from "../apps/web/lib/store";
import { registerRecord } from "../apps/web/lib/records";
import { createServer } from "../packages/mcp-server/src/server";
import { configFrom, createTools, type Actions } from "../packages/mcp-server/src/tools";

const VAULT = "CAJQSMKHQFC6LKUW6DEN34DFOIRQ5LJBJIENYOC5MRVMQAZFOYMWBCDN";
const ASSET = "CACBQB2YRZSIHRKN4HIZ2H7R7MBKNNCQI4CKXFINV3A74EOWPEHQU4II";
const merchant = Keypair.random().publicKey(), source = Keypair.random();
const NOW = 1_800_000_000;
const tmp = (name: string) => path.join(os.tmpdir(), `switch-v4-test-${process.pid}-${name}-${Math.random().toString(16).slice(2)}.json`);
const hex = (n: number, bytes = 32) => n.toString(16).padStart(bytes * 2, "0");

function payload(over: Partial<RelayPayload> = {}): RelayPayload {
  return {
    vaultId: VAULT, proof: { neg_a: hex(1, 96), b: hex(2, 192), c: hex(3, 96) }, recipient: merchant, maxFinalDebt: "1000000000", txExpiry: 500, memoHash: hex(9),
    publicInputs: { active_cards_root: hex(1), state_root: hex(2), nullifier: hex(3), new_state_commit: hex(4), amount: "20000000", min_ledger_bound: 500, recipient_hash: hex(5), vault_context_hash: hex(6) },
    ...over,
  };
}

// ---------- relayer ----------
function fakeRelay(simulationError?: string) {
  const sent: unknown[] = [], key = Keypair.random();
  const server = {
    getAccount: async () => new Account(key.publicKey(), "1"),
    simulateTransaction: async () => ({ error: simulationError ?? "HostError: Error(Contract, #1)", events: [] }),
    sendTransaction: async (tx: unknown) => { sent.push(tx); throw new Error("must not be called"); },
  } as unknown as rpc.Server;
  return { sent, relay: createRelay({ vaultId: VAULT, key: () => key, server }) };
}
const post = (body: unknown, ip = "1.1.1.1") => new Request("http://x/api/relay", { method: "POST", headers: { "x-forwarded-for": ip }, body: typeof body === "string" ? body : JSON.stringify(body) });

test("relay: a proof the vault rejects (#1 #2 #4 #10 #13 #16) is named and costs no gas", async () => {
  for (const [code, name] of [[1, "InvalidProof"], [2, "StaleActiveRoot"], [4, "NullifierSpent"], [10, "StressHf"], [13, "NonCanonicalInput"], [16, "ContextMismatch"]] as const) {
    const { relay, sent } = fakeRelay(`HostError: Error(Contract, #${code})`);
    const res = await relay.post(post(payload()));
    const body = await res.json();
    assert.equal(res.status, 422);
    assert.deepEqual([body.error.code, body.error.name, body.gasCharged], [code, name, "0"]);
    assert.equal(sent.length, 0);
  }
});

test("relay: malformed, oversized, foreign-vault and wrong-memo payloads are refused before simulation", async () => {
  const { relay, sent } = fakeRelay();
  const status = async (body: unknown) => (await relay.post(post(body))).status;
  assert.equal(await status("not json"), 400);
  assert.equal(await status("x".repeat(9000)), 413);
  assert.equal(await status(payload({ txExpiry: -1 })), 400);
  assert.equal(await status(payload({ recipient: "nobody" })), 400);
  assert.equal(await status(payload({ encryptedMemo: toB64(new TextEncoder().encode("swapped")) })), 400);
  assert.equal(await status(payload({ vaultId: "CD2GQCGVZYYPWGAQ3YAQTG7WAEMYQJF4R255P3LR4LJXPO5V7D22HI56" })), 403);
  assert.equal(sent.length, 0);
  const off = createRelay({ vaultId: VAULT, key: () => null, server: {} as rpc.Server });
  assert.equal((await off.post(post(payload()))).status, 503);
});

test("relay: one address is limited to 60 requests per window, others are not affected", async () => {
  const { relay } = fakeRelay();
  for (let i = 0; i < 60; i++) assert.equal((await relay.post(post("{}", "9.9.9.9"))).status, 400);
  const res = await relay.post(post("{}", "9.9.9.9"));
  assert.equal(res.status, 429);
  assert.equal((await res.json()).error.name, "RateLimited");
  assert.equal((await relay.post(post("{}", "8.8.8.8"))).status, 400);
});

// ---------- memos and statements ----------
const fields = { merchantName: "Stellar Alpha", category: "data", invoiceId: "inv-1", cardNickname: "agent", notes: "=HYPERLINK(\"x\")", timestamp: "2026-12-19T00:00:00Z" };
const viewOf = () => viewKeyFromSignature(Keypair.fromRawEd25519Seed(Buffer.alloc(32, 7)).signMessage("view"));

test("memo: only the view key opens it, the hash binds the ciphertext, tampering fails", async () => {
  const view = await viewOf();
  assert.deepEqual(await viewOf(), view, "the same signature gives the same key");
  const m = await encryptMemo(view.publicKey, VAULT, fields, "ab");
  assert.equal(m.memoHash, await sha256Hex(m.envelope));
  assert.ok(!new TextDecoder().decode(m.envelope).includes("Stellar Alpha"));
  assert.deepEqual(await openMemo(m.envelope, view), fields);
  assert.equal(await contentKeyOf(m.envelope, view), m.contentKey);
  assert.deepEqual(await openWithContentKey(m.envelope, m.contentKey), fields);
  await assert.rejects(openMemo(m.envelope, await viewKeyFromSignature(new Uint8Array(64).fill(1))));
  const moved = new TextEncoder().encode(new TextDecoder().decode(m.envelope).replace(VAULT, VAULT.slice(0, -1) + "A"));
  await assert.rejects(openWithContentKey(moved, m.contentKey), "an envelope cannot be moved to another vault");
});

function chainSpend(p: RelayPayload, over: Partial<ChainTx> = {}): ChainTx {
  const tx = new TransactionBuilder(new Account(source.publicKey(), "1"), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(p.vaultId).call("zk_spend", ...zkSpendArgs(p))).setTimeout(0).build();
  return { successful: true, createdAt: NOW - 30, ledger: 100, envelope: tx.toXDR(), via: "rpc", ...over };
}

test("statement: a leg is verified against the chain, and the CSV neutralises spreadsheet formulas", async () => {
  const view = await viewOf();
  const m = await encryptMemo(view.publicKey, VAULT, fields);
  const tx = chainSpend(payload({ memoHash: m.memoHash }));
  const record = { hash: hex(1), memo: toB64(m.envelope), dRate: "1000000000000", stressedHf: "20000000" };
  const leg = await spendLeg(record, VAULT, m.contentKey, async () => tx, 1_001_000_000_000n);
  assert.deepEqual([leg.verified, leg.memoVerified, leg.amount, leg.recipient, leg.memo?.invoiceId, leg.interestSince], [true, true, 20_000000n, merchant, "inv-1", 20_000n]);

  const other = await encryptMemo(view.publicKey, VAULT, { ...fields, invoiceId: "forged" });
  const forged = await spendLeg({ ...record, memo: toB64(other.envelope) }, VAULT, other.contentKey, async () => tx, null);
  assert.deepEqual([forged.verified, forged.memoVerified, forged.memo], [true, false, null]);
  assert.equal((await spendLeg(record, VAULT, undefined, async () => ({ ...tx, successful: false }), null)).verified, false);

  const totals = totalsOf([leg], [{ hash: hex(2), at: 0, ledger: 1, verified: true, payer: merchant, amount: 5_000000n }], 15_000100n, 1);
  assert.deepEqual([totals.spent, totals.repaid, totals.interest], [20_000000n, 5_000000n, 100n]);
  assert.equal(totalsOf([leg], [], 1n, 2).interest, null, "no interest figure when a spend is missing");

  const csv = statementCsv({ vaultId: VAULT, spends: [{ ...leg, memo: { ...fields, merchantName: "=cmd|calc", notes: "a \"quote\"" } }], repayments: [], totals });
  assert.ok(csv.includes("\"'=cmd|calc a \"\"quote\"\"\""));
  assert.ok(csv.includes("\"-2.0000000\""));
});

test("auditor link: keys sit only in the fragment and round-trip", () => {
  const d = { v: 1 as const, vault: VAULT, exp: NOW, tx: [hex(1)] };
  const [token, fragment] = disclosurePath(d, { [hex(1)]: hex(7) }).replace("/audit/", "").split("#");
  assert.ok(fragment.startsWith("key=") && !token.includes(fragment.slice(4)));
  assert.deepEqual(readDisclosure(token, "#" + fragment), { d, keys: { [hex(1)]: hex(7) } });
  assert.equal(readDisclosure(token, ""), null);
});

// ---------- policy critic ----------
test("policy critic: approves a profitable allowlisted spend and names every broken rule", () => {
  const policy: CriticPolicy = { allowedMerchants: [merchant], maxSingleTx: 50_000000n, burstMax: 2, burstWindowSec: 600, minMarginBps: 500 };
  const ok: CriticRequest = { merchant, amount: 20_000000n, expectedRevenue: 25_000000n, estimatedCost: 2n, remaining: 200_000000n, recentSpends: [NOW - 10], now: NOW };
  assert.deepEqual(criticize(policy, ok), { approved: true, reasons: [], marginBps: 2499 });
  const bad = criticize(policy, { ...ok, merchant: source.publicKey(), amount: 60_000000n, remaining: 10n, recentSpends: [NOW - 1, NOW - 2] });
  assert.equal(bad.approved, false);
  assert.equal(bad.reasons.length, 5);
  assert.equal(criticize(policy, { ...ok, amount: 0n }).approved, false);
});

// ---------- x402 ----------
const want: PaymentRequirements = { scheme: "zk-spend", network: "stellar:testnet", amount: "20000000", asset: ASSET, payTo: merchant, maxTimeoutSeconds: 900, extra: { vaultId: VAULT, relay: "/api/relay", decimals: 7, assetCode: "USDC" } };
async function receipt(over: Partial<RelayPayload> = {}) {
  const claimSecret = hex(42);
  const m = await encryptMemo((await viewOf()).publicKey, VAULT, fields, await claimOf(claimSecret));
  const tx = chainSpend(payload({ memoHash: m.memoHash, ...over }));
  const pay: PaymentPayload = { x402Version: 2, payload: { transaction: hex(5), memo: toB64(m.envelope), claimSecret } };
  return { tx, pay };
}

test("x402: the verifier checks success, age, vault, recipient, amount, memo hash and claim secret", async () => {
  const { tx, pay } = await receipt();
  const run = async (t: ChainTx | null, p: unknown = pay) => { const v = await verifyPayment(p, want, { fetchTx: async () => t, now: () => NOW }); return v.ok ? "ok" : v.reason; };
  assert.equal(await run(tx), "ok");
  assert.equal(await run(null), "transaction not found on Testnet");
  assert.equal(await run({ ...tx, successful: false }), "transaction did not succeed");
  assert.equal(await run({ ...tx, createdAt: NOW - 901 }), "payment is too old");
  assert.equal(await run((await receipt({ recipient: source.publicKey() })).tx), "payment went to a different recipient");
  const low = payload(); low.publicInputs.amount = "19999999";
  assert.equal(await run(chainSpend(low)), "payment amount is too low");
  assert.equal(await run(chainSpend(payload({ vaultId: "CD2GQCGVZYYPWGAQ3YAQTG7WAEMYQJF4R255P3LR4LJXPO5V7D22HI56" }))), "not a zk_spend on the expected vault");
  assert.equal(await run(tx, { ...pay, payload: { ...pay.payload, claimSecret: hex(43) } }), "claim secret does not match this payment");
  assert.equal(await run(chainSpend(payload())), "memo does not match the on-chain memo_hash");
  assert.equal(await run(tx, { x402Version: 1 }), "malformed payment payload");
});

test("x402 paywall: 402 with requirements, data once, then the same payment is refused", async () => {
  const { tx, pay } = await receipt();
  const store = createStore({ file: tmp("paywall") });
  const paywall = createPaywall({ requirements: want, description: "d", fetchTx: async () => tx, claim: (h, r) => store.claimReceipt(h, r), data: async () => ({ n: 1 }), now: () => NOW });
  const get = (header?: string) => paywall(new Request("http://x/api/x402/a", { headers: header ? { "PAYMENT-SIGNATURE": header } : {} }));
  const ask = await get();
  assert.equal(ask.status, 402);
  assert.deepEqual(decodeHeader<PaymentRequired>(ask.headers.get("PAYMENT-REQUIRED")!)!.accepts, [want]);
  const paid = await get(encodeHeader(pay));
  assert.equal(paid.status, 200);
  assert.deepEqual((await paid.json()).data, { n: 1 });
  assert.ok(paid.headers.get("PAYMENT-RESPONSE"));
  const again = await get(encodeHeader(pay));
  assert.equal(again.status, 402);
  assert.equal((await again.json()).error, "this payment was already used");
});

test("store and records: replay claims hold, a database failure is not treated as unused, a wrong memo is refused", async () => {
  const file = tmp("store");
  assert.equal(await createStore({ file }).claimReceipt(hex(1), "r"), true);
  assert.equal(await createStore({ file }).claimReceipt(hex(1), "r"), false, "survives a restart");
  const reply = (status: number) => (async () => new Response("[]", { status })) as typeof fetch;
  assert.equal(await createStore({ url: "http://db", key: "k", file: tmp("missing"), fetch: reply(404) }).claimReceipt(hex(1), "r"), true, "table missing: file fallback");
  await assert.rejects(createStore({ url: "http://db", key: "k", file, fetch: reply(500) }).claimReceipt(hex(2), "r"));

  const tx = chainSpend(payload({ memoHash: hex(9) }), { via: "horizon" });
  const store = createStore({ file: tmp("records") });
  const deps = { vaultId: VAULT, store, server: {} as rpc.Server, fetchTx: async () => tx };
  const wrong = toB64(new TextEncoder().encode(JSON.stringify({ v: 1, vault: VAULT, epk: "", iv: "", ct: "" })));
  assert.equal((await registerRecord({ kind: "spend", hash: hex(1), memo: wrong }, deps)).status, 422);
  assert.equal((await registerRecord({ kind: "repay", hash: hex(1) }, deps)).status, 422);
  assert.equal((await registerRecord({ kind: "spend", hash: hex(1) }, deps)).status, 200);
  assert.equal((await store.listSpends(VAULT)).length, 1);
  // Someone registering the hash first must not stop the real memo from being stored, or the other way round.
  const row = { hash: hex(1), vaultId: VAULT, memoHash: hex(9) };
  await store.putSpend({ ...row, memo: "bWVtbw==", borrowApy: "5" });
  await store.putSpend(row);
  const [kept] = await store.listSpends(VAULT);
  assert.deepEqual([kept.memo, kept.borrowApy, (await store.listSpends(VAULT)).length], ["bWVtbw==", "5", 1]);
});

// ---------- MCP ----------
test("mcp: card and loan tools; the handlers validate input and pass exact amounts to the agent", async () => {
  const calls: unknown[] = [];
  const actions = {
    checkBudget: async () => ({ cardStatus: "active", cardRemaining: 5n, cardLimit: 10n, expiryLedger: 9, ledger: 1, vaultDebt: 0n, vaultHeadroom: 3n, effectiveSpendable: 3n }),
    zkPay: async (_: unknown, r: unknown) => { calls.push(r); return { ok: false, stage: "critic", error: "merchant is not on the allowlist" }; },
    payX402: async (_: unknown, r: unknown) => { calls.push(r); return { ok: true, data: 1, transaction: hex(1), amount: 20_000000n, paid: true }; },
    repay: async () => ({}), scan: async () => ({ vaultPool: "B" }),
    guard: async () => ({ installed: true, triggered: false, rule: { trigger_hf: 12_000000n, min_hf_after: 11_000000n, cooldown: 86_400n } }),
    move: async (r: unknown, w: string) => { calls.push({ r, w }); throw new Error("MoveGuard refused: the rule does not hold now"); },
  } as unknown as Actions;
  const config = configFrom({ SWITCH_CARD_FILE: "card.json" }, "zk");
  const server = createServer(createTools(config, actions, () => ({}) as never));
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };

  assert.deepEqual((await client.listTools()).tools.map((t) => t.name).sort(), ["switch_check_budget", "switch_exit_plan", "switch_guard_state", "switch_keeper_move", "switch_pay_x402", "switch_refinance_scan", "switch_repay_debt", "switch_zk_pay"]);
  assert.match((await call("switch_check_budget")).content[0].text, /"effectiveSpendable": "0.0000003 USDC"/);
  assert.match((await call("switch_zk_pay", { recipient: merchant, amount_usdc: "2.5", expected_revenue_usdc: "3", merchant_name: "m", category: "c", invoice_id: "i" })).content[0].text, /allowlist/);
  assert.equal((calls[0] as { amount: bigint }).amount, 25_000000n);
  assert.equal((await call("switch_zk_pay", { recipient: merchant, amount_usdc: "-1", expected_revenue_usdc: "3", merchant_name: "m", category: "c", invoice_id: "i" })).isError, true);
  assert.equal((await call("switch_pay_x402", { url: "http://example.com/x", expected_revenue_usdc: "3" })).isError, true, "plain http is refused");
  assert.match((await call("switch_pay_x402", { url: "https://example.com/x", expected_revenue_usdc: "3" })).content[0].text, /"amount": "2.0000000 USDC"/);
  const repay = await call("switch_repay_debt", { amount_usdc: "1" });
  assert.equal(repay.isError, true);
  assert.match(repay.content[0].text, /SWITCH_REVENUE_SECRET/);

  // Loan tools: no card needed. A keeper move without a keeper key, or for a classic account, never reaches the chain.
  const wallet = "C" + "A".repeat(55);
  assert.match((await call("switch_guard_state", { wallet })).content[0].text, /"moveWhenHealthBelow": "1.2000000"[\s\S]*"canMoveNow": false/);
  assert.match((await call("switch_keeper_move", { wallet })).content[0].text, /SWITCH_KEEPER_SECRET/);
  const keeper = createServer(createTools(configFrom({ SWITCH_KEEPER_SECRET: Keypair.random().secret() }, "zk"), actions));
  const kc = new Client({ name: "test", version: "1" });
  const [c1, c2] = InMemoryTransport.createLinkedPair();
  await Promise.all([keeper.connect(c1), kc.connect(c2)]);
  assert.equal((await kc.callTool({ name: "switch_keeper_move", arguments: { wallet: merchant } })).isError, true, "a G account is not a smart wallet");
  assert.match(((await kc.callTool({ name: "switch_keeper_move", arguments: { wallet } })) as { content: { text: string }[] }).content[0].text, /"refused": "MoveGuard refused: the rule does not hold now"/);
  assert.equal((calls.at(-1) as { w: string }).w, wallet);
  assert.match(((await kc.callTool({ name: "switch_check_budget", arguments: {} })) as { content: { text: string }[] }).content[0].text, /SWITCH_CARD_FILE/);
  await kc.close();
  await client.close();
});
