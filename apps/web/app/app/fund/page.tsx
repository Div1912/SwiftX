"use client";
// Fund & Swap hub. The Swap tab: swap one asset for another, or repay a debt with an asset you already have.
import Link from "next/link";
import { useEffect, useState } from "react";
import { swapHistory, type SwapRecord } from "../../../../../sdk/swap";
import { useApp } from "../../../lib/app-context";
import { clearSession } from "../../../lib/passkey";
import { PageHead } from "../../../lib/ui";
import RepayForm from "./RepayForm";
import SwapForm from "./SwapForm";

export default function Fund() {
  const { address } = useApp();
  const passkey = address.startsWith("C");
  // This page renders only in the browser (the app shell waits for the wallet first), so the URL is readable here.
  const [mode, setMode] = useState<"swap" | "repay">(() => (new URLSearchParams(window.location.search).get("mode") === "repay" ? "repay" : "swap"));
  const [history, setHistory] = useState<SwapRecord[] | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (passkey) return;
    let live = true;
    const read = () => swapHistory(address).then((h) => live && setHistory(h)).catch(() => live && setHistory([]));
    read();
    const later = tick ? setTimeout(read, 5000) : undefined; // Horizon lists a new swap a few seconds after it lands
    return () => { live = false; clearTimeout(later); };
  }, [address, passkey, tick]);

  return (
    <>
      <PageHead title="Fund & Swap" sub="Change XLM and USDC on Stellar's exchange, or repay a loan with the asset you already have." />
      <div className="seg" style={{ justifySelf: "start" }}>
        <button type="button" className={mode === "swap" ? "on" : ""} onClick={() => setMode("swap")}>Swap</button>
        <button type="button" className={mode === "repay" ? "on" : ""} onClick={() => setMode("repay")}>Repay with XLM or Circle USDC</button>
      </div>
      {passkey ? (
        <div className="gate">
          <h2>Swapping needs a Varial wallet</h2>
          <p>Stellar&apos;s exchange only accepts classic G… wallets, and you are signed in with a passkey wallet. Connect Varial (formerly Freighter) to swap. Your passkey wallet stays as it is, and you can still repay with USDC on the Repay page.</p>
          <div className="actions">
            <Link href="/login?choose=1" onClick={clearSession} className="btn btn-primary">Connect Varial</Link>
            <Link href="/app/repay" className="btn btn-ghost">Go to Repay</Link>
          </div>
        </div>
      ) : (
        <div className="app-grid">
          {mode === "swap" ? <SwapForm onDone={() => setTick((t) => t + 1)} /> : <RepayForm onDone={() => setTick((t) => t + 1)} />}
          <aside className="stack">
            <section className="card">
              <div className="card-head"><h2>Your recent swaps</h2></div>
              {history === null ? <div className="empty">Reading the network…</div> : history.length === 0 ? <div className="empty">No swaps from this wallet yet.</div> : history.map((h) => (
                <div key={h.hash} className="kvrow">
                  <span><b className="num">{Number(h.fromAmount).toLocaleString("en-US", { maximumFractionDigits: 4 })} {h.from} → {Number(h.toAmount).toLocaleString("en-US", { maximumFractionDigits: 4 })} {h.to}</b><span className="muted" style={{ display: "block", fontSize: 12.5 }}>{new Date(h.at).toLocaleString()}</span></span>
                  <a href={`https://stellar.expert/explorer/testnet/tx/${h.hash}`} target="_blank" rel="noreferrer">View ↗</a>
                </div>
              ))}
            </section>
          </aside>
        </div>
      )}
    </>
  );
}
