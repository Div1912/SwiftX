"use client";
// What both forms on the Swap tab share: the wallet's holdings, a live quote, and signing a classic exchange transaction.
import { useCallback, useEffect, useState } from "react";
import { executeClassic, type Status } from "../../../../../sdk/tx";
import { fmt, parseUnits } from "../../../../../sdk/positions";
import { oraclePrices } from "../../../../../sdk/credit";
import deploy from "../../../../cli/testnet.json";
import { SWAP_ASSETS, readHoldings, swapOps, type Holdings, type SwapCode, type SwapMode, type SwapQuote } from "../../../../../sdk/swap";
import { varialSigner } from "../../../lib/wallet";
import type { TxState } from "../../../lib/ui";

export const trim = (v: bigint) => fmt(v, 7).replace(/0+$/, "").replace(/\.$/, "");
export const label = (c: SwapCode) => SWAP_ASSETS[c].label;

export function useHoldings(address: string, tick: number) {
  const [h, setH] = useState<Holdings | null>(null);
  const reload = useCallback(() => readHoldings(address).then(setH).catch(() => {}), [address]);
  useEffect(() => { void reload(); }, [reload, tick]);
  return { holdings: h, reload };
}

export interface LiveQuote { quote: SwapQuote | null; loading: boolean; error: string | null }
/** A fresh quote while the form is filled in: asked again after typing stops and every 15 seconds. */
export function useQuote(from: SwapCode, to: SwapCode, amountText: string, mode: SwapMode, slippageBps: number, paused: boolean): LiveQuote {
  const [s, setS] = useState<LiveQuote & { key: string }>({ quote: null, loading: false, error: null, key: "" });
  const amount = parseUnits(amountText.trim(), 7);
  const key = amount && amount > 0n && from !== to ? `from=${from}&to=${to}&amount=${fmt(amount, 7)}&mode=${mode}&slippage=${slippageBps}` : "";
  useEffect(() => {
    if (!key || paused) return;
    let live = true;
    const ask = async () => {
      try {
        const r = await fetch(`/api/swap/quote?${key}`);
        const j = await r.json();
        if (!live) return;
        if (!r.ok) setS({ quote: null, loading: false, error: j.error ?? "No quote", key });
        else setS({ quote: { ...j, sendAmount: BigInt(j.sendAmount), destAmount: BigInt(j.destAmount), limit: BigInt(j.limit) }, loading: false, error: null, key });
      } catch { if (live) setS({ quote: null, loading: false, error: "Could not reach the server.", key }); }
    };
    const wait = setTimeout(ask, 450), again = setInterval(ask, 15_000);
    return () => { live = false; clearTimeout(wait); clearInterval(again); };
  }, [key, paused]);
  if (!key) return { quote: null, loading: false, error: null };
  return s.key === key ? s : { quote: null, loading: true, error: null };
}

const IDLE: TxState = { status: null, failAt: null, err: null, receipt: null };
/** Sign and submit an exchange transaction with Varial, with the same progress states as every other action. */
export function useSwapTx(address: string) {
  const [s, setS] = useState<TxState>(IDLE);
  const running = s.status === "simulating" || s.status === "signing" || s.status === "submitted";
  async function run(q: SwapQuote, needsTrust: boolean) {
    let stage: Status = "simulating";
    setS({ ...IDLE, status: stage });
    try {
      const r = await executeClassic(swapOps(q, address, needsTrust), address, varialSigner, (st) => { stage = st; setS((p) => ({ ...p, status: st })); });
      if (r.status === "confirmed") setS({ status: "confirmed", failAt: null, err: null, receipt: r });
      else setS({ status: r.status, failAt: r.status === "rejected" ? "submitted" : "confirmed", err: r.status === "reverted" ? "The price moved past your limit." : r.error ?? "The swap did not go through.", receipt: r });
      return r;
    } catch (e) {
      setS({ status: "rejected", failAt: stage, err: (e as Error).message.split("\n")[0], receipt: null });
      return null;
    }
  }
  return { ...s, running, run, reset: () => setS(IDLE) };
}

/** USD price (7 decimals) of each swap asset the oracle knows: XLM and USDC (both test USDCs are $1 assets). */
function usePrices() {
  const [p, setP] = useState<Partial<Record<SwapCode, bigint>>>({});
  useEffect(() => {
    let live = true;
    oraclePrices(deploy.oracle.adapter, [deploy.assets.XLM, deploy.assets.USDC]).then(([xlm, usdc]) => live && setP({ ...(xlm ? { XLM: xlm } : {}), USDC: usdc ?? 1_0000000n, CUSDC: usdc ?? 1_0000000n }));
    return () => { live = false; };
  }, []);
  return p;
}
/** Percent by which the quoted trade is better (+) or worse (-) for the user than the oracle price. */
function offOracle(v: SwapQuote, px: Partial<Record<SwapCode, bigint>>): number | null {
  const a = px[v.from], b = px[v.to];
  if (!a || !b || v.sendAmount === 0n) return null;
  return Number((v.destAmount * b * 1000n) / (v.sendAmount * a) - 1000n) / 10;
}

export function QuoteBox({ q, needsTrust }: { q: LiveQuote; needsTrust: boolean }) {
  const px = usePrices();
  if (q.loading) return <p className="muted" style={{ fontSize: 13 }}>Getting a live quote…</p>;
  if (q.error) return <div className="alert alert-warn">{q.error}</div>;
  const v = q.quote;
  if (!v) return null;
  const rate = v.sendAmount > 0n ? (v.destAmount * 10_000_000n) / v.sendAmount : 0n;
  const via = v.path.map((h) => (h.code === "XLM" ? "XLM" : h.code === "USDC" ? "USDC" : h.code));
  return (
    <div className="quote">
      <div className="kvrow"><span>Route</span><b><span className="badge ok">Stellar SDEX</span> <span className="muted" style={{ fontSize: 13 }}>{via.length ? `through ${via.join(", ")}` : "direct"}</span></b></div>
      <div className="kvrow"><span>Rate</span><b className="num">1 {label(v.from)} = {fmt(rate, 7).slice(0, -2)} {label(v.to)}</b></div>
      <div className="kvrow strong"><span>{v.mode === "send" ? "You receive about" : "You pay about"}</span><b className="num">{v.mode === "send" ? `${trim(v.destAmount)} ${label(v.to)}` : `${trim(v.sendAmount)} ${label(v.from)}`}</b></div>
      <div className="kvrow"><span>{v.mode === "send" ? "Minimum received" : "Maximum paid"}</span><b className="num">{trim(v.limit)} {label(v.mode === "send" ? v.to : v.from)}</b></div>
      {(() => { const off = offOracle(v, px); return off !== null && Math.abs(off) > 20 ? <p className="muted" style={{ fontSize: 12.5 }}>Live Testnet SDEX orderbook rate, {Math.abs(off).toFixed(0)}% {off > 0 ? "better" : "worse"} for you than the oracle price.</p> : null; })()}
      {v.priceImpactBps !== null && <div className="kvrow"><span>Price impact</span><b className="num">{(v.priceImpactBps / 100).toFixed(2)}%</b></div>}
      {v.priceImpactBps !== null && v.priceImpactBps > 500 && <div className="alert alert-warn">This trade moves the price a lot. A smaller amount gets a better rate.</div>}
      {needsTrust && <p className="muted" style={{ fontSize: 13 }}>Your wallet cannot hold {label(v.to)} yet, so a trustline is added in the same signature.</p>}
    </div>
  );
}
