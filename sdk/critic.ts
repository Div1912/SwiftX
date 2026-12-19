// Policy Critic: a deterministic guard an agent runs BEFORE it builds a proof. No model, no network, integers only.
// It protects the card holder's budget; the contract and circuit enforce the hard limits regardless.

export interface CriticPolicy {
  allowedMerchants: string[]; // recipient addresses the agent may pay
  maxSingleTx: bigint; // USDC stroops
  burstMax: number; // at most this many spends
  burstWindowSec: number; // within this window
  minMarginBps: number; // required (revenue - cost) / cost
}
export interface CriticRequest {
  merchant: string; amount: bigint;
  expectedRevenue: bigint; // what the job this purchase serves is expected to earn
  estimatedCost: bigint; // interest and fees on top of the amount
  remaining: bigint; // left on the card
  recentSpends: number[]; // unix seconds
  now: number;
}
export interface Verdict { approved: boolean; reasons: string[]; marginBps: number }

export function criticize(p: CriticPolicy, r: CriticRequest): Verdict {
  const reasons: string[] = [];
  const cost = r.amount + r.estimatedCost;
  const marginBps = cost > 0n ? Number(((r.expectedRevenue - cost) * 10_000n) / cost) : 0;
  if (r.amount <= 0n) reasons.push("amount must be positive");
  if (!p.allowedMerchants.includes(r.merchant)) reasons.push("merchant is not on the allowlist");
  if (r.amount > p.maxSingleTx) reasons.push("amount is above the single-transaction cap");
  if (r.amount > r.remaining) reasons.push("amount is above what is left on the card");
  if (r.recentSpends.filter((t) => r.now - t < p.burstWindowSec).length >= p.burstMax) reasons.push("too many spends in a short time");
  if (marginBps < p.minMarginBps) reasons.push(`expected margin ${marginBps} bps is below the required ${p.minMarginBps} bps`);
  return { approved: reasons.length === 0, reasons, marginBps };
}
