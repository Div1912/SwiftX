"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ThemeToggle } from "../../lib/ThemeToggle";

// Can you leave today? Live from Stellar Mainnet: how much is saved in each place and how much cash is there to pay it
// out, then the same for one address. Read only.
type Place = { id: string; name: string; place: string; saved: string; cash: string };
type Snap = { ledger: number; at: string; places: Place[] };
type Mine = { id: string; name: string; saved: string; payable: string };

const dollars = (v: string) => `$${(Number(BigInt(v)) / 1e7).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const share = (p: Place) => (BigInt(p.saved) > 0n ? Math.min(100, Number((BigInt(p.cash) * 1000n) / BigInt(p.saved)) / 10) : 100);

export default function Leave() {
  const [snap, setSnap] = useState<Snap | null>(null);
  const [snapErr, setSnapErr] = useState("");
  const [account, setAccount] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [mine, setMine] = useState<Mine[] | null>(null);

  useEffect(() => {
    let live = true;
    fetch("/api/cash").then(async (r) => { const j = await r.json(); if (!live) return; if (r.ok) setSnap(j); else setSnapErr(j.error); })
      .catch(() => { if (live) setSnapErr("Could not read Mainnet just now."); });
    return () => { live = false; };
  }, []);

  async function look() {
    setBusy(true); setErr(""); setMine(null);
    const r = await fetch(`/api/cash?account=${encodeURIComponent(account.trim())}`).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (!r || !r.ok) setErr(j.error ?? "Could not read Mainnet just now."); else setMine(j.savings);
    setBusy(false);
  }

  return (
    <>
      <header className="wrap topbar">
        <Link href="/" className="brand"><span className="brand-mark" />SWITCH</Link>
        <div className="row"><span className="badge">Reads Mainnet · sends nothing</span><ThemeToggle /><Link href="/proof" className="btn btn-ghost btn-sm">Proof</Link></div>
      </header>
      <main className="wrap" style={{ display: "grid", gap: 20, padding: "24px 24px 48px" }}>
        <div>
          <h1 style={{ margin: "0 0 6px" }}>Can you leave today?</h1>
          <p className="muted" style={{ margin: 0 }}>
            A lending pool or vault lends your savings out and keeps only some cash. When more people want to leave than the cash can pay,
            the rest wait. This is what is ready right now in four big places for USDC savings on Stellar.
          </p>
        </div>
        <section className="card">
          <div className="card-head"><h2>Savings and cash on Mainnet</h2>{snap && <span className="badge">Ledger {snap.ledger.toLocaleString("en-US")}</span>}</div>
          {snapErr && <p style={{ margin: 0 }}>{snapErr}</p>}
          {!snap && !snapErr && <p className="muted" style={{ margin: 0 }}>Reading Mainnet…</p>}
          {snap && (
            <div style={{ overflowX: "auto" }}>
              <table className="cmp wide">
                <thead><tr><th>Where</th><th>Saved</th><th>Cash ready</th><th>Part that could leave now</th></tr></thead>
                <tbody>{snap.places.map((p) => (
                  <tr key={p.id}>
                    <td><a href={`https://stellar.expert/explorer/public/contract/${p.place}`} target="_blank" rel="noreferrer">{p.name}</a></td>
                    <td>{dollars(p.saved)}</td><td>{dollars(p.cash)}</td><td>{share(p)}%</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
          <p className="muted" style={{ fontSize: 13, margin: "10px 0 0" }}>The last two keep their money inside the Blend pool, so all three share the same cash.</p>
        </section>
        <section className="card">
          <h2 style={{ margin: "0 0 10px" }}>Check your own savings</h2>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input className="num" style={{ flex: 1, minWidth: 260 }} placeholder="G... or C... Mainnet address" value={account} onChange={(e) => setAccount(e.target.value)} onKeyDown={(e) => e.key === "Enter" && look()} />
            <button className="btn btn-primary" disabled={busy || account.trim().length !== 56} onClick={look}>{busy ? "Reading Mainnet…" : "Can I leave?"}</button>
          </div>
          {err && <p style={{ margin: "8px 0 0" }}>{err}</p>}
          {mine && mine.length === 0 && <p style={{ margin: "10px 0 0" }}>This address has no savings in the places listed here.</p>}
          {mine?.map((m) => {
            const all = BigInt(m.payable) >= BigInt(m.saved);
            return <p key={m.id} style={{ margin: "10px 0 0" }}><span className={`badge ${all ? "ok" : ""}`}>{all ? "Yes" : "Not all of it"}</span> {m.name}: you hold {dollars(m.saved)} and could take out {dollars(m.payable)} now.</p>;
          })}
        </section>
        <section className="card">
          <h2 style={{ margin: "0 0 6px" }}>When the answer is no</h2>
          <p style={{ margin: 0 }}>
            SWITCH lets you hand your savings to someone who wants to save. You sign one offer. The discount starts at zero and rises until a
            buyer takes it. The buyer&apos;s money goes to you, the savings go to the buyer, and the pool pays nothing. It runs on Testnet today: <span className="mono">npm run demo:seat</span> shows
            Blend refusing a withdrawal and the saver leaving anyway.
          </p>
        </section>
      </main>
      <footer className="wrap footer">SWITCH is experimental software. It is unaudited. This page only reads public chain data.</footer>
    </>
  );
}
