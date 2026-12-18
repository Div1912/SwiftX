"use client";
// Small shared UI pieces for the /app screens. No UI library.
import { useEffect, useState, type ReactNode } from "react";
import type { xdr } from "@stellar/stellar-sdk";
import { fmt } from "../../../sdk/positions";
import { executeCall, executeOp, type Receipt, type Status } from "../../../sdk/tx";
import { freighterSigner } from "./wallet";
import { addActivity, type ActivityItem } from "./app-context";

/** 1234567890123n, 7 -> "123,456.79" (truncated, never rounded up). */
export function amt(v: bigint, decimals: number, places = 2): string {
  const [i, f = ""] = fmt(v, decimals).split(".");
  const int = i.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return places > 0 ? `${int}.${f.padEnd(places, "0").slice(0, places)}` : int;
}
/** HF text, 2 decimals, or "No debt". */
export const hfText = (v: bigint | null, places = 2) => (v === null ? "No debt" : fmt(v, 7).slice(0, fmt(v, 7).length - (7 - places)));

export type Tier = "none" | "bad" | "warn" | "ok";
export const hfTier = (v: bigint | null): Tier => (v === null ? "none" : v < 1_1000000n ? "bad" : v < 1_3000000n ? "warn" : "ok");
const TIER_LABEL: Record<Tier, string> = { none: "No debt", bad: "Liquidation risk", warn: "Watch", ok: "Healthy" };

export function HfBadge({ hf, big }: { hf: bigint | null; big?: boolean }) {
  const tier = hfTier(hf);
  const pos = hf === null ? 100 : Math.max(2, Math.min(100, Number(((hf - 1_0000000n) * 100n) / 1_0000000n)));
  const on = Math.round((pos / 100) * 24);
  return (
    <div className={`hf ${tier} ${big ? "big" : ""}`}>
      <div className="hf-cap">Health factor</div>
      <div className="hf-top"><span className="hf-num num"><CountUp value={hf} /></span><span className="hf-tag">{TIER_LABEL[tier]}</span></div>
      <Beads on={on} cells={24} />
    </div>
  );
}

/** Rounded cells that fill, like a segmented meter. */
export function Beads({ on, cells = 24 }: { on: number; cells?: number }) {
  return <div className="beads" aria-hidden="true">{Array.from({ length: cells }, (_, i) => <i key={i} className={i < on ? "on" : ""} style={{ transitionDelay: `${i * 18}ms` }} />)}</div>;
}

/** Characters roll in one after another when the value appears. */
export function Odo({ text }: { text: string }) {
  return <span className="odo" aria-label={text}>{Array.from(text).map((c, i) => <span key={i + c} aria-hidden="true" style={{ animationDelay: `${i * 35}ms` }}>{c}</span>)}</span>;
}

/** Pill tabs for switching between views of one screen. */
export function Pills({ tabs, tab, onTab }: { tabs: string[]; tab: number; onTab: (i: number) => void }) {
  return <div className="pills" role="tablist">{tabs.map((s, i) => <button key={s} role="tab" aria-selected={i === tab} onClick={() => onTab(i)}>{s}</button>)}</div>;
}

export function Stat({ label, value, unit, sub }: { label: string; value: string; unit?: string; sub?: string }) {
  return (
    <div className="stat">
      <div className="l">{label}</div>
      <div className="v num">{value} {unit && <span className="u">{unit}</span>}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}

export function Row({ k, v, strong }: { k: string; v: ReactNode; strong?: boolean }) {
  return <div className={`kvrow ${strong ? "strong" : ""}`}><span>{k}</span><b className="num">{v}</b></div>;
}

export function Details({ title = "Details", children }: { title?: string; children: ReactNode }) {
  return <details className="details"><summary>{title}</summary><div className="details-body">{children}</div></details>;
}

export function PageHead({ title, sub, right }: { title: string; sub?: string; right?: ReactNode }) {
  return (
    <div className="page-head">
      <div><h1>{title}</h1>{sub && <p className="muted">{sub}</p>}</div>
      {right}
    </div>
  );
}

export function AmountField({ label, value, onChange, unit, hint, max, onMax, disabled }: {
  label: string; value: string; onChange: (v: string) => void; unit: string; hint?: ReactNode; max?: string; onMax?: () => void; disabled?: boolean;
}) {
  return (
    <label className="field">
      <span className="field-l">{label}{max && <span className="field-max">Available {max}</span>}</span>
      <span className="field-in">
        <input className="num" inputMode="decimal" placeholder="0.00" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
        {onMax && <button type="button" className="chip" onClick={onMax} disabled={disabled}>Max</button>}
        <span className="unit">{unit}</span>
      </span>
      {hint && <span className="field-h">{hint}</span>}
    </label>
  );
}

const STEPS: Status[] = ["simulating", "signing", "submitted", "confirmed"];
const LABEL: Record<Status, string> = {
  simulating: "Simulating", signing: "Waiting for your signature", submitted: "Submitted to Testnet", confirmed: "Confirmed",
  reverted: "Reverted on chain", expired: "Expired: not included in time", rejected: "Not submitted",
};
const FAILED: Status[] = ["reverted", "expired", "rejected"];

export interface TxState { status: Status | null; failAt: Status | null; err: string | null; receipt: Receipt | null }

/** Runs one contract call through simulate -> Freighter -> submit -> confirm and records confirmed ones as activity. */
export function useTx(address: string, onConfirmed: () => void | Promise<void>) {
  const [s, setS] = useState<TxState>({ status: null, failAt: null, err: null, receipt: null });
  const running = s.status === "simulating" || s.status === "signing" || s.status === "submitted";
  async function go(exec: (onStatus: (st: Status) => void) => Promise<Receipt>, kind: ActivityItem["kind"], note: string) {
    let stage: Status = "simulating";
    setS({ status: "simulating", failAt: null, err: null, receipt: null });
    try {
      const r = await exec((st) => { stage = st; setS((p) => ({ ...p, status: st })); });
      if (r.status === "confirmed") {
        addActivity(address, { hash: r.hash, kind, at: Date.now(), note });
        setS({ status: "confirmed", failAt: null, err: null, receipt: r });
        await onConfirmed();
      } else {
        setS({ status: r.status, failAt: r.status === "rejected" ? "submitted" : "confirmed", err: r.error ?? "Transaction failed", receipt: r });
      }
      return r;
    } catch (e) {
      // Thrown before submission (simulation failed or signing cancelled): nothing was sent.
      setS({ status: "rejected", failAt: stage, err: (e as Error).message.split("\n")[0], receipt: null });
      return null;
    }
  }
  const run = (contract: string, fn: string, args: xdr.ScVal[], kind: ActivityItem["kind"], note: string, table?: Record<number, string>) =>
    go((on) => executeCall(contract, fn, args, address, freighterSigner, on, undefined, undefined, table), kind, note);
  const runOp = (op: xdr.Operation, kind: ActivityItem["kind"], note: string) => go((on) => executeOp(op, address, freighterSigner, on), kind, note);
  return { ...s, running, run, runOp, reset: () => setS({ status: null, failAt: null, err: null, receipt: null }) };
}

export function TxPanel({ tx, done }: { tx: TxState; done: string }) {
  if (!tx.status) return null;
  const failed = FAILED.includes(tx.status);
  const at = failed ? STEPS.indexOf(tx.failAt ?? "confirmed") : STEPS.indexOf(tx.status);
  return (
    <div className="txp">
      <ul className="status">
        {STEPS.map((st, idx) => {
          const failedHere = failed && idx === at;
          const cls = failedHere ? "fail" : idx < at || tx.status === "confirmed" ? "done" : idx === at ? "now" : "";
          return <li key={st} className={cls}><span className="s" />{failedHere ? LABEL[tx.status!] : LABEL[st]}</li>;
        })}
      </ul>
      {tx.err && <div className="alert alert-bad">{tx.err}{failed && " Nothing changed on chain."}</div>}
      {tx.status === "confirmed" && tx.receipt && (
        <div className="alert alert-ok">
          {done} · ledger {tx.receipt.ledger}
          {tx.receipt.fee && <> · fee {amt(tx.receipt.fee.charged, 7, 5)} XLM</>}
          <div className="mono" style={{ marginTop: 6 }}>{tx.receipt.hash}</div>
          <a href={tx.receipt.explorer} target="_blank" rel="noreferrer">View on Stellar Expert ↗</a>
        </div>
      )}
    </div>
  );
}

/** Parses a user amount; "" and bad input give null. */
export { parseUnits } from "../../../sdk/positions";


export const Skel = ({ w = "100%", h = 18, r = 10 }: { w?: string | number; h?: number; r?: number }) => <span className="skel" style={{ width: w, height: h, borderRadius: r }} />;

/** Step bar for multi-step screens. `done[i]` shows a tick; every step is clickable so nothing is locked. */
export function Stepper({ steps, tab, onTab, done }: { steps: string[]; tab: number; onTab: (i: number) => void; done: boolean[] }) {
  return (
    <ol className="stepper">
      {steps.map((s, i) => (
        <li key={s} className={`${i === tab ? "on" : ""} ${done[i] ? "done" : ""}`}>
          <button type="button" onClick={() => onTab(i)}><span className="n">{done[i] && i !== tab ? "✓" : i + 1}</span>{s}</button>
        </li>
      ))}
    </ol>
  );
}


/** Health factor counts up to its value (about 0.7 s); under reduced motion it just shows the value. */
export function CountUp({ value }: { value: bigint | null }) {
  const [shown, setShown] = useState<number | null>(null);
  useEffect(() => {
    if (value === null) { setShown(null); return; }
    const to = Number(value) / 1e7;
    if (typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setShown(to); return; }
    let raf = 0; const t0 = performance.now(), from = Math.min(1, to);
    const tick = (now: number) => { const k = Math.min(1, (now - t0) / 700); setShown(from + (to - from) * (1 - Math.pow(1 - k, 3))); if (k < 1) raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{value === null ? hfText(null) : shown === null ? hfText(value) : shown.toFixed(2)}</>;
}

/** Real token logos from CoinGecko (through our server route, so the API key stays on the server).
 *  Until they load, or if they fail, the `fallback` mark is shown. */
let logoCache: Promise<Record<string, string>> | null = null;
const loadLogos = () => (logoCache ??= fetch("/api/coin-logos").then((r): Promise<Record<string, string>> => (r.ok ? r.json() : Promise.resolve({}))).catch(() => ({} as Record<string, string>)));
export function TokenLogo({ sym, fallback }: { sym: "XLM" | "USDC"; fallback: ReactNode }) {
  const [url, setUrl] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  useEffect(() => { let live = true; loadLogos().then((m) => live && setUrl(m[sym] ?? null)); return () => { live = false; }; }, [sym]);
  if (!url || bad) return <>{fallback}</>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="tok-logo" src={url} alt={sym} onError={() => setBad(true)} />;
}
