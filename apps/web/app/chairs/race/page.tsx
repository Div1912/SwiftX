"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Keypair } from "@stellar/stellar-sdk";
import deploy from "../../../../cli/testnet.json";
import { ensureLoan, ledgerHashes, memoPayment, moveLoan, newAccount, pickRouter, readBestRun, stopLedger, type Run } from "../../../../../sdk/chairs";
import { ThemeToggle } from "../../../lib/ThemeToggle";
import { LedgerStrip, music, stopSound } from "../ui";

// Race a friend's recorded move: nobody else has to be online. Your round starts at the ledger your new loan opened in,
// the music stops at a ledger hash nobody can predict, you move the real loan, and your time goes on chain as a memo.
// A link with ?vs=<account> races that account's best time. Keys live in this browser and hold only test money.
const ROUTERS = [deploy.router, deploy.history.routers[1]];
const TOO_SLOW = 8000;
const sec = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
const tx = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`;
type Phase = "idle" | "setup" | "music" | "stop" | "moving" | "result" | "miss";

export default function Race() {
  const [me, setMe] = useState<Keypair | null>(null);
  const [name, setName] = useState("");
  const [vs, setVs] = useState<string | null>(null);
  const [ghost, setGhost] = useState<Run | null>(null);
  const [best, setBest] = useState<number | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [steps, setSteps] = useState<{ text: string; hash?: string }[]>([]);
  const [start, setStart] = useState(0);
  const [latest, setLatest] = useState(0);
  const [stop, setStop] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [mine, setMine] = useState<{ ms: number; hash: string; ledger: number; target: number | null } | null>(null);
  const [miss, setMiss] = useState("");
  const [err, setErr] = useState("");
  const [sound, setSound] = useState(true);
  const hashes = useRef(new Map<number, string>());
  const t0 = useRef(0), router = useRef<Promise<string> | null>(null);
  const audio = useRef<AudioContext | null>(null), beat = useRef<number | null>(null);

  useEffect(() => {
    const s = localStorage.getItem("chairs:race:me");
    const k = s ? Keypair.fromSecret(s) : null;
    setMe(k);
    setName(localStorage.getItem("chairs:race:name") ?? "");
    const b = localStorage.getItem("chairs:race:best"); setBest(b ? Number(b) : null);
    const v = new URLSearchParams(window.location.search).get("vs");
    const who = v && /^G[A-Z2-7]{55}$/.test(v) ? v : k?.publicKey() ?? null;
    setVs(v && v !== k?.publicKey() ? v : null);
    if (who) readBestRun(who, ROUTERS).then(setGhost).catch(() => {});
  }, []);

  // While the music plays, read every new ledger: the first low hash stops it.
  useEffect(() => {
    if (phase !== "music") return;
    let live = true;
    const tick = async () => {
      try {
        const l = await ledgerHashes(start + 1, hashes.current);
        if (!live) return;
        setLatest(l);
        const s = stopLedger(start, hashes.current);
        if (s !== null) { setStop(s); t0.current = performance.now(); setPhase("stop"); stopSound(audio, sound); return; }
      } catch { /* Horizon hiccup: next tick */ }
      if (live) setTimeout(tick, 1000);
    };
    tick();
    return () => { live = false; };
  }, [phase, start]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { music(sound && phase === "music", audio, beat); }, [phase, sound]);

  // The clock after the stop, and the ghost passing.
  useEffect(() => {
    if (phase !== "stop") return;
    let raf = 0;
    const loop = () => {
      const e = performance.now() - t0.current;
      setElapsed(e);
      if (e > TOO_SLOW) { setMiss("Too slow: 8 seconds went by. Pool A closed with your loan in it."); setPhase("miss"); return; }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  const rival = ghost && (!me || ghost.account !== me.publicKey()) ? ghost : null;
  const target = rival?.ms ?? best ?? ghost?.ms ?? null;

  async function play() {
    setErr(""); setMine(null); setMiss(""); setStop(null); setSteps([]); setPhase("setup");
    const display = name.trim() || "Player";
    localStorage.setItem("chairs:race:name", display);
    try {
      let k = me;
      if (!k) {
        k = Keypair.random();
        const t = await newAccount(k);
        localStorage.setItem("chairs:race:me", k.secret()); setMe(k);
        setSteps((x) => [...x, { text: "Testnet account made, with test XLM from Friendbot", hash: t.hash }]);
      }
      router.current = pickRouter(deploy);
      const loan = await ensureLoan(deploy, k);
      // The round starts where the new loan opened; with a loan already open, a 1 stroop payment to yourself marks it.
      const mark = loan ?? (await memoPayment(k, k.publicKey(), "go"));
      if (mark.status !== "confirmed") throw new Error(mark.error ?? "the round did not start");
      setSteps((x) => [...x, { text: loan ? "Your loan: 200 XLM in, 5 USDC borrowed on Pool A" : "Your loan is still on Pool A", hash: mark.hash }]);
      setStart(mark.ledger); setLatest(mark.ledger); setPhase("music");
    } catch (e) { setErr((e as Error).message.slice(0, 200)); setPhase("idle"); }
  }

  async function tap() {
    if (phase === "music") { setMiss("False start: the music was still playing. Your loan stays on Pool A for the next go."); setPhase("miss"); return; }
    if (phase !== "stop" || !me || stop === null) return;
    const ms = Math.round(performance.now() - t0.current);
    setElapsed(ms); setPhase("moving");
    try {
      const r = await moveLoan(deploy, me, await (router.current ?? pickRouter(deploy)));
      if (r.status !== "confirmed") throw new Error(r.error ?? r.status);
      setMine({ ms, hash: r.hash, ledger: r.ledger, target }); // the time it had to beat, before this run counts as your best
      setPhase("result");
      if (best === null || ms < best) { localStorage.setItem("chairs:race:best", String(ms)); setBest(ms); }
      // Post the time on chain, right after the move, so a friend's link can race it.
      memoPayment(me, me.publicKey(), `r:${ms}:${name.trim() || "Player"}`).catch(() => {});
    } catch (e) { setErr((e as Error).message.slice(0, 200)); setPhase("idle"); }
  }

  async function challenge() {
    if (!me) return;
    const url = `${window.location.origin}/chairs/race?vs=${me.publicKey()}`;
    const t = sec(best ?? mine?.ms ?? 0);
    const text = rival && mine && mine.ms < rival.ms ? `${rival.name}, I beat your ${sec(rival.ms)}: I moved my loan ${t} after the music stopped. Your turn on SWITCH` : `I moved a real loan ${t} after the music stopped. Beat me on SWITCH`;
    if (navigator.share) await navigator.share({ title: "Beat my move", text, url }).catch(() => {});
    else { await navigator.clipboard.writeText(`${text} ${url}`); setErr("Link copied. Send it to a friend."); }
  }
  function fresh() { localStorage.removeItem("chairs:race:me"); setMe(null); setErr(""); }

  const beat_ = mine && mine.target !== null ? mine.ms < mine.target : null;

  return (
    <>
      <header className="wrap topbar">
        <Link href="/chairs" className="brand"><span className="brand-mark" />SWITCH</Link>
        <div className="row"><button className="btn btn-ghost btn-sm" onClick={() => setSound((s) => !s)}>{sound ? "Sound on" : "Sound off"}</button><ThemeToggle /></div>
      </header>
      <main className="wrap" style={{ display: "grid", gap: 16, padding: "16px 16px 48px", maxWidth: 640 }}>
        <div>
          <h1 style={{ margin: "0 0 4px", fontSize: 28 }}>{rival ? `Beat ${rival.name}` : "Race the music"}</h1>
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>When the music stops, Pool A closes. Move your real loan to Pool B as fast as you can.</p>
        </div>

        {vs && !ghost && phase === "idle" && <section className="card muted">Reading your friend&apos;s time from Stellar Testnet…</section>}
        {rival && (phase === "idle" || phase === "setup" || phase === "music") && (
          <section className="card" style={{ display: "grid", gap: 4, textAlign: "center" }}>
            <span className="muted">Time to beat</span>
            <b style={{ fontSize: 36 }}>{sec(rival.ms)}</b>
            <span className="muted" style={{ fontSize: 13 }}>{rival.name} moved a real loan that fast after the music stopped. <a href={tx(rival.hash)} target="_blank" rel="noreferrer">Their move on chain</a></span>
          </section>
        )}

        {phase === "idle" && (
          <section className="card" style={{ display: "grid", gap: 8 }}>
            <input className="num" maxLength={18} placeholder="Your name, like Sunny or Max" value={name} onChange={(e) => setName(e.target.value.replace(/[^\p{L}\p{N} ]/gu, ""))} />
            <button className="btn btn-primary" style={{ fontSize: 18, padding: "14px 0" }} onClick={play}>{mine || best !== null ? "Go again" : "Play"}</button>
            <span className="muted" style={{ fontSize: 13 }}>{me ? "About 10 seconds to open a fresh loan on Pool A, then the music starts." : "About 20 seconds: a Testnet account with test XLM and a real loan on Pool A. No wallet, the key stays in this browser."}</span>
            {best !== null && <span className="muted" style={{ fontSize: 13 }}>Your best: {sec(best)}</span>}
          </section>
        )}

        {phase === "setup" && (
          <section className="card" style={{ display: "grid", gap: 6, fontSize: 14 }}>
            <b>Getting your loan ready</b>
            {steps.map((x) => <span key={x.text}>✓ {x.text}{x.hash && <> · <a href={tx(x.hash)} target="_blank" rel="noreferrer">tx</a></>}</span>)}
            <span className="muted">Working…</span>
          </section>
        )}

        {(phase === "music" || phase === "stop") && (
          <section className="card" style={{ textAlign: "center", display: "grid", gap: 10, padding: 24 }}>
            {phase === "music" ? <><div style={{ fontSize: 44 }}>♪ ♫ ♪</div><b style={{ fontSize: 22 }}>The music is playing</b><span className="muted">Do not move yet. It stops at a ledger nobody can predict.</span></>
              : <><b style={{ fontSize: 26 }}>STOP! Pool A is closing</b><b className="mono" style={{ fontSize: 40 }}>{sec(elapsed)}</b>
                {target !== null && <span className={elapsed > target ? "" : "muted"}>{elapsed > target ? `${rival ? rival.name : "Your best"} would have moved by now` : `${rival ? rival.name : "Your best"}: ${sec(target)}`}</span>}</>}
            <LedgerStrip start={start} latest={latest} hashes={hashes.current} stop={stop} />
            <button className={phase === "stop" ? "btn btn-primary" : "btn"} style={{ fontSize: 24, padding: "22px 0" }} onClick={tap}>{phase === "stop" ? "MOVE MY LOAN" : "Wait for it"}</button>
          </section>
        )}

        {phase === "moving" && (
          <section className="card" style={{ textAlign: "center", display: "grid", gap: 6, padding: 24 }}>
            <b style={{ fontSize: 22 }}>You tapped after {sec(elapsed)}</b>
            <span className="muted">Moving your loan to Pool B in one transaction…</span>
          </section>
        )}

        {phase === "miss" && (
          <section className="card" style={{ textAlign: "center", display: "grid", gap: 8, padding: 24 }}>
            <b style={{ fontSize: 22 }}>Missed</b>
            <span>{miss}</span>
            <button className="btn btn-primary" onClick={play}>Try again</button>
          </section>
        )}

        {phase === "result" && mine && stop !== null && (
          <section className="card" style={{ textAlign: "center", display: "grid", gap: 8, padding: 24 }}>
            <div style={{ fontSize: 44 }}>{beat_ === false ? "👻" : "🏁"}</div>
            <b style={{ fontSize: 26 }}>{sec(mine.ms)}{beat_ === null ? "" : beat_ ? ` beats ${rival ? rival.name : "your best"}` : ` is slower than ${rival ? rival.name : "your best"}`}</b>
            {mine.target !== null ? <span className="muted">{rival ? `${rival.name}: ${sec(mine.target)}` : `Your best before: ${sec(mine.target)}`}</span> : <span className="muted">Your first time. Now send it to a friend and see who is faster.</span>}
            <span>Your loan landed on Pool B in ledger {mine.ledger}, {mine.ledger - stop} after the one that stopped the music. <a href={tx(mine.hash)} target="_blank" rel="noreferrer">Your move on chain</a></span>
            <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
              <button className="btn btn-primary" onClick={challenge}>{rival && beat_ ? `Send your time back to ${rival.name}` : "Challenge a friend"}</button>
              <button className="btn" onClick={() => setPhase("idle")}>Go again</button>
            </div>
          </section>
        )}

        {(phase === "result" || phase === "miss") && (
          <section className="card" style={{ display: "grid", gap: 8 }}>
            <b>What you just did is SWITCH</b>
            <span style={{ fontSize: 14 }}>Your move was one real transaction: Pool B lent the repayment as a flash loan, your debt on Pool A was paid, your 200 XLM moved, and the loan reopened on Pool B. On Mainnet, borrowers in pools that stop lending have to do that by hand.</span>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Link className="btn btn-primary btn-sm" href="/login">Move a loan with your own wallet</Link>
              <Link className="btn btn-sm" href="/exit">Check a real Mainnet loan</Link>
            </div>
          </section>
        )}

        {err && <section className="card" style={{ display: "grid", gap: 6 }}><span>{err}</span>{me && /loan did not open|balance|underfunded/i.test(err) && <button className="btn btn-sm" onClick={fresh}>Start with a fresh Testnet account</button>}</section>}
        <p className="muted" style={{ fontSize: 12, margin: 0 }}>Stellar Testnet, test money only. Pools do not really close here; the move is a real SwitchRouter.migrate transaction. Your time is measured on your screen, from the stop to your tap, and posted on chain as a memo right after your move.</p>
        <p className="muted" style={{ fontSize: 13, margin: 0 }}>Playing with friends in the same room? <Link href="/chairs">Musical chairs</Link></p>
      </main>
    </>
  );
}
