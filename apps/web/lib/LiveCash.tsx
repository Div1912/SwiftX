"use client";
import { useEffect, useState } from "react";

// Savings and cash in the earnUSDC vault and the main Blend pool on Stellar Mainnet, live from /api/cash. Until it
// loads, or if Mainnet cannot be read, it shows the dated figures below.
type Place = { id: string; saved: string; cash: string };
type Snap = { ledger: number; places: Place[] };
const DATED: Snap = { ledger: 66195224, places: [{ id: "earn", saved: "372082790000000", cash: "14897360000000" }, { id: "blend", saved: "272761380000000", cash: "34843740000000" }] };
const NAMES: Record<string, string> = { earn: "earnUSDC vault", blend: "Main Blend pool" };
const millions = (v: string) => `$${(Number(BigInt(v)) / 1e13).toFixed(1)}M`;

export function LiveCash() {
  const [s, setS] = useState<Snap | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/cash").then((r) => (r.ok ? r.json() : null)).then((j) => { if (live && Array.isArray(j?.places)) setS(j); }).catch(() => {});
    return () => { live = false; };
  }, []);
  const { ledger, places } = s ?? DATED;
  return (
    <div className="l-fee-out">
      <div className="l-mono" style={{ color: "var(--ink-2)" }}>{s ? "Live from Stellar Mainnet" : "Stellar Mainnet, Dec 26"} · ledger {ledger.toLocaleString("en-US")}</div>
      {places.filter((p) => NAMES[p.id]).map((p) => (
        <div key={p.id}>
          <div className="l-rows"><div className="r"><span>{NAMES[p.id]}: saved</span><span>{millions(p.saved)}</span></div><div className="r"><span>Cash ready to pay it out</span><span>{millions(p.cash)}</span></div></div>
          <div className="l-feebar"><i className="m-coll" style={{ width: `${Math.min(100, (Number(BigInt(p.cash)) / Number(BigInt(p.saved))) * 100)}%` }} /></div>
        </div>
      ))}
    </div>
  );
}
