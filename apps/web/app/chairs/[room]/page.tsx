"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Keypair } from "@stellar/stellar-sdk";
import deploy from "../../../../cli/testnet.json";
import { getPosition } from "../../../../../sdk/positions";
import {
  ROUND_LEDGERS, ensureLoan, judge, ledgerHashes, memoPayment, moveLoan, movesOf, newAccount, pickRouter, readRoom, stopLedger,
  type Move, type Room, type RoundResult,
} from "../../../../../sdk/chairs";
import { music, stopSound, useStored } from "../ui";
import { PAGE_CSS, Stage, type StageMode } from "../stage";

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
  const [how, setHow] = useState(false);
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

  const myA = me?.publicKey() ?? "";
  const inRound = !!me && (phase?.kind === "music" || phase?.kind === "move") && phase.active.includes(myA);
  const iAmOut = !!me && joined && !!phase && "alive" in phase && !phase.alive.includes(myA);
  const mode: StageMode = !phase || phase.kind === "lobby" ? (steps.length && steps.length < 3 ? "drop" : "idle") : phase.kind === "music" ? "dance"
    : phase.kind === "move" ? (iMoved ? "jumped" : imIn ? "crack" : "sunk") : phase.winner === myA ? "jumped" : "sunk";
  const label = phase?.kind === "music" ? `Round ${phase.n}: don't jump yet` : phase?.kind === "move" ? (iMoved ? `You jumped #${myMove(myA) + 1}` : imIn ? "JUMP!" : "Pool A is breaking") : iAmOut ? "You lost your chair" : undefined;
  const last = done[done.length - 1];

  return (
    <main className="g-page">
      <style>{PAGE_CSS + ROOM_CSS}</style>
      <div className="g-top">
        <Link href="/chairs" className="g-back">‹</Link>
        <b>Party room</b>
        <button className="g-icon" onClick={() => setSound((s) => !s)} aria-label="sound">{sound ? "🔊" : "🔇"}</button>
      </div>

      {!state && <div className="g-sub" style={{ textAlign: "center" }}>Opening the room…</div>}

      <div onPointerDown={phase?.kind === "music" && inRound ? () => setEarly((x) => x + 1) : undefined}>
        <Stage mode={mode} ghost={false} ghostJumped={false}
          others={(state?.players ?? []).filter((p) => p.account !== myA).slice(0, 6).map((p) => ({ key: p.account, jumped: myMove(p.account) >= 0 || (phase?.kind === "won" && p.account === phase.winner), out: phase?.kind === "won" ? p.account !== phase.winner : !alive.includes(p.account) }))} label={phase?.kind === "music" && early ? "Not yet!" : label}
          dice={phase?.kind === "music" || phase?.kind === "move" ? { start: phase.start, latest, hashes: hashes.current, stop: phase.kind === "move" ? phase.stop : null } : undefined} />
      </div>

      {state && (
        <div className="r-seats">
          {state.players.length === 0 && <span className="g-sub">Nobody has sat down yet</span>}
          {state.players.map((p) => {
            const out = phase?.kind === "won" ? p.account !== phase.winner : !alive.includes(p.account);
            const k = myMove(p.account);
            const st = busy[p.account] ? "…" : out ? "out" : k >= 0 ? `#${k + 1}` : phase?.kind === "move" && phase.active.includes(p.account) ? "on A" : phase?.kind === "lobby" ? (ready[p.account] ? "ready" : "…") : phase?.kind === "won" ? "🏆" : "";
            return (
              <span key={p.account} className={`r-seat${out ? " out" : ""}${isMine(p.account) && !p.name.endsWith("(bot)") ? " me" : ""}`}>
                <i>🪙</i>{p.name.replace(" (bot)", "")}{p.name.endsWith("(bot)") ? " 🤖" : ""}{wins[p.account] ? ` ${"🏆".repeat(Math.min(wins[p.account], 3))}` : ""}<small>{st}</small>
              </span>
            );
          })}
        </div>
      )}

      {state && !joined && !mySecret && phase?.kind !== "won" && (
        <div className="g-controls">
          <input className="g-name" maxLength={14} placeholder="Your name" value={name} onChange={(e) => setName(e.target.value.replace(/[^\p{L}\p{N} ]/gu, ""))} />
          <button className="g-go" disabled={!name.trim()} onClick={() => seat(name.trim(), false)}>TAKE A SEAT</button>
        </div>
      )}
      {me && busy[me.publicKey()] && steps.length < 3 && (
        <div className="g-controls"><div className="g-bar"><i style={{ width: `${[20, 55, 85, 100][steps.length]}%` }} /></div><span className="g-sub" style={{ textAlign: "center" }}>{busy[me.publicKey()]}…</span></div>
      )}

      {phase?.kind === "music" && inRound && <div className="g-controls"><button className="g-go jump" onPointerDown={() => setEarly((x) => x + 1)}>WAIT…</button></div>}
      {phase?.kind === "move" && imIn && !iMoved && (
        <div className="g-controls"><button className="g-go jump live" disabled={!!busy[myA]} onPointerDown={() => move(me!, phase.n)}>{busy[myA] ? "JUMPING…" : "JUMP"}</button></div>
      )}

      {roomSecret && phase?.kind === "lobby" && (joined || !!mySecret) && (
        <div className="g-controls">
          <button className="g-go" disabled={!allReady} onClick={start}>{!allReady ? (alive.length < 2 ? "NEED 2 PLAYERS" : "WAITING FOR LOANS…") : phase.played ? `START ROUND ${nextN}` : "START"}</button>
          <div className="r-row">
            <button className="g-ghostbtn" disabled={bots.length >= BOT_NAMES.length || Object.values(busy).some(Boolean)} onClick={() => seat(`${BOT_NAMES[bots.length]} (bot)`, true)}>🤖 Add a bot</button>
            <button className="g-ghostbtn" onClick={share}>📨 Invite</button>
          </div>
        </div>
      )}
      {!roomSecret && phase?.kind === "lobby" && joined && <div className="g-sub" style={{ textAlign: "center" }}>The host starts each round</div>}

      {phase?.kind === "won" && (
        <div className="g-controls">
          <div className="g-verdict win">{phase.winner === myA ? "YOU WIN!" : `${nameOf(phase.winner).toUpperCase()} WINS`}</div>
          {roomSecret ? <button className="g-go" onClick={rematch}>PLAY AGAIN</button> : <span className="g-sub" style={{ textAlign: "center" }}>The host can start a new game</span>}
          <button className="g-ghostbtn" onClick={share}>📨 Invite more friends</button>
        </div>
      )}
      {me && joined && last && phase?.kind === "lobby" && (() => {
        const k = last.result.order.findIndex((m) => m.player === myA);
        if (k < 0 && !last.result.out.includes(myA)) return null;
        const out = last.result.out.includes(myA);
        return <div className={`g-verdict ${out ? "lose" : "win"}`} style={{ fontSize: 24 }}>{last.result.falseStart.includes(myA) ? "FALSE START" : k < 0 ? "TOO SLOW" : out ? `LAST OF ${last.result.order.length}` : `${["1ST", "2ND", "3RD"][k] ?? `${k + 1}TH`} OF ${last.result.order.length}`}</div>;
      })()}

      {err && <div className="g-err">{err}</div>}

      {done.length > 0 && (
        <div className="r-log">
          {[...done].reverse().map((d) => (
            <div key={d.n}><b>R{d.n}</b> {d.result.order.map((m, i) => <a key={m.hash} href={`https://stellar.expert/explorer/testnet/tx/${m.hash}`} target="_blank" rel="noreferrer">{i ? " › " : ""}{nameOf(m.player).replace(" (bot)", "")}</a>)}{d.result.out.length ? <span className="r-out"> ✕ {d.result.out.map((a) => nameOf(a).replace(" (bot)", "")).join(", ")}</span> : <span> · no one out</span>}</div>
          ))}
        </div>
      )}

      <button className="g-how" onClick={() => setHow((h) => !h)}>{how ? "Close" : "How this works"}</button>
      {how && (
        <div className="g-howbox">
          <p>Every coin is a real Blend loan on Stellar Testnet. The room is a Testnet account: joining and starting a round are payments to it with a memo.</p>
          <p>Every ledger rolls a number from its hash, and the first one under 100 stops the music. Each jump is SWITCH moving the whole loan from Pool A to Pool B in one transaction. The order the jumps land on chain is the ranking, and the slowest loses a chair.</p>
          <p>Bots are labelled and play from the host&apos;s browser. Testnet pools do not really break. <Link href="/login">Move your own loan</Link> · <Link href="/exit">Check a Mainnet loan</Link></p>
        </div>
      )}
    </main>
  );
}

const ROOM_CSS = `
.r-seats{display:flex;flex-wrap:wrap;gap:8px;justify-content:center}
.r-seat{display:flex;align-items:center;gap:6px;padding:8px 12px;border-radius:999px;background:#ffffff12;font-weight:700;font-size:15px}
.r-seat i{font-style:normal}.r-seat small{font:700 12px ui-monospace,monospace;color:#ffe066;margin-left:2px}
.r-seat.me{outline:2px solid #ffe066}.r-seat.out{opacity:.35;text-decoration:line-through}
.r-row{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.r-log{display:grid;gap:4px;font-size:13px;color:#c9c5ff;background:#ffffff08;border-radius:14px;padding:10px 12px}
.r-log a{color:#fff;text-decoration:none}.r-out{color:#ff8a8a}
.g-go:disabled{opacity:.5}
`;
