"use client";
import { useState } from "react";
import { parseUnits } from "../../../../../sdk/positions";
import { SWAP_ASSETS, isSwapCode, type SwapCode } from "../../../../../sdk/swap";
import { useApp } from "../../../lib/app-context";
import { AmountField, TxPanel } from "../../../lib/ui";
import { QuoteBox, label, trim, useHoldings, useQuote, useSwapTx } from "./shared";

const CODES = Object.keys(SWAP_ASSETS) as SwapCode[];
const fromUrl = (name: string, fallback: SwapCode) => { const v = new URLSearchParams(window.location.search).get(name); return isSwapCode(v) ? v : fallback; };

export default function SwapForm({ onDone }: { onDone: () => void }) {
  const { address, load } = useApp();
  const [from, setFrom] = useState<SwapCode>(() => fromUrl("from", "XLM")), [to, setTo] = useState<SwapCode>(() => fromUrl("to", "USDC"));
  const [text, setText] = useState(""), [slip, setSlip] = useState(50);
  const [tick, setTick] = useState(0);
  const { holdings } = useHoldings(address, tick);
  const tx = useSwapTx(address);
  const q = useQuote(from, to, text, "send", slip, tx.running);

  const have = from === "XLM" ? holdings?.spendableXlm : holdings?.balances[from] ?? 0n;
  const needsTrust = !!holdings && to !== "XLM" && holdings.balances[to] === undefined;
  const amount = parseUnits(text.trim(), 7);
  const tooMuch = !!holdings && !!amount && amount > (have ?? 0n);
  const ready = !!q.quote && !!holdings && !!amount && !tooMuch && !tx.running;

  const pick = (side: "from" | "to", c: SwapCode) => {
    tx.reset();
    if (side === "from") { if (c === to) setTo(from); setFrom(c); } else { if (c === from) setFrom(to); setTo(c); }
  };
  async function swap() {
    if (!q.quote) return;
    const r = await tx.run(q.quote, needsTrust);
    if (r?.status === "confirmed") { setText(""); setTick((t) => t + 1); onDone(); await load(); }
  }

  return (
    <section className="card">
      <div className="card-head"><h2>Swap</h2><span className="muted" style={{ fontSize: 13 }}>Stellar&apos;s own exchange</span></div>
      <div className="swap-pair">
        <label className="field"><span className="field-l">From</span>
          <span className="field-in"><select value={from} onChange={(e) => pick("from", e.target.value as SwapCode)} disabled={tx.running}>{CODES.map((c) => <option key={c} value={c}>{label(c)}</option>)}</select></span></label>
        <button type="button" className="chip swap-flip" aria-label="Swap direction" disabled={tx.running} onClick={() => { tx.reset(); setFrom(to); setTo(from); }}>⇄</button>
        <label className="field"><span className="field-l">To</span>
          <span className="field-in"><select value={to} onChange={(e) => pick("to", e.target.value as SwapCode)} disabled={tx.running}>{CODES.map((c) => <option key={c} value={c}>{label(c)}</option>)}</select></span></label>
      </div>
      <AmountField label="Amount to swap" unit={from === "CUSDC" ? "USDC" : from} value={text} onChange={(v) => { setText(v); tx.reset(); }}
        max={holdings ? `${trim(have ?? 0n)} ${label(from)}` : undefined} onMax={() => have !== undefined && setText(trim(have))} disabled={tx.running} />
      <div className="field"><span className="field-l">Slippage limit</span>
        <div className="seg">{[50, 100, 200].map((b) => <button key={b} type="button" className={slip === b ? "on" : ""} onClick={() => { setSlip(b); tx.reset(); }} disabled={tx.running}>{b / 100}%</button>)}</div></div>
      <QuoteBox q={q} needsTrust={needsTrust} />
      {tooMuch && <div className="alert alert-bad">You can swap at most {trim(have ?? 0n)} {label(from)}.</div>}
      <button className="btn btn-accent wide" onClick={swap} disabled={!ready}>{tx.running ? "Working…" : "Swap with Varial"}</button>
      <TxPanel tx={tx} done="Swap confirmed" />
    </section>
  );
}
