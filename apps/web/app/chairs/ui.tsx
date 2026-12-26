"use client";
import { useEffect, useState } from "react";

// Pieces both game screens use: the music and the stop sound.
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
