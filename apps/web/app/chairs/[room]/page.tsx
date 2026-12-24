"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Keypair } from "@stellar/stellar-sdk";
import deploy from "../../../../cli/testnet.json";
import { getPosition } from "../../../../../sdk/positions";
import {
  ROUND_LEDGERS, STOP_AFTER, STOP_BYTE, ensureLoan, judge, ledgerHashes, memoPayment, moveLoan, movesOf, newAccount, pickRouter, readRoom, stopLedger,
  type Move, type Room, type RoundResult,
} from "../../../../../sdk/chairs";
import { ThemeToggle } from "../../../lib/ThemeToggle";

// One musical chairs room. Everything the screen shows is read from Stellar Testnet (Horizon and the RPC), so every
// player's screen agrees: see sdk/chairs.ts for the rules. Keys for this browser's player and bots live in
// localStorage and hold only test money.
const ROUTERS = [deploy.router, deploy.history.routers[1]];
const BOT_NAMES = ["Asha", "Ravi", "Mei", "Tomas", "Zara", "Kofi"];
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
type Phase =
  | { kind: "lobby"; alive: string[]; played: number }
  | { kind: "music"; n: number; start: number; active: string[]; alive: string[] }
  | { kind: "move"; n: number; start: number; stop: number; active: string[]; alive: string[]; result: RoundResult }
  | { kind: "won"; winner: string; played: number };
type Done = { n: number; start: number; stop: number; result: RoundResult };

function useStored(key: string) {
  const [v, setV] = useState<string | null>(null);
  useEffect(() => { setV(localStorage.getItem(key)); }, [key]);
  const set = (x: string) => { localStorage.setItem(key, x); setV(x); };
  return [v, set] as const;
}

function music(on: boolean, ctx: React.MutableRefObject<AudioContext | null>, timer: React.MutableRefObject<number | null>) {
  if (!on) { if (timer.current) clearInterval(timer.current); timer.current = null; return; }
  if (timer.current) return;
  ctx.current ??= new AudioContext();
  const lead = [523, 659, 784, 659, 587, 698, 880, 698], bass = [131, 131, 147, 147, 175, 175, 196, 196];
  let i = 0;
  const note = (c: AudioContext, f: number, type: OscillatorType, vol: number, len: number) => {
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.value = f;
    g.gain.setValueAtTime(vol, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + len);
    o.connect(g).connect(c.destination); o.start(); o.stop(c.currentTime + len + 0.02);
  };
  timer.current = window.setInterval(() => {
    const c = ctx.current!;
    note(c, lead[i % lead.length], "triangle", 0.07, 0.2);
    if (i % 2 === 0) note(c, bass[(i / 2) % bass.length], "square", 0.03, 0.3);
    i++;
  }, 240);
}

/** A falling "record scratch" when the music stops, and a buzz on phones. */
function stopSound(ctx: React.MutableRefObject<AudioContext | null>, sound: boolean) {
  try { navigator.vibrate?.([120, 60, 120]); } catch { /* not a phone */ }
  if (!sound) return;
  ctx.current ??= new AudioContext();
  const c = ctx.current, o = c.createOscillator(), g = c.createGain();
  o.type = "sawtooth"; o.frequency.setValueAtTime(900, c.currentTime); o.frequency.exponentialRampToValueAtTime(60, c.currentTime + 0.45);
  g.gain.setValueAtTime(0.12, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.5);
  o.connect(g).connect(c.destination); o.start(); o.stop(c.currentTime + 0.55);
}

/** The ledgers since the round started, each with the hash byte that decides whether the music stops. */
function LedgerStrip({ start, latest, hashes, stop }: { start: number; latest: number; hashes: Map<number, string>; stop: number | null }) {
  const rows: { seq: number; byte: number; verdict: string; tone: string }[] = [];
  for (let l = start + 1; l <= Math.min(latest, stop ?? latest); l++) {
    const h = hashes.get(l); if (!h) continue;
    const byte = parseInt(h.slice(0, 2), 16);
    if (l <= start + STOP_AFTER) rows.push({ seq: l, byte, verdict: "warm up", tone: "muted" });
    else if (byte < STOP_BYTE) rows.push({ seq: l, byte, verdict: `under ${STOP_BYTE}: STOP`, tone: "stop" });
    else rows.push({ seq: l, byte, verdict: "keep playing", tone: "play" });
  }
  const shown = rows.slice(-5);
  return (
    <div style={{ display: "grid", gap: 4, textAlign: "left", fontSize: 13 }}>
      <span className="muted">Every Stellar ledger rolls the dice: its hash starts with a number from 0 to 255, and under {STOP_BYTE} stops the music.</span>
      {shown.map((r) => (
        <div key={r.seq} className="mono" style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "6px 10px", borderRadius: 10, background: r.tone === "stop" ? "rgba(226,78,88,.15)" : "var(--surface-2, rgba(127,127,127,.08))", fontWeight: r.tone === "stop" ? 700 : 400 }}>
          <span>…{String(r.seq).slice(-4)}</span><span>{r.byte}</span><span>{r.verdict}</span>
        </div>
      ))}
      {stop === null && <div className="mono muted" style={{ padding: "6px 10px" }}>…{String(latest + 1).slice(-4)} rolling…</div>}
    </div>
  );
}

export default function RoomPage() {
  const room = String(useParams<{ room: string }>().room);
  const [roomSecret] = useStored(`chairs:${room}:room`);
  const [mySecret, setMySecret] = useStored(`chairs:${room}:me`);
  const [botsRaw, setBotsRaw] = useStored(`chairs:${room}:bots`);
  const bots = useMemo(() => (botsRaw ? (JSON.parse(botsRaw) as string[]).map((s) => Keypair.fromSecret(s)) : []), [botsRaw]);
  const me = useMemo(() => (mySecret ? Keypair.fromSecret(mySecret) : null), [mySecret]);
  const mine = useMemo(() => [...(me ? [me] : []), ...bots], [me, bots]);

  const [state, setState] = useState<Room | null>(null);
  const [latest, setLatest] = useState(0);
  const hashes = useRef(new Map<number, string>());
  const [moves, setMoves] = useState<Record<string, Move[]>>({});
  const [ready, setReady] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<Record<string, string>>({});
  const [steps, setSteps] = useState<{ text: string; hash?: string }[]>([]); // this browser's player joining
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const [sound, setSound] = useState(true);
  const [tick, setTick] = useState(0);
  const [early, setEarly] = useState(0); // taps on the button while the music plays: nothing is sent
  const routerFor = useRef(new Map<number, Promise<string>>());
  const botsMoved = useRef(new Set<string>());
  const audio = useRef<AudioContext | null>(null), beat = useRef<number | null>(null), lastKind = useRef("");

  const say = (acct: string, s: string) => setBusy((b) => ({ ...b, [acct]: s }));

  // Poll the room, the ledgers and the moves. Every screen reads the same chain data.
  useEffect(() => {
    let live = true;
    const run = async () => {
      try {
        const r = await readRoom(room);
        if (!live) return;
        setState(r);
        const last = r.rounds[r.rounds.length - 1];
        const from = last ? last.ledger + 1 : 0;
        let l = latest;
        if (from) { for (const rd of r.rounds) if (!hashes.current.has(rd.ledger + 3)) await ledgerHashes(rd.ledger + 1, hashes.current); l = await ledgerHashes(from, hashes.current); }
        if (!live) return;
        setLatest(l);
        if (last) {
          const got: Record<string, Move[]> = {};
          await Promise.all(r.players.map(async (p) => { got[p.account] = await movesOf(p.account, r.rounds[0].ledger, ROUTERS).catch(() => []); }));
          if (live) setMoves(got);
        }
      } catch { /* Horizon hiccup: try again on the next tick */ }
      if (live) setTimeout(() => setTick((t) => t + 1), 2000);
    };
    run();
    return () => { live = false; };
  }, [room, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  // The game so far, from the chain data above.
  const { phase, done, wins } = useMemo((): { phase: Phase | null; done: Done[]; wins: Record<string, number> } => {
    if (!state) return { phase: null, done: [], wins: {} };
    const wins: Record<string, number> = {};
    const games = [0, ...[...state.games].sort((a, b) => a - b)];
    // Each game runs from one "new:" marker to the next; only the last one can still be going.
    for (let g = 0; g < games.length; g++) {
      const from = games[g], to = games[g + 1] ?? Infinity, last = g === games.length - 1;
      let alive = state.players.map((p) => p.account);
      const done: Done[] = [];
      let live: Phase | null = null;
      for (const rd of state.rounds.filter((r) => r.ledger > from && r.ledger < to).sort((a, b) => a.n - b.n)) {
        const active = alive.filter((a) => (state.players.find((p) => p.account === a)?.at ?? Infinity) < rd.ledger);
        if (active.length < 2) continue;
        const stop = stopLedger(rd.ledger, hashes.current);
        if (stop === null) { live = { kind: "music", n: rd.n, start: rd.ledger, active, alive }; break; }
        const ms = Object.values(moves).flat().filter((m) => m.ledger > rd.ledger && m.ledger <= stop + ROUND_LEDGERS);
        const result = judge(active, stop, ms, latest);
        if (!result.closed) { live = { kind: "move", n: rd.n, start: rd.ledger, stop, active, alive, result }; break; }
        done.push({ n: rd.n, start: rd.ledger, stop, result });
        alive = alive.filter((a) => !result.out.includes(a));
      }
      const won = !live && done.length > 0 && alive.length === 1;
      if (won) wins[alive[0]] = (wins[alive[0]] ?? 0) + 1;
      if (last) return { phase: live ?? (won ? { kind: "won", winner: alive[0], played: done.length } : { kind: "lobby", alive, played: done.length }), done, wins };
    }
    return { phase: null, done: [], wins };
  }, [state, moves, latest]);

  const nameOf = (a: string) => state?.players.find((p) => p.account === a)?.name ?? short(a);
  const isMine = (a: string) => mine.some((k) => k.publicKey() === a);
  const nextN = (state?.rounds.reduce((m, r) => Math.max(m, r.n), 0) ?? 0) + 1;

  // Between rounds: make sure every one of this browser's players who is still in has a loan on Pool A.
  useEffect(() => {
    if (phase?.kind !== "lobby") return;
    setReady({}); // everyone who moved needs a new loan on Pool A: nobody is ready until the chain says so
    for (const k of mine) {
      const a = k.publicKey();
      if (!phase.alive.includes(a) || busy[a]) continue;
      getPosition(deploy.pools.A, a).then((p) => {
        const has = p.lines.some((l) => l.debt > 0n);
        setReady((r) => ({ ...r, [a]: has }));
        if (!has) { say(a, "Opening a new loan on Pool A"); ensureLoan(deploy, k).then(() => setReady((r) => ({ ...r, [a]: true }))).catch((e) => setErr((e as Error).message)).finally(() => say(a, "")); }
      }).catch(() => {});
    }
    for (const a of phase.alive) if (!isMine(a)) getPosition(deploy.pools.A, a).then((p) => setReady((r) => ({ ...r, [a]: p.lines.some((l) => l.debt > 0n) }))).catch(() => {});
  }, [phase?.kind, phase && "played" in phase ? phase.played : 0, state?.players.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Music while it plays; the router for the round is picked as it starts, so the move is ready when it stops.
  useEffect(() => {
    music(sound && phase?.kind === "music", audio, beat);
    if (phase?.kind !== "music") setEarly(0);
    if (phase?.kind === "move" && lastKind.current === "music") stopSound(audio, sound);
    lastKind.current = phase?.kind ?? "";
    if ((phase?.kind === "music" || phase?.kind === "move") && !routerFor.current.has(phase.n)) routerFor.current.set(phase.n, pickRouter(deploy));
  }, [phase?.kind, sound]); // eslint-disable-line react-hooks/exhaustive-deps

  const move = useCallback(async (k: Keypair, n: number) => {
    const a = k.publicKey();
    say(a, "Moving the loan");
    try {
      const r = await moveLoan(deploy, k, await (routerFor.current.get(n) ?? pickRouter(deploy)));
      if (r.status !== "confirmed") setErr(`${nameOf(a)}: ${r.error ?? r.status}`);
    } catch (e) { setErr(`${nameOf(a)}: ${(e as Error).message.slice(0, 160)}`); }
    say(a, "");
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps

  // Bots play from this browser: each moves once per round after a human sized pause.
  useEffect(() => {
    if (phase?.kind !== "move") return;
    for (const b of bots) {
      const a = b.publicKey(), key = `${phase.n}:${a}`;
      if (!phase.active.includes(a) || botsMoved.current.has(key)) continue;
      botsMoved.current.add(key);
      setTimeout(() => move(b, phase.n), 600 + Math.random() * 3400);
    }
  }, [phase?.kind, phase && "n" in phase ? phase.n : 0]); // eslint-disable-line react-hooks/exhaustive-deps

  async function seat(display: string, bot: boolean) {
    const k = Keypair.random(), a = k.publicKey();
    if (bot) setBotsRaw(JSON.stringify([...bots.map((b) => b.secret()), k.secret()])); else setMySecret(k.secret());
    const step = (text: string, hash?: string) => { if (!bot) setSteps((x) => [...x, { text, hash }]); };
    try {
      say(a, "Making a Testnet account"); const t = await newAccount(k); step("Testnet account made, with test XLM from Friendbot", t.hash);
      say(a, "Opening a loan on Pool A"); const l = await ensureLoan(deploy, k); step("Your loan: 200 XLM in, 5 USDC borrowed on Pool A", l?.hash);
      say(a, "Taking a seat"); const r = await memoPayment(k, room, `j:${display}`);
      if (r.status !== "confirmed") throw new Error(r.error ?? "joining did not confirm");
      step("Seat taken: your name is in the room's memo", r.hash);
      setReady((x) => ({ ...x, [a]: true }));
    } catch (e) { setErr((e as Error).message); }
    say(a, "");
  }
  async function start() {
    if (!roomSecret) return;
    setErr("");
    const r = await memoPayment(Keypair.fromSecret(roomSecret), room, `go:${nextN}`).catch((e) => ({ status: "rejected", error: (e as Error).message }));
    if (r.status !== "confirmed") setErr(r.error ?? "the round did not start");
  }
  async function rematch() {
    if (!roomSecret) return;
    const r = await memoPayment(Keypair.fromSecret(roomSecret), room, `new:${(state?.games.length ?? 0) + 1}`).catch((e) => ({ status: "rejected", error: (e as Error).message }));
    if (r.status !== "confirmed") setErr(r.error ?? "a new game did not start");
  }
  async function share() {
    const url = window.location.href;
    if (navigator.share) await navigator.share({ title: "Musical chairs with real loans", text: "Join my SWITCH room: move your loan before the music stops", url }).catch(() => {});
    else { await navigator.clipboard.writeText(url); setErr("Link copied."); }
  }

  const joined = !!me && !!state?.players.some((p) => p.account === me.publicKey());
  const alive = phase && "alive" in phase ? phase.alive : [];
  const result = phase?.kind === "move" ? phase.result : null;
  const myMove = (a: string) => result?.order.findIndex((m) => m.player === a) ?? -1;
  const allReady = alive.length >= 2 && alive.every((a) => ready[a]);
  const imIn = me && phase?.kind === "move" && phase.active.includes(me.publicKey());
  const iMoved = me && result?.order.some((m) => m.player === me.publicKey());

  return (
    <>
      <header className="wrap topbar">
        <Link href="/chairs" className="brand"><span className="brand-mark" />SWITCH</Link>
        <div className="row"><button className="btn btn-ghost btn-sm" onClick={() => setSound((s) => !s)}>{sound ? "Sound on" : "Sound off"}</button><ThemeToggle /></div>
      </header>
      <main className="wrap" style={{ display: "grid", gap: 16, padding: "16px 16px 48px", maxWidth: 640 }}>
        <div>
          <h1 style={{ margin: "0 0 4px", fontSize: 28 }}>Musical chairs</h1>
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>When the music stops, Pool A closes. Move your loan to Pool B in one signature. The last one out loses a chair.</p>
        </div>

        {!state && <section className="card">Reading the room from Stellar Testnet…</section>}

        {state && !joined && !mySecret && phase?.kind !== "won" && (
          <section className="card" style={{ display: "grid", gap: 8 }}>
            <b>Take a seat</b>
            <input className="num" maxLength={18} placeholder="Your name, like Sunny or Max" value={name} onChange={(e) => setName(e.target.value.replace(/[^\p{L}\p{N} ]/gu, ""))} />
            <button className="btn btn-primary" disabled={!name.trim()} onClick={() => seat(name.trim(), false)}>Join with a real Testnet loan</button>
            <span className="muted" style={{ fontSize: 13 }}>About 20 seconds: an account with test XLM, a loan on Pool A, and your seat. The key stays in this browser.</span>
          </section>
        )}
        {me && ((busy[me.publicKey()] && steps.length < 3) || (steps.length > 0 && phase?.kind === "lobby" && !phase.played)) && (
          <section className="card" style={{ display: "grid", gap: 6, fontSize: 14 }}>
            <b>Getting your chair ready</b>
            {steps.map((x) => <span key={x.text}>✓ {x.text}{x.hash && <> · <a href={`https://stellar.expert/explorer/testnet/tx/${x.hash}`} target="_blank" rel="noreferrer">tx</a></>}</span>)}
            {busy[me.publicKey()] && <span className="muted">{busy[me.publicKey()]}…</span>}
          </section>
        )}

        {phase?.kind === "music" && (
          <section className="card" style={{ textAlign: "center", display: "grid", gap: 8, padding: 28 }}>
            <div style={{ fontSize: 44 }}>♪ ♫ ♪</div>
            <b style={{ fontSize: 22 }}>Round {phase.n}: the music is playing</b>
            <span className="muted">It stops at a ledger nobody can predict. Get ready.</span>
            <LedgerStrip start={phase.start} latest={latest} hashes={hashes.current} stop={null} />
            <button className="btn" style={{ fontSize: 20, padding: "18px 0" }} onClick={() => setEarly((x) => x + 1)}>{early ? "Not yet! That would be a false start" : "Wait for it"}</button>
          </section>
        )}

        {phase?.kind === "move" && (
          <section className="card" style={{ textAlign: "center", display: "grid", gap: 10, padding: 24 }}>
            <b style={{ fontSize: 26 }}>The music stopped. Pool A is closing!</b>
            <span className="muted">Ledger {phase.stop} stopped it. You have until ledger {phase.stop + ROUND_LEDGERS}.</span>
            <LedgerStrip start={phase.start} latest={latest} hashes={hashes.current} stop={phase.stop} />
            {imIn && !iMoved && <button className="btn btn-primary" disabled={!!busy[me!.publicKey()]} style={{ fontSize: 24, padding: "22px 0" }} onClick={() => move(me!, phase.n)}>{busy[me!.publicKey()] ? "Moving…" : "MOVE MY LOAN"}</button>}
            {iMoved && <b>You moved #{myMove(me!.publicKey()) + 1}. Waiting for the others.</b>}
          </section>
        )}

        {phase?.kind === "won" && (
          <section className="card" style={{ textAlign: "center", display: "grid", gap: 8, padding: 24 }}>
            <div style={{ fontSize: 44 }}>🏆</div>
            <b style={{ fontSize: 24 }}>{nameOf(phase.winner)} wins after {phase.played} {phase.played === 1 ? "round" : "rounds"}</b>
            <span className="muted">Every move was a real Blend loan moved by SWITCH in one transaction. They are listed below.</span>
            {roomSecret ? <button className="btn btn-primary" onClick={rematch}>Play again in this room</button> : <span className="muted">The host can start a new game in this room.</span>}
            <Link className="btn" href="/try">See one move step by step</Link>
          </section>
        )}

        {me && joined && done.length > 0 && phase?.kind !== "music" && phase?.kind !== "move" && (() => {
          const d = done[done.length - 1], a = me.publicKey();
          const k = d.result.order.findIndex((m) => m.player === a);
          const wasIn = k >= 0 || d.result.out.includes(a);
          if (!wasIn) return null;
          const out = d.result.out.includes(a);
          const line = d.result.falseStart.includes(a) ? "You moved before the music stopped: a false start." : k < 0 ? "You did not move in time." : out ? `You moved last of ${d.result.order.length}. That chair is gone.` : `You moved ${["1st", "2nd", "3rd"][k] ?? `${k + 1}th`} of ${d.result.order.length}.`;
          return (
            <section className="card" style={{ display: "grid", gap: 6, textAlign: "center" }}>
              <b style={{ fontSize: 20 }}>Round {d.n}: {out ? "you are out" : "you kept your chair"}</b>
              <span>{line}{k >= 0 && <> <a href={`https://stellar.expert/explorer/testnet/tx/${d.result.order[k].hash}`} target="_blank" rel="noreferrer">Your move on chain</a></>}</span>
            </section>
          );
        })()}
        {me && joined && (phase?.kind === "won" || (phase && "alive" in phase && !phase.alive.includes(me.publicKey()))) && (
          <section className="card" style={{ display: "grid", gap: 8 }}>
            <b>What you just did is SWITCH</b>
            <span style={{ fontSize: 14 }}>Each move was one real transaction: Pool B lent the repayment as a flash loan, your debt on Pool A was paid, your 200 XLM moved, and the loan reopened on Pool B. On Mainnet, borrowers in pools that stop lending have to do that by hand.</span>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Link className="btn btn-primary btn-sm" href="/login">Move a loan with your own wallet</Link>
              <Link className="btn btn-sm" href="/exit">Check a real Mainnet loan</Link>
            </div>
          </section>
        )}
        {state && (
          <section className="card" style={{ display: "grid", gap: 6 }}>
            <div className="card-head"><h2 style={{ margin: 0 }}>Players</h2><button className="btn btn-sm" onClick={share}>Invite friends</button></div>
            {state.players.length === 0 && <span className="muted">Nobody has sat down yet.</span>}
            {state.players.map((p) => {
              const out = !alive.includes(p.account) && phase?.kind !== "won" ? true : phase?.kind === "won" && p.account !== phase.winner;
              const k = myMove(p.account);
              return (
                <div key={p.account} style={{ display: "flex", justifyContent: "space-between", gap: 8, opacity: out ? 0.45 : 1 }}>
                  <span>{p.name}{isMine(p.account) && !p.name.endsWith("(bot)") ? " (you)" : ""}{wins[p.account] ? ` ${"🏆".repeat(Math.min(wins[p.account], 5))}` : ""}</span>
                  <span className="muted" style={{ fontSize: 13 }}>
                    {busy[p.account] ? `${busy[p.account]}…` : out ? "out" : k >= 0 ? <a href={`https://stellar.expert/explorer/testnet/tx/${result!.order[k].hash}`} target="_blank" rel="noreferrer">moved #{k + 1}</a>
                      : phase?.kind === "move" && phase.active.includes(p.account) ? "still on Pool A" : phase?.kind === "lobby" ? (ready[p.account] ? "ready" : "getting a loan") : ""}
                  </span>
                </div>
              );
            })}
            {roomSecret && phase?.kind === "lobby" && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
                <button className="btn btn-sm" disabled={bots.length >= BOT_NAMES.length || Object.values(busy).some(Boolean)} onClick={() => seat(`${BOT_NAMES[bots.length]} (bot)`, true)}>Add a bot</button>
                <button className="btn btn-primary btn-sm" disabled={!allReady} onClick={start}>{phase.played ? `Start round ${nextN}` : "Start the game"}</button>
                {!allReady && alive.length >= 2 && <span className="muted" style={{ fontSize: 13 }}>Waiting for every player&apos;s loan.</span>}
                {alive.length < 2 && <span className="muted" style={{ fontSize: 13 }}>You need at least two players. Add a bot or invite someone.</span>}
              </div>
            )}
            {!roomSecret && phase?.kind === "lobby" && <span className="muted" style={{ fontSize: 13 }}>The host starts each round.</span>}
          </section>
        )}

        {done.length > 0 && (
          <section className="card" style={{ display: "grid", gap: 6, fontSize: 14 }}>
            <h2 style={{ margin: 0 }}>Rounds</h2>
            {[...done].reverse().map((d) => (
              <div key={d.n}>
                <b>Round {d.n}</b> <span className="muted">(music stopped at ledger {d.stop})</span>: {d.result.order.map((m, i) => <span key={m.hash}>{i ? ", " : " "}<a href={`https://stellar.expert/explorer/testnet/tx/${m.hash}`} target="_blank" rel="noreferrer">{nameOf(m.player)}</a></span>)}
                {d.result.out.length ? <span>. Out: {d.result.out.map(nameOf).join(", ")}</span> : <span>. Nobody moved in time, so the round did not count.</span>}
              </div>
            ))}
          </section>
        )}
        {err && <p style={{ margin: 0 }}>{err}</p>}
        <p className="muted" style={{ fontSize: 12, margin: 0 }}>Stellar Testnet, test money only. Pools do not really close here; the moves are real SwitchRouter.migrate transactions. Bots are labelled and play from the host&apos;s browser.</p>
      </main>
    </>
  );
}
