"use client";
import { useEffect, useState } from "react";
import deploy from "../../../../cli/testnet.json";
import { STELLAR_DOMAIN, bridgeHistory, type BridgeRecord } from "../../../../../sdk/cctp";
import { NET } from "../../../../../sdk/positions";
import { HORIZON_URL } from "../../../../../sdk/swap";
import { useApp } from "../../../lib/app-context";
import { loadTransfers, saveTransfer, type Transfer } from "../../../lib/bridge-store";
import { EVM_CHAINS, type EvmKey } from "../../../lib/evm";
import BridgeForm from "./BridgeForm";
import Tracker, { burnLink } from "./Tracker";

export default function BridgeTab() {
  const { address } = useApp();
  const [direction, setDirection] = useState<"in" | "out">(() => (new URLSearchParams(window.location.search).get("dir") === "out" ? "out" : "in"));
  const [list, setList] = useState<Transfer[]>(() => loadTransfers(address));
  const [active, setActive] = useState<Transfer | null>(() => loadTransfers(address).find((t) => !t.mintTx) ?? null);
  const [hash, setHash] = useState(""), [from, setFrom] = useState<EvmKey | "stellar">("base"), [to, setTo] = useState<EvmKey>("base");
  const [history, setHistory] = useState<BridgeRecord[] | null>(null);
  const show = (t: Transfer) => { setActive(t); setList(loadTransfers(address)); };
  useEffect(() => {
    let live = true;
    bridgeHistory(HORIZON_URL, address, deploy.cctp.stellar).then((h) => live && setHistory(h)).catch(() => live && setHistory([]));
    return () => { live = false; };
  }, [address, list, active?.mintTx]);
  const chainName = (domain: number) => EVM_CHAINS.find((c) => c.domain === domain)?.name ?? `domain ${domain}`;
  const past = (history ?? []).filter((h) => h.domain !== STELLAR_DOMAIN && !list.some((t) => t.burnTx === h.tx));
  const reopen = (h: BridgeRecord) => {
    const c = EVM_CHAINS.find((x) => x.domain === h.domain);
    if (c) setActive({ burnTx: h.tx, direction: "out", chain: c.key, at: h.at, amount: h.amount });
  };

  const out = from === "stellar";
  const valid = out ? /^[0-9a-f]{64}$/i.test(hash.trim()) : /^0x[0-9a-f]{64}$/i.test(hash.trim());
  function track() {
    const t: Transfer = { burnTx: hash.trim(), direction: out ? "out" : "in", chain: out ? to : (from as EvmKey), at: Date.now() };
    const known = loadTransfers(address).find((x) => x.burnTx.toLowerCase() === t.burnTx.toLowerCase());
    if (!known) saveTransfer(address, t);
    setHash(""); show(known ?? t);
  }

  return (
    <div className="app-grid">
      <section className="card">
        <div className="card-head"><h2>Bridge USDC with Circle CCTP</h2><span className="muted" style={{ fontSize: 13 }}>Testnet</span></div>
        <div className="seg" style={{ marginBottom: 14 }}>
          <button type="button" className={direction === "in" ? "on" : ""} onClick={() => setDirection("in")}>To Stellar</button>
          <button type="button" className={direction === "out" ? "on" : ""} onClick={() => setDirection("out")}>From Stellar</button>
        </div>
        <BridgeForm key={direction} direction={direction} onStart={show} />
      </section>
      <aside className="stack">
        <section className="card">
          <div className="card-head"><h2>Transfer progress</h2></div>
          {active ? <Tracker key={active.burnTx} transfer={active} onChange={show} /> : <div className="empty">Start a transfer and follow it here.</div>}
        </section>
        <section className="card">
          <div className="card-head"><h2>Your transfers</h2></div>
          {list.length === 0 && past.length === 0 && <div className="empty">{history ? "No bridge transfers yet." : "Reading from Stellar…"}</div>}
          {list.map((t) => (
            <div key={t.burnTx} className="kvrow">
              <span><b>{t.direction === "out" ? "From Stellar" : "To Stellar"} · {t.amount ?? "?"} USDC</b><span className="muted" style={{ display: "block", fontSize: 12.5 }}>{new Date(t.at).toLocaleString()} · in progress · <a href={burnLink(t)} target="_blank" rel="noreferrer">burn ↗</a></span></span>
              <button type="button" className="chip" onClick={() => setActive(t)}>Show</button>
            </div>
          ))}
          {past.slice(0, 8).map((h) => (
            <div key={h.tx} className="kvrow">
              <span><b>{h.direction === "out" ? `To ${chainName(h.domain)}` : `From ${chainName(h.domain)}`} · {Number(h.amount)} USDC</b><span className="muted" style={{ display: "block", fontSize: 12.5 }}>{new Date(h.at).toLocaleString()} · <a href={NET.explorer + h.tx} target="_blank" rel="noreferrer">{h.direction === "out" ? "burn" : "mint"} ↗</a></span></span>
              {h.direction === "out" && <button type="button" className="chip" onClick={() => reopen(h)}>Show</button>}
            </div>
          ))}
          <div className="field" style={{ marginTop: 14 }}><span className="field-l">Track a burn made elsewhere</span>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <span className="field-in" style={{ flex: "0 0 auto", width: "auto" }}><select value={from} onChange={(e) => setFrom(e.target.value as EvmKey | "stellar")}><option value="stellar">From Stellar</option>{EVM_CHAINS.map((c) => <option key={c.key} value={c.key}>From {c.name}</option>)}</select></span>
              {out && <span className="field-in" style={{ flex: "0 0 auto", width: "auto" }}><select value={to} onChange={(e) => setTo(e.target.value as EvmKey)}>{EVM_CHAINS.map((c) => <option key={c.key} value={c.key}>To {c.name}</option>)}</select></span>}
              <input className="font-mono !text-[13px] track-in" placeholder="Burn transaction hash" value={hash} onChange={(e) => setHash(e.target.value)} />
              <button type="button" className="btn btn-sm" disabled={!valid} onClick={track}>Track</button>
            </div>
          </div>
        </section>
      </aside>
    </div>
  );
}
