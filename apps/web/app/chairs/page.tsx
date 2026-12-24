"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Keypair } from "@stellar/stellar-sdk";
import { FRIENDBOT } from "../../../../sdk/chairs";
import { ThemeToggle } from "../../lib/ThemeToggle";

// Musical chairs with real Blend loans: race the music alone and challenge a friend, or start a room and play together.
export default function Chairs() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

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
    <>
      <header className="wrap topbar">
        <Link href="/" className="brand"><span className="brand-mark" />SWITCH</Link>
        <div className="row"><span className="badge">Stellar Testnet · no wallet needed</span><ThemeToggle /></div>
      </header>
      <main className="wrap" style={{ display: "grid", gap: 20, padding: "24px 24px 48px", maxWidth: 720 }}>
        <div>
          <h1 style={{ margin: "0 0 6px" }}>Musical chairs, with real loans</h1>
          <p className="muted" style={{ margin: 0 }}>
            Everyone gets a real Blend loan on Pool A. When the music stops, Pool A closes, and you have one signature to move your whole
            loan to Pool B. The chain decides who moved first. The last one out loses a chair. Last player standing wins.
          </p>
        </div>
        <section className="card" style={{ display: "grid", gap: 10 }}>
          <Link className="btn btn-primary" href="/chairs/race" style={{ fontSize: 18, padding: "14px 0", textAlign: "center" }}>Play now, on your own</Link>
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>Race the music, then send your time to a friend to beat. Nobody else has to be online.</p>
          <button className="btn" disabled={busy} onClick={create}>{busy ? "Making the room…" : "Start a room with friends"}</button>
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>Everyone plays at once, and the last to move loses a chair. Bots can fill the seats. It all runs on Stellar Testnet with test money, made for you on the spot.</p>
          {err && <p style={{ margin: 0 }}>{err}</p>}
        </section>
        <section className="card" style={{ display: "grid", gap: 6, fontSize: 14 }}>
          <b>How the chain runs the game</b>
          <span className="muted">The room is a Testnet account. Joining is a payment to it with your name in the memo, and so is the start of each round.</span>
          <span className="muted">The music stops at a ledger nobody can predict: the first one, a few ledgers in, whose hash starts low.</span>
          <span className="muted">Each move is SwitchRouter.migrate: a flash loan from Pool B repays Pool A, the collateral moves, and the loan reopens on Pool B. The ledger order of those moves is the ranking.</span>
          <span className="muted">Pools on Testnet do not really close; that part is the game. The moves are real and open on Stellar Expert.</span>
        </section>
      </main>
    </>
  );
}
