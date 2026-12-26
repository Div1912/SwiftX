"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Keypair } from "@stellar/stellar-sdk";
import { FRIENDBOT } from "../../../../sdk/chairs";
import { PAGE_CSS, Stage } from "./stage";

// The game's start screen: jump alone and challenge a friend, or open a party room and play together.
export default function Chairs() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [how, setHow] = useState(false);

  async function create() {
    setBusy(true); setErr("");
    try {
      const room = Keypair.random();
      const r = await fetch(`${FRIENDBOT}/?addr=${room.publicKey()}`);
      if (!r.ok) throw new Error(`Friendbot answered ${r.status}. Try again in a minute.`);
      localStorage.setItem(`chairs:${room.publicKey()}:room`, room.secret());
      router.push(`/chairs/${room.publicKey()}`);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  return (
    <main className="g-page">
      <style>{PAGE_CSS + START_CSS}</style>
      <div className="g-top"><Link href="/" className="g-back">‹</Link><b>SWITCH</b><span style={{ width: 40 }} /></div>
      <h1 className="s-title">JUMP!</h1>
      <p className="s-sub">Pool A is about to break. Get your loan out before it does.</p>
      <Stage mode="dance" ghost ghostJumped={false} />
      <div className="g-controls">
        <Link className="g-go s-link" href="/chairs/race">PLAY</Link>
        <button className="g-ghostbtn" disabled={busy} onClick={create}>{busy ? "Opening a room…" : "🎉 Party room with friends"}</button>
        {err && <div className="g-err">{err}</div>}
      </div>
      <div className="s-tags"><span>No wallet</span><span>Real loan on Stellar</span><span>30 seconds</span></div>
      <button className="g-how" onClick={() => setHow((h) => !h)}>{how ? "Close" : "How this works"}</button>
      {how && (
        <div className="g-howbox">
          <p>Your coin is a real Blend loan on Stellar Testnet. Every ledger rolls a number from its hash, and the first one under 100 stops the music, so nobody knows when.</p>
          <p>The jump is SWITCH: one transaction that moves the whole loan from Pool A to Pool B with a flash loan. Solo, your time goes on chain and a friend races it from your link. In a party room, the chain ranks everyone&apos;s moves and the slowest loses a chair.</p>
          <p>Testnet pools do not really break. <Link href="/exit">Check a real Mainnet loan</Link></p>
        </div>
      )}
    </main>
  );
}

const START_CSS = `
.s-title{margin:8px 0 0;text-align:center;font:900 64px/1 system-ui;letter-spacing:2px;color:#ffe066;text-shadow:0 6px 0 #b37400,0 0 40px #ffb70388}
.s-sub{margin:0;text-align:center;color:#c9c5ff;font-size:17px}
.s-link{display:grid;place-items:center;text-decoration:none}
.s-tags{display:flex;gap:8px;justify-content:center;flex-wrap:wrap}
.s-tags span{padding:6px 12px;border-radius:999px;background:#ffffff10;color:#c9c5ff;font-size:13px}
`;
