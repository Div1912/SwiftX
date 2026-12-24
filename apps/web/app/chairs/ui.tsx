"use client";
import { useEffect, useState } from "react";
import { STOP_AFTER, STOP_BYTE } from "../../../../sdk/chairs";

// Pieces both musical chairs screens use: the music, the stop sound, and the strip of ledgers rolling the dice.
export function useStored(key: string) {
  const [v, setV] = useState<string | null>(null);
  useEffect(() => { setV(localStorage.getItem(key)); }, [key]);
  const set = (x: string) => { localStorage.setItem(key, x); setV(x); };
  return [v, set] as const;
}

export function music(on: boolean, ctx: React.MutableRefObject<AudioContext | null>, timer: React.MutableRefObject<number | null>) {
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
export function stopSound(ctx: React.MutableRefObject<AudioContext | null>, sound: boolean) {
  try { navigator.vibrate?.([120, 60, 120]); } catch { /* not a phone */ }
  if (!sound) return;
  ctx.current ??= new AudioContext();
  const c = ctx.current, o = c.createOscillator(), g = c.createGain();
  o.type = "sawtooth"; o.frequency.setValueAtTime(900, c.currentTime); o.frequency.exponentialRampToValueAtTime(60, c.currentTime + 0.45);
  g.gain.setValueAtTime(0.12, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.5);
  o.connect(g).connect(c.destination); o.start(); o.stop(c.currentTime + 0.55);
}

/** The ledgers since the round started, each with the hash byte that decides whether the music stops. */
export function LedgerStrip({ start, latest, hashes, stop }: { start: number; latest: number; hashes: Map<number, string>; stop: number | null }) {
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

