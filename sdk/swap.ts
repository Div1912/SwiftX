// SWITCH V6: swaps on Stellar's own exchange (SDEX offers and liquidity pools) through Horizon path finding.
// Integer stroops only. The quote is live; the minimum received / maximum sent is what the signed transaction enforces.
import { Asset, Operation, type xdr } from "@stellar/stellar-sdk";
import { USDC_CLASSIC } from "./credit";
import { fmt, parseUnits } from "./positions";

export const HORIZON_URL = "https://horizon-testnet.stellar.org";
export const CIRCLE_USDC = { code: "USDC", issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5" };
export const SRT = { code: "SRT", issuer: "GCDNJUBQSX7AJWLJACMJ7I4BC3Z47BQUTMHEICZLE6MU4KQBRYG5JY6B" };

export type SwapCode = "XLM" | "USDC" | "CUSDC" | "SRT";
/** The only assets the app swaps. "USDC" is the test USDC the Blend pools lend; "CUSDC" is Circle's. */
export const SWAP_ASSETS: Record<SwapCode, { label: string; code: string; issuer?: string }> = {
  XLM: { label: "XLM", code: "XLM" },
  USDC: { label: "USDC (Blend)", ...USDC_CLASSIC },
  CUSDC: { label: "USDC (Circle)", ...CIRCLE_USDC },
  SRT: { label: "SRT", ...SRT },
};
export const isSwapCode = (v: unknown): v is SwapCode => typeof v === "string" && Object.hasOwn(SWAP_ASSETS, v);
export const swapAsset = (c: SwapCode) => { const a = SWAP_ASSETS[c]; return a.issuer ? new Asset(a.code, a.issuer) : Asset.native(); };

export type SwapMode = "send" | "receive"; // which amount is fixed
export interface Hop { code: string; issuer?: string }
export interface SwapQuote {
  from: SwapCode; to: SwapCode; mode: SwapMode;
  sendAmount: bigint; destAmount: bigint;
  limit: bigint; // mode send: the least you accept; mode receive: the most you spend
  path: Hop[];
  priceImpactBps: number | null;
}

interface PathRecord { source_amount: string; destination_amount: string; path: { asset_type: string; asset_code?: string; asset_issuer?: string }[] }

const params = (prefix: string, c: SwapCode) => {
  const a = SWAP_ASSETS[c];
  return a.issuer ? `${prefix}_asset_type=credit_alphanum4&${prefix}_asset_code=${a.code}&${prefix}_asset_issuer=${a.issuer}` : `${prefix}_asset_type=native`;
};
const listed = (c: SwapCode) => { const a = SWAP_ASSETS[c]; return a.issuer ? `${a.code}:${a.issuer}` : "native"; };

async function paths(from: SwapCode, to: SwapCode, amount: bigint, mode: SwapMode, f: typeof fetch): Promise<PathRecord[]> {
  const url = mode === "send"
    ? `${HORIZON_URL}/paths/strict-send?${params("source", from)}&source_amount=${fmt(amount, 7)}&destination_assets=${encodeURIComponent(listed(to))}`
    : `${HORIZON_URL}/paths/strict-receive?${params("destination", to)}&destination_amount=${fmt(amount, 7)}&source_assets=${encodeURIComponent(listed(from))}`;
  const r = await f(url, { headers: { accept: "application/json" } });
  if (!r.ok) throw new Error("The exchange did not answer. Try again in a moment.");
  return ((await r.json()) as { _embedded?: { records?: PathRecord[] } })._embedded?.records ?? [];
}
const units = (s: string) => parseUnits(s, 7) ?? 0n;
const best = (list: PathRecord[], mode: SwapMode) => list.reduce<PathRecord | null>((b, r) =>
  !b ? r : mode === "send" ? (units(r.destination_amount) > units(b.destination_amount) ? r : b) : units(r.source_amount) < units(b.source_amount) ? r : b, null);

/** Slippage limit: rounds against the user's favour never, so the signed bound is at most the quoted tolerance. */
export const slippageLimit = (mode: SwapMode, send: bigint, dest: bigint, bps: number) =>
  mode === "send" ? (dest * BigInt(10_000 - bps)) / 10_000n : (send * BigInt(10_000 + bps) + 9_999n) / 10_000n;

/** null when no route exists for this pair and size. */
export async function quoteSwap(i: { from: SwapCode; to: SwapCode; amount: bigint; mode: SwapMode; slippageBps: number }, f: typeof fetch = fetch): Promise<SwapQuote | null> {
  const r = best(await paths(i.from, i.to, i.amount, i.mode, f), i.mode);
  if (!r) return null;
  const sendAmount = units(r.source_amount), destAmount = units(r.destination_amount);
  // Price impact: compare with the rate for a thousandth of the size.
  let priceImpactBps: number | null = null;
  const small = i.amount / 1000n;
  if (small >= 1000n) {
    const s = best(await paths(i.from, i.to, small, i.mode, f).catch(() => []), i.mode);
    const sSend = s ? units(s.source_amount) : 0n, sDest = s ? units(s.destination_amount) : 0n;
    if (sSend > 0n && sDest > 0n && sendAmount > 0n) {
      const kept = Number((destAmount * sSend * 10_000n) / (sendAmount * sDest));
      priceImpactBps = Math.max(0, 10_000 - kept);
    }
  }
  return {
    from: i.from, to: i.to, mode: i.mode, sendAmount, destAmount, priceImpactBps,
    limit: slippageLimit(i.mode, sendAmount, destAmount, i.slippageBps),
    path: r.path.map((h) => (h.asset_type === "native" ? { code: "XLM" } : { code: h.asset_code!, issuer: h.asset_issuer! })),
  };
}

/** The signed operations: a trustline first when the wallet cannot hold the bought asset yet, then the swap to itself. */
export function swapOps(q: SwapQuote, account: string, needsTrust: boolean): xdr.Operation[] {
  const sendAsset = swapAsset(q.from), destAsset = swapAsset(q.to);
  const path = q.path.map((h) => (h.issuer ? new Asset(h.code, h.issuer) : Asset.native()));
  const swap = q.mode === "send"
    ? Operation.pathPaymentStrictSend({ sendAsset, sendAmount: fmt(q.sendAmount, 7), destination: account, destAsset, destMin: fmt(q.limit, 7), path })
    : Operation.pathPaymentStrictReceive({ sendAsset, sendMax: fmt(q.limit, 7), destination: account, destAsset, destAmount: fmt(q.destAmount, 7), path });
  return needsTrust && !destAsset.isNative() ? [Operation.changeTrust({ asset: destAsset }), swap] : [swap];
}

export interface Holdings { balances: Partial<Record<SwapCode, bigint>>; spendableXlm: bigint }
/** What a G wallet holds of the swap assets. A missing key means it has no trustline for that asset. */
export async function readHoldings(account: string, f: typeof fetch = fetch): Promise<Holdings> {
  const r = await f(`${HORIZON_URL}/accounts/${account}`);
  if (r.status === 404) return { balances: {}, spendableXlm: 0n };
  if (!r.ok) throw new Error("Could not read your balances.");
  const a = (await r.json()) as { subentry_count: number; num_sponsoring?: number; num_sponsored?: number; balances: { asset_type: string; asset_code?: string; asset_issuer?: string; balance: string; selling_liabilities?: string }[] };
  const balances: Holdings["balances"] = {};
  let spendableXlm = 0n;
  for (const b of a.balances) {
    const code = (Object.keys(SWAP_ASSETS) as SwapCode[]).find((c) => (b.asset_type === "native" ? c === "XLM" : SWAP_ASSETS[c].code === b.asset_code && SWAP_ASSETS[c].issuer === b.asset_issuer));
    if (!code) continue;
    balances[code] = units(b.balance);
    if (code === "XLM") {
      // Minimum balance is 0.5 XLM per reserve entry; keep 1 XLM more for fees and one new trustline.
      const reserve = BigInt(2 + a.subentry_count + (a.num_sponsoring ?? 0) - (a.num_sponsored ?? 0)) * 5_000_000n;
      const free = units(b.balance) - units(b.selling_liabilities ?? "0") - reserve - 10_000_000n;
      spendableXlm = free > 0n ? free : 0n;
    }
  }
  return { balances, spendableXlm };
}

export interface SwapRecord { hash: string; at: string; fromAmount: string; from: string; toAmount: string; to: string }
/** This wallet's recent swaps (path payments to itself), newest first, straight from the chain. */
export async function swapHistory(account: string, f: typeof fetch = fetch): Promise<SwapRecord[]> {
  const r = await f(`${HORIZON_URL}/accounts/${account}/payments?order=desc&limit=100`);
  if (!r.ok) return [];
  type Op = { type: string; from?: string; to?: string; transaction_hash: string; created_at: string; amount: string; source_amount?: string; asset_type: string; asset_code?: string; asset_issuer?: string; source_asset_type?: string; source_asset_code?: string; source_asset_issuer?: string };
  const name = (type?: string, code?: string, issuer?: string) => (type === "native" ? "XLM" : Object.values(SWAP_ASSETS).find((x) => x.code === code && x.issuer === issuer)?.label ?? code ?? "?");
  return (((await r.json()) as { _embedded: { records: Op[] } })._embedded.records)
    .filter((o) => o.type.startsWith("path_payment") && o.from === account && o.to === account)
    .slice(0, 10)
    .map((o) => ({ hash: o.transaction_hash, at: o.created_at, fromAmount: o.source_amount ?? "", from: name(o.source_asset_type, o.source_asset_code, o.source_asset_issuer), toAmount: o.amount, to: name(o.asset_type, o.asset_code, o.asset_issuer) }));
}
