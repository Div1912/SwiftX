"use client";
import Link from "next/link";
import { useState } from "react";
import { ThemeToggle } from "../../lib/ThemeToggle";

// Try it: one click runs a real SWITCH flow on Stellar Testnet from fresh accounts: a saver leaving an empty pool (the
// same code as `npm run demo:seat`) or a loan move (`npm run demo`). No wallet, no sign-in, no test funds of your own.
type Ev =
  | { kind: "step"; n: number; title: string }
  | { kind: "info"; text: string }
  | { kind: "tx"; step: string; status: string; hash: string; explorer: string; error?: string }
  | { kind: "done"; account: string; usedV3?: boolean; received?: string }
  | { kind: "error"; text: string };

type Run = "leave" | "move";

export default function Try() {
  const [which, setWhich] = useState<Run>("leave");
  const [events, setEvents] = useState<Ev[]>([]);
  const [state, setState] = useState<"idle" | "running" | "done" | "failed">("idle");
  const [started, setStarted] = useState(0);

  async function run(what: Run) {
    setWhich(what); setEvents([]); setState("running"); setStarted(Date.now());
    const r = await fetch(`/api/try?run=${what}`, { method: "POST" }).catch(() => null);
    if (!r || !r.ok || !r.body) {
      const j = r ? await r.json().catch(() => ({})) : {};
      setEvents([{ kind: "error", text: j.error ?? "Could not start the run just now." }]); setState("failed"); return;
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
  const swap = events.find((e): e is Extract<Ev, { kind: "tx" }> => e.kind === "tx" && e.step === "buyer takes the offer" && e.status === "confirmed");
  const done = events.find((e): e is Extract<Ev, { kind: "done" }> => e.kind === "done");

  return (
    <>
      <header className="wrap topbar">
        <Link href="/" className="brand"><span className="brand-mark" />SWITCH</Link>
        <div className="row"><span className="badge">Stellar Testnet · no wallet needed</span><ThemeToggle /><Link href="/proof" className="btn btn-ghost btn-sm">Proof</Link></div>
      </header>
      <main className="wrap" style={{ display: "grid", gap: 20, padding: "24px 24px 48px" }}>
        <div>
          <h1 style={{ margin: "0 0 6px" }}>Leave a pool that has no cash</h1>
          <p className="muted" style={{ margin: 0 }}>
            One click runs it for real on Stellar Testnet. A saver puts 200 USDC in a Blend pool. A big borrower takes almost all the cash.
            Blend refuses the saver&apos;s withdrawal. Then the saver signs one offer, a buyer takes it, and the saver is paid. It takes about a
            minute. The accounts&apos; keys are made on our server for this run and thrown away; Friendbot pays the test XLM.
          </p>
        </div>
        <section className="card" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <button className="btn btn-primary" disabled={state === "running"} onClick={() => run("leave")}>{state === "running" && which === "leave" ? "Running…" : "Empty the pool and leave"}</button>
          <button className="btn btn-ghost" disabled={state === "running"} onClick={() => run("move")}>{state === "running" && which === "move" ? "Moving the loan…" : "Or move a loan between pools"}</button>
          {state === "running" && started > 0 && <span className="muted">Each step waits for Stellar to confirm it.</span>}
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
        {state === "done" && swap && done && (
          <section className="card">
            <h2 style={{ margin: "0 0 6px" }}>The pool had no cash, and the saver left with {done.received?.slice(0, -5)} USDC.</h2>
            <p style={{ margin: 0 }}>
              <a href={swap.explorer} target="_blank" rel="noreferrer">Open the swap on Stellar Expert</a> to see the buyer&apos;s money go in, the saver&apos;s deposit come out
              and the discount go back to the buyer, inside one transaction.
            </p>
            <p className="muted" style={{ margin: "8px 0 0" }}>
              Same run from a terminal: <span className="mono">npm install &amp;&amp; npm run demo:seat</span>. See <Link href="/leave">how much cash is ready on Mainnet</Link>, or <Link href="/offer">make an offer with your own wallet</Link>.
            </p>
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
