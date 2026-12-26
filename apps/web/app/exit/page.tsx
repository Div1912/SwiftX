"use client";
import Link from "next/link";
import { useState } from "react";
import { ThemeToggle } from "../../lib/ThemeToggle";
import { LiveMainnet } from "../../lib/LiveMainnet";

// Exit desk: paste a Stellar Mainnet address, see its Blend positions, which pools no longer lend, and the move
// SWITCH would make. Read only, from chain data.
type Line = { asset: string; symbol: string; amount: string; usd: string };
type Move = { to: string; toName: string; flashLoan: Line[]; healthAfter: string | null; apyNow: string | null; apyAfter: string | null; blockers: string[]; oneMove: boolean };
type Pos = { pool: string; name: string; status: string; open: boolean; debt: Line[]; collateral: Line[]; health: string | null; advice: string; move: Move | null };
type Report = { account: string; ledger: number; positions: Pos[] };

const units = (v: string) => (Number(BigInt(v)) / 1e7).toLocaleString("en-US", { maximumFractionDigits: 2 });
const dollars = (v: string) => `$${(Number(BigInt(v)) / 1e7).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const hf = (v: string | null) => (v === null ? "no debt" : (Number(BigInt(v)) / 1e7).toFixed(2));
const pct = (v: string | null) => (v === null ? "?" : `${(Number(BigInt(v)) / 1e5).toFixed(2)}%`);
const list = (l: Line[]) => l.map((x) => `${units(x.amount)} ${x.symbol} (${dollars(x.usd)})`).join(", ");

export default function Exit() {
  const [account, setAccount] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [rep, setRep] = useState<Report | null>(null);

  async function look() {
    setBusy(true); setErr(""); setRep(null);
    const r = await fetch(`/api/exit?account=${encodeURIComponent(account.trim())}`).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (!r || !r.ok) setErr(j.error ?? "Could not read Mainnet just now."); else setRep(j);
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
          <h1 style={{ margin: "0 0 6px" }}>Exit desk</h1>
          <p className="muted" style={{ margin: 0 }}>
            Most Blend pools on Stellar Mainnet no longer lend. Paste your address to see every Blend loan you hold, which pools are On Ice or Frozen,
            and what moving to the open pool would take: the flash loan, your health after and the rate before and after.
          </p>
          <p style={{ margin: "8px 0 0" }}><LiveMainnet fallback="On Dec 21, only 1 of 6 Blend V2 pools took new loans, and $93,692 of debt sat in the ones that didn't." /></p>
        </div>
        <section className="card">
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input className="num" style={{ flex: 1, minWidth: 260 }} placeholder="G... or C... Mainnet address" value={account} onChange={(e) => setAccount(e.target.value)} onKeyDown={(e) => e.key === "Enter" && look()} />
            <button className="btn btn-primary" disabled={busy || account.trim().length !== 56} onClick={look}>{busy ? "Reading Mainnet…" : "Check my loans"}</button>
          </div>
          {err && <p style={{ margin: "8px 0 0" }}>{err}</p>}
        </section>
        {rep && rep.positions.length === 0 && <section className="card"><p style={{ margin: 0 }}>This address has no Blend V2 position in the pools SWITCH reads.</p></section>}
        {rep?.positions.map((p) => (
          <section className="card" key={p.pool}>
            <div className="card-head"><h2>{p.name}</h2><span className={`badge ${p.open ? "ok" : ""}`}>{p.status}</span></div>
            <table className="cmp"><tbody>
              {p.debt.length > 0 && <tr><td>Debt</td><td>{list(p.debt)}</td></tr>}
              {p.collateral.length > 0 && <tr><td>Collateral</td><td>{list(p.collateral)}</td></tr>}
              <tr><td>Health</td><td>{hf(p.health)}</td></tr>
            </tbody></table>
            <p style={{ margin: "10px 0 0" }}>{p.advice}</p>
            {p.move && (
              <table className="cmp" style={{ marginTop: 10 }}><tbody>
                <tr><td>Move to</td><td>{p.move.toName}</td></tr>
                <tr><td>Flash loan from {p.move.toName}</td><td>{list(p.move.flashLoan)}</td></tr>
                <tr><td>Health after, with anything you already hold there</td><td>{hf(p.move.healthAfter)}</td></tr>
                <tr><td>Borrow rate now, then after</td><td>{pct(p.move.apyNow)} then {pct(p.move.apyAfter)}</td></tr>
                {p.move.blockers.map((b) => <tr key={b}><td>Blocked</td><td>{b}</td></tr>)}
              </tbody></table>
            )}
          </section>
        ))}
        {rep && <p className="muted" style={{ fontSize: 13, margin: 0 }}>Read from Stellar Mainnet at ledger {rep.ledger} with each pool&apos;s own oracle and Blend&apos;s rate model. SWITCH&apos;s contracts run on Testnet; on Mainnet they need an audit first, so this page shows the plan and sends nothing. Same data from the command line: <span className="mono">npm run switch -- exit &lt;address&gt;</span>.</p>}
      </main>
      <footer className="wrap footer">SWITCH is experimental software. It is unaudited. This page only reads public chain data.</footer>
    </>
  );
}
