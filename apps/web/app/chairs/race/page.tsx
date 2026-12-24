"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Keypair } from "@stellar/stellar-sdk";
import deploy from "../../../../cli/testnet.json";
import { ensureLoan, ledgerHashes, memoPayment, moveLoan, newAccount, pickRouter, readBestRun, stopLedger, type Run } from "../../../../../sdk/chairs";
import { music, stopSound } from "../ui";
import { Stage, type StageMode } from "../stage";
import { shareCard } from "../card";

// Race a friend's recorded move: nobody else has to be online. Your round starts at the ledger your new Testnet loan
// opened in, the music stops at a ledger hash nobody can predict, you jump (move the real loan to Pool B), and your
// time goes on chain as a memo. A link with ?vs=<account> races that account's best time.
const ROUTERS = [deploy.router, deploy.history.routers[1]];
const TOO_SLOW = 8000;
const sec = (ms: number) => `${(ms / 1000).toFixed(2)}s`;
const tx = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`;
type Phase = "idle" | "setup" | "music" | "stop" | "moving" | "result" | "miss";

export default function Race() {
  const [me, setMe] = useState<Keypair | null>(null);
  const [name, setName] = useState("");
  const [ghost, setGhost] = useState<Run | null>(null);
  const [loadingGhost, setLoadingGhost] = useState(false);
  const [best, setBest] = useState<number | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [setupStep, setSetupStep] = useState(0);
  const [start, setStart] = useState(0);
  const [latest, setLatest] = useState(0);
  const [stop, setStop] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [mine, setMine] = useState<{ ms: number; target: number | null; hash?: string; ledger?: number } | null>(null);
  const [miss, setMiss] = useState<"early" | "slow" | "">("");
  const [err, setErr] = useState("");
  const [sound, setSound] = useState(true);
  const [how, setHow] = useState(false);
  const [card, setCard] = useState<Blob | null>(null);
  const [cardUrl, setCardUrl] = useState("");
  const [warm, setWarm] = useState<{ on: boolean; at: number; last: number | null }>({ on: false, at: 0, last: null }); // a warm up while the loan opens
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
    if (who) { setLoadingGhost(who !== k?.publicKey()); readBestRun(who, ROUTERS).then(setGhost).catch(() => {}).finally(() => setLoadingGhost(false)); }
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

  // The clock after the stop.
  useEffect(() => {
    if (phase !== "stop") return;
    let raf = 0;
    const loop = () => {
      const e = performance.now() - t0.current;
      setElapsed(e);
      if (e > TOO_SLOW) { setMiss("slow"); setPhase("miss"); return; }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  // Warm up while the account and loan are made: "TAP!" flashes at random, and you see your reaction.
  useEffect(() => {
    if (phase !== "setup") { setWarm({ on: false, at: 0, last: null }); return; }
    let id = 0;
    const arm = () => { id = window.setTimeout(() => { setWarm((w) => ({ ...w, on: true, at: performance.now() })); try { navigator.vibrate?.(40); } catch { /* */ } }, 1200 + Math.random() * 2300); };
    if (!warm.on) arm();
    return () => clearTimeout(id);
  }, [phase, warm.on]);
  function warmTap() {
    if (!warm.on) return;
    setWarm({ on: false, at: 0, last: Math.round(performance.now() - warm.at) });
  }

  const rival = ghost && (!me || ghost.account !== me.publicKey()) ? ghost : null;
  const target = rival?.ms ?? best ?? ghost?.ms ?? null;

  async function play() {
    audio.current ??= new AudioContext(); // phones only allow sound that starts from a tap
    setErr(""); setMine(null); setMiss(""); setCard(null); setCardUrl(""); setStop(null); setElapsed(0); setSetupStep(0); setPhase("setup");
    const display = name.trim() || "Player";
    localStorage.setItem("chairs:race:name", display);
    try {
      let k = me;
      if (!k) {
        k = Keypair.random();
        await newAccount(k);
        localStorage.setItem("chairs:race:me", k.secret()); setMe(k);
      }
      setSetupStep(1);
      router.current = pickRouter(deploy);
      const loan = await ensureLoan(deploy, k);
      // The round starts where the new loan opened; with a loan already open, a 1 stroop payment to yourself marks it.
      const mark = loan ?? (await memoPayment(k, k.publicKey(), "go"));
      if (mark.status !== "confirmed") throw new Error(mark.error ?? "the round did not start");
      setSetupStep(2);
      setStart(mark.ledger); setLatest(mark.ledger); setPhase("music");
    } catch (e) { setErr((e as Error).message.slice(0, 160)); setPhase("idle"); }
  }

  async function tap() {
    if (phase === "music") { setMiss("early"); setPhase("miss"); try { navigator.vibrate?.(300); } catch { /* not a phone */ } return; }
    if (phase !== "stop" || !me || stop === null) return;
    const ms = Math.round(performance.now() - t0.current);
    setElapsed(ms); setMine({ ms, target }); setPhase("moving");
    if (best === null || ms < best) { localStorage.setItem("chairs:race:best", String(ms)); setBest(ms); }
    try {
      const r = await moveLoan(deploy, me, await (router.current ?? pickRouter(deploy)));
      if (r.status !== "confirmed") throw new Error(r.error ?? r.status);
      setMine({ ms, target, hash: r.hash, ledger: r.ledger });
      setPhase("result");
      shareCard({ ms, name: name.trim() || "Player", rival: rival ? { name: rival.name, ms: rival.ms } : null }).then((b) => { setCard(b); setCardUrl(URL.createObjectURL(b)); }).catch(() => {});
      // Post the time on chain, right after the move, so a friend's link can race it.
      memoPayment(me, me.publicKey(), `r:${ms}:${name.trim() || "Player"}`).catch(() => {});
    } catch (e) { setErr((e as Error).message.slice(0, 160)); setPhase("idle"); }
  }

  async function challenge() {
    if (!me) return;
    const url = `${window.location.origin}/chairs/race?vs=${me.publicKey()}`;
    const t = sec(best ?? mine?.ms ?? 0);
    const text = rival && mine && mine.ms < rival.ms ? `${rival.name}, I beat your ${sec(rival.ms)}. I jumped my loan in ${t}. Your turn` : `I jumped my loan out of a breaking pool in ${t}. Beat me`;
    const file = card ? new File([card], "my-jump.png", { type: "image/png" }) : null;
    if (file && navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], text: `${text} ${url}` }).catch(() => {});
    else if (navigator.share) await navigator.share({ title: "Beat my jump", text, url }).catch(() => {});
    else { await navigator.clipboard.writeText(`${text} ${url}`); setErr("Link copied. Hold the picture to save it."); }
  }
  function fresh() { localStorage.removeItem("chairs:race:me"); setMe(null); setErr(""); }

  const won = mine && mine.target !== null ? mine.ms < mine.target : null;
  const ghostJumped = target !== null && (phase === "stop" ? elapsed >= target : phase === "moving" || phase === "result" || (phase === "miss" && miss === "slow"));
  const mode: StageMode = phase === "idle" ? "idle" : phase === "setup" ? (setupStep >= 1 ? "drop" : "idle") : phase === "music" ? "dance" : phase === "stop" ? "crack"
    : phase === "moving" || phase === "result" ? "jumped" : miss === "early" ? "fell" : "sunk";
  const label = phase === "music" ? "Don't jump yet" : phase === "stop" ? "JUMP!" : phase === "miss" ? (miss === "early" ? "Too early!" : "Pool A broke") : undefined;

  return (
    <main className="g-page">
      <style>{PAGE_CSS}</style>
      <div className="g-top">
        <Link href="/chairs" className="g-back">‹</Link>
        <b>{rival ? `Beat ${rival.name}` : "Jump!"}</b>
        <button className="g-icon" onClick={() => setSound((s) => !s)} aria-label="sound">{sound ? "🔊" : "🔇"}</button>
      </div>

      <div className="g-scores">
        {rival ? <span className="g-pill ghost">👻 {rival.name} {sec(rival.ms)}</span> : loadingGhost ? <span className="g-pill">👻 …</span> : null}
        {best !== null && <span className="g-pill">Best {sec(best)}</span>}
      </div>

      <div onPointerDown={phase === "music" || phase === "stop" ? tap : phase === "setup" ? warmTap : undefined} style={{ touchAction: "manipulation" }}>
        <Stage mode={mode} flash={phase === "setup" ? (warm.on ? "TAP!" : warm.last !== null ? sec(warm.last) : undefined) : undefined} ghost={target !== null && phase !== "idle"} ghostJumped={ghostJumped} label={label}
          dice={phase === "music" || phase === "stop" ? { start, latest, hashes: hashes.current, stop } : undefined} />
      </div>

      <div className="g-big">
        {phase === "stop" && <span className="g-timer">{sec(elapsed)}</span>}
        {(phase === "moving" || phase === "result") && mine && <span className={`g-timer ${won === false ? "lose" : "win"}`}>{sec(mine.ms)}</span>}
        {phase === "setup" && <span className="g-sub">Warm up: tap the screen when it says TAP<br /><small style={{ opacity: .6 }}>{["Making your coin", "Putting your loan on Pool A", "Ready"][setupStep]}…</small></span>}
        {phase === "music" && <span className="g-sub">Jump the moment the music stops</span>}
        {phase === "idle" && <span className="g-sub">Pool A is about to break. Your loan has to jump.</span>}
      </div>

      {phase === "idle" && (
        <div className="g-controls">
          <input className="g-name" maxLength={14} placeholder="Your name" value={name} onChange={(e) => setName(e.target.value.replace(/[^\p{L}\p{N} ]/gu, ""))} />
          <button className="g-go" onClick={play}>{best !== null ? "PLAY AGAIN" : "PLAY"}</button>
        </div>
      )}
      {phase === "setup" && <div className="g-controls"><div className="g-bar"><i style={{ width: `${[25, 70, 100][setupStep]}%` }} /></div></div>}
      {(phase === "music" || phase === "stop") && (
        <div className="g-controls"><button className={`g-go jump${phase === "stop" ? " live" : ""}`} onPointerDown={tap}>{phase === "stop" ? "JUMP" : "WAIT…"}</button></div>
      )}
      {phase === "moving" && <div className="g-controls"><span className="g-chain">Landing on chain…</span></div>}

      {phase === "result" && mine && (
        <div className="g-controls">
          <div className={`g-verdict ${won === false ? "lose" : "win"}`}>{won === null ? "NICE JUMP" : won ? (rival ? `YOU BEAT ${rival.name.toUpperCase()}` : "NEW BEST") : (rival ? `${rival.name.toUpperCase()} WINS` : "SO CLOSE")}</div>
          {mine.target !== null && <div className="g-vs"><span>You {sec(mine.ms)}</span><span>{rival ? rival.name : "Best"} {sec(mine.target)}</span></div>}
          <button className="g-go" onClick={challenge}>{rival && won ? `SEND IT BACK TO ${rival.name.toUpperCase()}` : "CHALLENGE A FRIEND"}</button>
          <button className="g-ghostbtn" onClick={play}>Play again</button>
          {cardUrl && <img className="g-card" src={cardUrl} alt={`My jump: ${sec(mine.ms)}`} />}
          {mine.hash && <a className="g-chain" href={tx(mine.hash)} target="_blank" rel="noreferrer">✓ Real loan moved on Stellar · ledger {mine.ledger}</a>}
        </div>
      )}
      {phase === "miss" && (
        <div className="g-controls">
          <div className="g-verdict lose">{miss === "early" ? "FALSE START" : "TOO SLOW"}</div>
          <button className="g-go" onClick={play}>TRY AGAIN</button>
        </div>
      )}

      {err && <div className="g-err">{err}{me && /loan did not open|balance|underfunded/i.test(err) && <button className="g-ghostbtn" onClick={fresh}>Fresh coin</button>}</div>}

      <button className="g-how" onClick={() => setHow((h) => !h)}>{how ? "Close" : "How this works"}</button>
      {how && (
        <div className="g-howbox">
          <p>Your coin is a real Blend loan on Stellar Testnet: 200 test XLM in, 5 USDC borrowed on Pool A. No wallet, the key stays in this browser.</p>
          <p>Every ledger rolls a number from its hash (0 to 255). The first one under 100 stops the music, so nobody can know when.</p>
          <p>The jump is SWITCH: one transaction where Pool B lends the repayment as a flash loan, Pool A is paid, the XLM moves and the loan reopens on Pool B. On Mainnet, borrowers stuck in pools that stop lending do this by hand.</p>
          <p>Your time is measured on your screen and posted on chain right after your move. Testnet pools do not really break.</p>
          <p><Link href="/login">Move your own loan</Link> · <Link href="/exit">Check a Mainnet loan</Link> · <Link href="/chairs">Play in a room with friends</Link></p>
        </div>
      )}
    </main>
  );
}

const PAGE_CSS = `
.g-page{min-height:100dvh;max-width:520px;margin:0 auto;padding:10px 14px 28px;display:flex;flex-direction:column;gap:12px;background:#0c0a22;color:#fff;font-family:system-ui,-apple-system,sans-serif}
body:has(.g-page){background:#0c0a22}
.g-top{display:flex;align-items:center;justify-content:space-between;font-size:18px}
.g-back,.g-icon{width:40px;height:40px;border-radius:12px;display:grid;place-items:center;background:#ffffff14;color:#fff;font-size:22px;text-decoration:none;border:0}
.g-scores{display:flex;gap:8px;justify-content:center;min-height:30px}
.g-pill{padding:6px 12px;border-radius:999px;background:#ffffff14;font:700 14px ui-monospace,monospace}
.g-pill.ghost{background:#8a97d833;color:#d6ddff}
.g-big{min-height:74px;display:grid;place-items:center;text-align:center}
.g-timer{font:900 64px/1 ui-monospace,monospace;letter-spacing:-2px;animation:g-in .2s}
.g-timer.win{color:#7ef0c0;text-shadow:0 0 24px #1fae7a}.g-timer.lose{color:#ff8a8a}
.g-sub{color:#c9c5ff;font-size:17px}
.g-controls{display:flex;flex-direction:column;gap:10px;align-items:stretch}
.g-name{height:48px;border-radius:14px;border:2px solid #ffffff22;background:#ffffff0d;color:#fff;font-size:18px;text-align:center;outline:none}
.g-go{height:72px;border-radius:20px;border:0;background:linear-gradient(#ffe066,#ffb703);color:#2a1a00;font:900 26px system-ui;letter-spacing:1px;box-shadow:0 8px 0 #b37400;cursor:pointer}
.g-go:active{transform:translateY(6px);box-shadow:0 2px 0 #b37400}
.g-go.jump{height:110px;font-size:34px;background:#ffffff14;color:#ffffff66;box-shadow:0 8px 0 #0006}
.g-go.jump.live{background:linear-gradient(#ff7a90,#ff2d55);color:#fff;box-shadow:0 8px 0 #9e0c2b;animation:g-pulse .35s infinite alternate}
.g-ghostbtn{height:48px;border-radius:14px;border:2px solid #ffffff2a;background:transparent;color:#fff;font:700 17px system-ui}
.g-bar{height:14px;border-radius:999px;background:#ffffff14;overflow:hidden}.g-bar i{display:block;height:100%;background:linear-gradient(90deg,#ffe066,#7ef0c0);transition:width 1.5s}
.g-verdict{text-align:center;font:900 30px system-ui;letter-spacing:1px;animation:g-in .3s}
.g-verdict.win{color:#ffe066}.g-verdict.lose{color:#ff8a8a}
.g-vs{display:flex;justify-content:space-between;padding:10px 14px;border-radius:14px;background:#ffffff0f;font:700 16px ui-monospace,monospace}
.g-card{width:46%;align-self:center;border-radius:16px;box-shadow:0 10px 30px #0008;transform:rotate(-3deg)}
.g-chain{text-align:center;color:#9be7c4;font-size:14px;text-decoration:none}
.g-err{padding:10px 12px;border-radius:12px;background:#ff4d6d22;color:#ffc2cc;font-size:14px;display:grid;gap:8px}
.g-how{margin-top:auto;background:none;border:0;color:#8f8ac0;font-size:13px;text-decoration:underline}
.g-howbox{font-size:13px;color:#c9c5ff;line-height:1.45;background:#ffffff0a;border-radius:14px;padding:4px 14px}
.g-howbox a{color:#ffe066}
@keyframes g-pulse{to{transform:scale(1.03)}}
@keyframes g-in{from{transform:scale(.6);opacity:0}}
`;
