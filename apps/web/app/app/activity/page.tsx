"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import deploy from "../../../../cli/testnet.json";
import { fmt } from "../../../../../sdk/positions";
import { mergeHistory, migrationHistory, verifySaved, type HistoryItem } from "../../../../../sdk/history";
import { addActivity, loadActivity, loadRemoteActivity, tokenName, USDC, XLM, useApp, type ActivityItem } from "../../../lib/app-context";
import { PageHead } from "../../../lib/ui";

const KIND: Record<ActivityItem["kind"], string> = { open: "Borrow", repay: "Repay", switch: "Switch", pay: "Pay" };
const tx = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`;

export default function Activity() {
  const { address } = useApp();
  const [local, setLocal] = useState<ActivityItem[]>([]);
  const [hist, setHist] = useState<HistoryItem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [unverified, setUnverified] = useState<string[]>([]);

  const loadHistory = useCallback(async () => {
    setHist(null); setErr(null); setUnverified([]);
    const mine = loadActivity(address);
    setLocal(mine);
    // Merge in what the database has (other browsers and devices), and save anything only this browser knows about.
    loadRemoteActivity(address).then((remote) => {
      const known = new Set(remote.map((x) => x.hash));
      mine.filter((x) => !known.has(x.hash)).forEach((x) => addActivity(address, x));
      const byHash = new Map([...remote, ...mine].map((x) => [x.hash, x]));
      setLocal([...byHash.values()].sort((a, b) => b.at - a.at).slice(0, 50));
    });
    try {
      const routers = deploy.history.routers;
      let saved: string[] = [];
      try { const v = JSON.parse(localStorage.getItem(`switch:history:${address}`) ?? "[]"); if (Array.isArray(v)) saved = v.filter((x) => typeof x === "string"); } catch { /* none */ }
      const [events, ver] = await Promise.all([migrationHistory(routers, address), verifySaved(saved, routers, address)]);
      const seen = new Set(events.map((e) => e.hash));
      setHist(mergeHistory(events, ver.confirmed)); setUnverified(ver.unverified.filter((h) => !seen.has(h)));
    } catch (e) { setErr((e as Error).message); }
  }, [address]);
  useEffect(() => { loadHistory(); }, [loadHistory]);

  const switchHashes = new Set((hist ?? []).map((h) => h.hash));
  return (
    <>
      <PageHead title="Activity" sub="Everything confirmed on chain for this wallet." right={<button className="btn btn-ghost btn-sm" onClick={loadHistory}>Refresh</button>} />
      <div className="grid2">
        <section className="card">
          <div className="card-head"><h2>Switches</h2></div>
          {err && <div className="alert alert-warn">Could not read on-chain history: {err}</div>}
          {hist === null ? <div className="empty">{err ? "Nothing is listed until it can be confirmed on chain." : "Loading…"}</div>
            : hist.length === 0 ? <div className="empty-box"><p>No pool moves for this wallet yet.</p><Link href="/app/switch" className="btn btn-primary btn-sm">Switch pool</Link></div> : (
            <ul className="hist">
              {hist.map((h) => (
                <li key={h.hash}>
                  <div><b>{new Date(h.at).toLocaleString()}</b> <span className="muted">· ledger {h.ledger} · confirmed on chain</span></div>
                  <div className="num">Repaid {fmt(h.repay, 7)} {tokenName(USDC)} · moved {fmt(h.deposit, 7)} {tokenName(XLM)}{h.destHf !== null && <> · HF after {fmt(h.destHf, 7).slice(0, -5)}</>}</div>
                  <a href={tx(h.hash)} target="_blank" rel="noreferrer" className="mono">{h.hash.slice(0, 10)}…{h.hash.slice(-6)} ↗</a>
                </li>
              ))}
            </ul>
          )}
          {unverified.length > 0 && (
            <div className="alert alert-warn">{unverified.length} transaction{unverified.length > 1 ? "s" : ""} sent from this browser could not be confirmed by the RPC (older than its window, or not a switch). Check on Explorer:{" "}
              {unverified.map((h) => <a key={h} className="mono" href={tx(h)} target="_blank" rel="noreferrer">{h.slice(0, 8)}… </a>)}</div>
          )}
          <p className="muted" style={{ fontSize: 12, margin: "10px 0 0" }}>Only pool moves confirmed on chain: SWITCH router events, and transactions sent from here that the RPC reports as successful. The RPC keeps about 7 days.</p>
        </section>
        <section className="card">
          <div className="card-head"><h2>Pay, borrow and repay</h2></div>
          {local.filter((a) => a.kind !== "switch" || !switchHashes.has(a.hash)).length === 0 ? <div className="empty">Payments, borrows and repayments you confirm from this browser appear here.</div> : (
            <ul className="hist">
              {local.filter((a) => a.kind !== "switch" || !switchHashes.has(a.hash)).map((a) => (
                <li key={a.hash}>
                  <div><b>{KIND[a.kind]}</b> <span className="muted">· {new Date(a.at).toLocaleString()} · confirmed</span></div>
                  <div className="num">{a.note}</div>
                  <a href={tx(a.hash)} target="_blank" rel="noreferrer" className="mono">{a.hash.slice(0, 10)}…{a.hash.slice(-6)} ↗</a>
                </li>
              ))}
            </ul>
          )}
          <p className="muted" style={{ fontSize: 12, margin: "10px 0 0" }}>Kept in this browser only. Each one was confirmed on Testnet before it was saved. Older proofs: <Link href="/app/proof">Proof page</Link>.</p>
        </section>
      </div>
    </>
  );
}
