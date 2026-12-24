"use client";
import Link from "next/link";
import { useState } from "react";
import { ThemeToggle } from "../../lib/ThemeToggle";

// Try it: one click runs a real SWITCH loan move on Stellar Testnet from a fresh account (the same code as
// `npm run demo`). No wallet, no sign-in, no test funds of your own. Every step links to Stellar Expert.
type Ev =
  | { kind: "step"; n: number; title: string }
  | { kind: "info"; text: string }
  | { kind: "tx"; step: string; status: string; hash: string; explorer: string; error?: string }
  | { kind: "done"; account: string; usedV3: boolean }
  | { kind: "error"; text: string };

export default function Try() {
  const [events, setEvents] = useState<Ev[]>([]);
  const [state, setState] = useState<"idle" | "running" | "done" | "failed">("idle");
  const [started, setStarted] = useState(0);

  async function run() {
    setEvents([]); setState("running"); setStarted(Date.now());
    const r = await fetch("/api/try", { method: "POST" }).catch(() => null);
    if (!r || !r.ok || !r.body) {
      const j = r ? await r.json().catch(() => ({})) : {};
      setEvents([{ kind: "error", text: j.error ?? "Could not start the move just now." }]); setState("failed"); return;
    }
    const reader = r.body.getReader(), dec = new TextDecoder();
    let buf = "", end: "done" | "failed" = "failed";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n"); buf = lines.pop() ?? "";
      for (const l of lines) {
        if (!l.trim()) continue;
        const e = JSON.parse(l) as Ev;
        if (e.kind === "done") end = "done";
        setEvents((v) => [...v, e]);
      }
    }
    setState(end);
  }

  const move = events.find((e): e is Extract<Ev, { kind: "tx" }> => e.kind === "tx" && e.step.startsWith("move loan") && e.status === "confirmed");
  const done = events.find((e): e is Extract<Ev, { kind: "done" }> => e.kind === "done");

  return (
    <>
      <header className="wrap topbar">
        <Link href="/" className="brand"><span className="brand-mark" />SWITCH</Link>
        <div className="row"><span className="badge">Stellar Testnet · no wallet needed</span><ThemeToggle /><Link href="/proof" className="btn btn-ghost btn-sm">Proof</Link></div>
      </header>
      <main className="wrap" style={{ display: "grid", gap: 20, padding: "24px 24px 48px" }}>
        <div>
          <h1 style={{ margin: "0 0 6px" }}>Move a real Blend loan now</h1>
          <p className="muted" style={{ margin: 0 }}>
            One click makes a fresh Testnet account, opens a Blend loan on Pool A (200 XLM in, 5 USDC out), checks the route and moves the
            whole loan to Pool B in one transaction, with a flash loan from Pool B. It takes about 20 seconds. The account&apos;s key is made
            on our server for this run and thrown away; Friendbot pays the test XLM.
          </p>
        </div>
        <section className="card">
          <button className="btn btn-primary" disabled={state === "running"} onClick={run}>{state === "running" ? "Moving the loan…" : state === "idle" ? "Run a real loan move" : "Run it again"}</button>
          {state === "running" && started > 0 && <span className="muted" style={{ marginLeft: 12 }}>Each step waits for Stellar to confirm it.</span>}
        </section>
        {events.length > 0 && (
          <section className="card" style={{ display: "grid", gap: 6 }}>
            {events.map((e, i) =>
              e.kind === "step" ? <h3 key={i} style={{ margin: "10px 0 0" }}>{e.n}. {e.title}</h3>
              : e.kind === "info" ? <p key={i} className="muted mono" style={{ margin: 0, fontSize: 13 }}>{e.text}</p>
              : e.kind === "tx" ? <p key={i} style={{ margin: 0 }}><span className={`badge ${e.status === "confirmed" ? "ok" : ""}`}>{e.status}</span> {e.step}: <a href={e.explorer} target="_blank" rel="noreferrer" className="mono">{e.hash.slice(0, 10)}…</a>{e.error ? ` ${e.error}` : ""}</p>
              : e.kind === "error" ? <p key={i} style={{ margin: 0 }}>Stopped: {e.text}</p>
              : null)}
          </section>
        )}
        {state === "done" && move && done && (
          <section className="card">
            <h2 style={{ margin: "0 0 6px" }}>The loan moved from Pool A to Pool B in one transaction.</h2>
            <p style={{ margin: 0 }}>
              <a href={move.explorer} target="_blank" rel="noreferrer">Open the move on Stellar Expert</a> to see the flash loan, the repay on Pool A,
              the collateral moving and the new loan on Pool B inside one transaction.
              {done.usedV3 ? " PriceGuard had no fresh price from two feeds just now, so this run used router v3, which checks Pool B against Reflector only." : ""}
            </p>
            <p className="muted" style={{ margin: "8px 0 0" }}>
              Same run from a terminal: <span className="mono">npm install &amp;&amp; npm run demo</span>. With your own loan, sign in and use <Link href="/app/switch">Switch</Link>. Holding a Blend loan on Mainnet? Check it on the <Link href="/exit">Exit desk</Link>. Or race your friends to move first in <Link href="/chairs">musical chairs</Link>.
            </p>
          </section>
        )}
      </main>
      <footer className="wrap footer">SWITCH is experimental software on Stellar Testnet. It is unaudited. Moves run here show up in the app&apos;s live move counter.</footer>
    </>
  );
}
