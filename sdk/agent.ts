// The Working-Capital Agent steps, shared by the MCP server, the proof script and the web demo: check the card's budget,
// run the Policy Critic, prove, pay through the gasless relayer, and redeem an HTTP 402 resource. An agent holds only
// the card secret: no XLM, no USDC, no sponsor key. Uses the prover, so it is not exported from sdk/index.ts.
import { rpc } from "@stellar/stellar-sdk";
import { buildCardSpend, cardStatus, reconcileCard, remainingOf, type CardFile } from "./card";
import { criticize, type CriticPolicy, type Verdict } from "./critic";
import { effectiveBorrowable } from "./blend";
import { DEFAULT_STRESS, readMarket, readRisk, stressedCapacity } from "./credit";
import { read } from "./positions";
import { loadStateTree, type Artifacts } from "./zk";
import { X402_NETWORK, X402_SCHEME, decodeHeader, encodeHeader, type PaymentPayload, type PaymentRequired, type PaymentRequirements } from "./x402";

export interface AgentEnv {
  vaultId: string; pool: string; debtAsset: string; networkPassphrase: string;
  relayUrl: string; // the /api/relay endpoint
  artifacts: Artifacts;
  server: rpc.Server;
  policy: CriticPolicy;
  loadCard: () => Promise<CardFile>;
  saveCard: (c: CardFile) => Promise<void>;
  http?: typeof fetch;
  now?: () => number; // unix seconds
  log?: (line: string) => void;
}
const http = (e: AgentEnv) => e.http ?? fetch;
const now = (e: AgentEnv) => e.now?.() ?? Math.floor(Date.now() / 1000);
const HOUR = 3600;

export interface Budget {
  cardStatus: "active" | "stale-or-revoked" | "expired";
  cardRemaining: bigint; cardLimit: bigint; expiryLedger: number; ledger: number;
  vaultDebt: bigint; vaultHeadroom: bigint; // extra USDC the vault can borrow and still pass its stress test
  effectiveSpendable: bigint;
}
export async function checkBudget(e: AgentEnv): Promise<Budget> {
  const card = await reconciled(e);
  const [root, cfg, risk] = await Promise.all([
    read<bigint>(e.vaultId, "get_active_root"),
    read<{ vault_min_stress_hf: bigint; shock_bps: bigint | number; coll_asset: string }>(e.vaultId, "get_config"),
    readRisk(e.pool, e.vaultId),
  ]);
  const debt = risk.lines.find((l) => l.asset === e.debtAsset);
  const status = cardStatus(card.card, BigInt(root.value), root.ledger);
  // A vault with no debt yet has no line for the debt asset; then only the card limit is known here and the
  // contract's own stress check still applies.
  const safe = debt
    ? stressedCapacity(risk.health, debt, { shockBps: BigInt(cfg.value.shock_bps), minHf: BigInt(cfg.value.vault_min_stress_hf) || DEFAULT_STRESS.minHf }).maxExtra
    : remainingOf(card.card);
  // the pool may lend less than the vault could safely owe (max_util)
  const headroom = effectiveBorrowable(safe, await readMarket(e.pool, String(cfg.value.coll_asset), e.debtAsset)).amount;
  const remaining = remainingOf(card.card);
  return {
    cardStatus: status, cardRemaining: remaining, cardLimit: BigInt(card.card.limit), expiryLedger: card.card.expiryLedger, ledger: root.ledger,
    vaultDebt: debt?.debt ?? 0n, vaultHeadroom: headroom,
    effectiveSpendable: status !== "active" ? 0n : remaining < headroom ? remaining : headroom,
  };
}

async function reconciled(e: AgentEnv) {
  const [card, stateTree] = await Promise.all([e.loadCard(), loadStateTree(e.vaultId)]);
  const leafCount = (await read<number>(e.vaultId, "leaf_count")).value;
  const next = reconcileCard(card, stateTree, leafCount);
  if (next !== card) await e.saveCard(next);
  return { card: next, stateTree };
}

export interface PayRequest { recipient: string; amount: bigint; expectedRevenue: bigint; merchantName: string; category: string; invoiceId: string; notes?: string }
export type PayResult =
  | { ok: true; transaction: string; verdict: Verdict; payment: PaymentPayload; memoHash: string; contentKey: string; proveMs: number; memoStored: boolean }
  | { ok: false; stage: "critic" | "card" | "relay" | "pending"; error: string; verdict?: Verdict; code?: number | null; transaction?: string };

let queue: Promise<unknown> = Promise.resolve(); // one spend at a time: each one builds on the card's previous state
export function zkPay(e: AgentEnv, r: PayRequest): Promise<PayResult> {
  const next = queue.then(() => pay(e, r));
  queue = next.catch(() => {});
  return next;
}

async function pay(e: AgentEnv, r: PayRequest): Promise<PayResult> {
  const budget = await checkBudget(e);
  const { card, stateTree } = await reconciled(e);
  // Interest for the hours the debt is expected to stay open is negligible on Testnet; count one stroop per USDC.
  const verdict = criticize(e.policy, { merchant: r.recipient, amount: r.amount, expectedRevenue: r.expectedRevenue, estimatedCost: r.amount / 10_000_000n, remaining: budget.cardRemaining, recentSpends: card.recent ?? [], now: now(e) });
  if (!verdict.approved) return { ok: false, stage: "critic", error: verdict.reasons.join("; "), verdict };
  if (budget.cardStatus !== "active") return { ok: false, stage: "card", error: `this card is ${budget.cardStatus}`, verdict };
  if ((card.pending?.length ?? 0) > 3) return { ok: false, stage: "pending", error: "several earlier spends are unconfirmed; check the vault before trying again", verdict };

  e.log?.("building the zero-knowledge proof");
  const latest = (await e.server.getLatestLedger()).sequence;
  const built = await buildCardSpend({
    card, stateTree, amount: r.amount, recipient: r.recipient, maxFinalDebt: budget.vaultDebt + r.amount + r.amount / 100n + 1_0000000n,
    minLedgerBound: Math.min(latest + 120, card.expiryLedger), networkPassphrase: e.networkPassphrase, artifacts: e.artifacts,
    memo: { merchantName: r.merchantName, category: r.category, invoiceId: r.invoiceId, notes: r.notes ?? "" },
  });
  const sent = { ...card, pending: [...(card.pending ?? []), built.note] };
  await e.saveCard(sent); // saved before sending: without this note an unconfirmed spend could lock the card

  e.log?.("sending it to the gasless relayer");
  const res = await http(e)(e.relayUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(built.payload) });
  const body = (await res.json().catch(() => ({}))) as { hash?: string; status?: string; memoStored?: boolean; error?: { code?: number | null; name?: string; message?: string } };
  if (res.status !== 200 || body.status !== "SUCCESS" || !body.hash) {
    // Refused before sending: nothing happened on chain, so forget the note. Otherwise keep it until the chain is checked.
    if (res.status !== 202 && !body.hash) await e.saveCard(card);
    if (res.status === 202) return { ok: false, stage: "pending", error: "sent but not confirmed yet", transaction: body.hash };
    return { ok: false, stage: "relay", error: `${body.error?.name ?? res.status}: ${body.error?.message ?? "the relayer refused"}`, code: body.error?.code, transaction: body.hash, verdict };
  }
  const payment: PaymentPayload = { x402Version: 2, payload: { transaction: body.hash, memo: built.payload.encryptedMemo!, claimSecret: built.claimSecret } };
  const recent = [...(sent.recent ?? []), now(e)].filter((t) => now(e) - t < HOUR);
  await e.saveCard({ ...sent, recent });
  await reconciled(e);
  return { ok: true, transaction: body.hash, verdict, payment, memoHash: built.payload.memoHash, contentKey: built.contentKey, proveMs: built.proveMs, memoStored: body.memoStored === true };
}

/** The requirements this agent accepts: a zk_spend of this vault, in this asset. */
export function chooseRequirements(body: PaymentRequired | null, e: Pick<AgentEnv, "vaultId" | "debtAsset">): PaymentRequirements | null {
  return body?.accepts?.find((a) => a.scheme === X402_SCHEME && a.network === X402_NETWORK && a.asset === e.debtAsset && a.extra?.vaultId === e.vaultId && /^\d+$/.test(a.amount)) ?? null;
}

export interface X402Request { url: string; expectedRevenue: bigint; maxAmount?: bigint; invoiceId?: string; notes?: string }
export type X402Result =
  | { ok: true; data: unknown; transaction: string | null; amount: bigint; paid: boolean; verdict?: Verdict }
  | { ok: false; stage: string; error: string; transaction?: string; verdict?: Verdict };

export async function payX402(e: AgentEnv, r: X402Request): Promise<X402Result> {
  const redeem = (p: PaymentPayload) => http(e)(r.url, { headers: { "PAYMENT-SIGNATURE": encodeHeader(p) } });
  const release = async () => {
    const c = await e.loadCard();
    if (c.unclaimed?.[r.url]) { const { [r.url]: _used, ...rest } = c.unclaimed; await e.saveCard({ ...c, unclaimed: rest }); }
  };
  const first = await http(e)(r.url);
  if (first.status !== 402) return first.ok ? { ok: true, data: await first.json(), transaction: null, amount: 0n, paid: false } : { ok: false, stage: "request", error: `the server answered ${first.status}` };
  const header = first.headers.get("PAYMENT-REQUIRED");
  const want = chooseRequirements(header ? decodeHeader<PaymentRequired>(header) : ((await first.json()) as PaymentRequired), e);
  if (!want) return { ok: false, stage: "requirements", error: "the server does not accept a zk_spend of this vault" };
  const amount = BigInt(want.amount);
  if (r.maxAmount !== undefined && amount > r.maxAmount) return { ok: false, stage: "requirements", error: "the price is above the maximum you allowed" };

  // A payment made earlier for this URL is redeemed first.
  const earlier = (await e.loadCard()).unclaimed?.[r.url];
  if (earlier) {
    const res = await redeem(earlier);
    if (res.ok) { await release(); return { ok: true, data: ((await res.json()) as { data: unknown }).data, transaction: earlier.payload.transaction, amount, paid: false }; }
    if (res.status === 402) await release(); else return { ok: false, stage: "redeem", error: `the server answered ${res.status}; try again, nothing new was paid`, transaction: earlier.payload.transaction };
  }

  const host = new URL(r.url).host;
  const paid = await zkPay(e, { recipient: want.payTo, amount, expectedRevenue: r.expectedRevenue, merchantName: host, category: "data", invoiceId: r.invoiceId ?? `x402-${now(e)}`, notes: r.notes ?? `x402 ${new URL(r.url).pathname}` });
  if (!paid.ok) return { ok: false, stage: paid.stage, error: paid.error, transaction: paid.transaction, verdict: paid.verdict };
  const c = await e.loadCard();
  await e.saveCard({ ...c, unclaimed: { ...c.unclaimed, [r.url]: paid.payment } });
  const res = await redeem(paid.payment);
  if (!res.ok) return { ok: false, stage: "redeem", error: `paid, but the server answered ${res.status}; call again to redeem the same payment`, transaction: paid.transaction, verdict: paid.verdict };
  await release();
  return { ok: true, data: ((await res.json()) as { data: unknown }).data, transaction: paid.transaction, amount, paid: true, verdict: paid.verdict };
}
