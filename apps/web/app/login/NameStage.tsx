"use client";
// The idea of the page, acted out on a loop: 56 letters spin in a helix, fold into one name,
// and USDC flies to that name. Plain DOM transforms, no WebGL, so sign-in stays light.
import { useEffect, useRef, useState } from "react";
import { ID_SUFFIX } from "../../../../sdk/names";

const DEMO = [["rahul", "20.00"], ["priya", "5.00"], ["arjun", "12.50"], ["meera", "40.00"]];
const LETTERS = 56, COINS = 6, LOOP = 7.6;
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const win = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
const smooth = (v: number) => v * v * (3 - 2 * v);
const pop = (v: number) => 1 + 2.4 * (v - 1) ** 3 + 1.4 * (v - 1) ** 2; // overshoots, then settles
/** A made-up address, for decoration only. */
const address = (seed: number) => {
  let n = seed * 7919 + 17;
  return "G" + Array.from({ length: LETTERS - 1 }, () => (n = (n * 48271) % 2147483647, "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[n % 32])).join("");
};

export function NameStage({ name, className = "" }: { name?: string; className?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const [turn, setTurn] = useState(0);
  const [logo, setLogo] = useState("");
  const [demo, amount] = DEMO[turn % DEMO.length];
  const text = address(turn % DEMO.length + 1);

  useEffect(() => {
    fetch("/api/coin-logos").then((r) => r.json()).then((l) => setLogo(l.USDC ?? "")).catch(() => {});
  }, []);

  useEffect(() => {
    const el = root.current!;
    const q = (s: string) => Array.from(el.querySelectorAll<HTMLElement>(s));
    const stage = q(".ns-world")[0], letters = q(".ns-ch"), coins = q(".ns-coin"), pill = q(".ns-name")[0], got = q(".ns-got")[0], ring = q(".ns-ring")[0], says = q(".ns-say span");
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0, start = performance.now(), loops = 0, tx = 0, ty = 0, rx = 0, ry = 0;
    const move = (e: PointerEvent) => { tx = (e.clientX / innerWidth - 0.5) * 2; ty = (e.clientY / innerHeight - 0.5) * 2; };
    addEventListener("pointermove", move, { passive: true });

    const frame = (now: number) => {
      if (!still) raf = requestAnimationFrame(frame);
      if (!el.offsetParent) return; // hidden on this screen size
      const clock = still ? 4.9 : Math.max(0, now - start) / 1000, t = clock % LOOP; // a frame's time can be just before start
      if (Math.floor(clock / LOOP) !== loops) { loops = Math.floor(clock / LOOP); setTurn(loops); }
      const W = el.clientWidth, H = el.clientHeight, R = Math.min(W * 0.36, H * 0.72), tall = H * 0.56;
      rx += (ty * -7 - rx) * 0.06; ry += (tx * 10 - ry) * 0.06;
      stage.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;

      // the address: a turning helix that folds into the middle, and unfolds again at the end
      const fold = smooth(win(t, 2.0, 3.05)) * (1 - smooth(win(t, 6.5, 7.5)));
      letters.forEach((c, i) => {
        const u = i / (LETTERS - 1), a = u * Math.PI * 4 + clock * 0.9 + fold * 5;
        const k = clamp(fold * 1.35 - u * 0.35), r = R * (1 - k);
        const z = Math.cos(a) * r, depth = (Math.cos(a) + 1) / 2;
        c.style.transform = `translate(-50%, -50%) translate3d(${Math.sin(a) * r}px, ${(u - 0.5) * tall * (1 - k) + Math.sin(clock * 2 + i * 0.5) * 3}px, ${z}px) rotateY(${a}rad) scale(${1 - k * 0.6})`;
        c.style.opacity = String((0.16 + depth * 0.84) * (1 - k ** 3));
      });

      // the name flips up out of where the letters went
      const up = win(t, 2.8, 3.45), away = smooth(win(t, 6.3, 6.75));
      let bump = 0;
      coins.forEach((c, j) => {
        const p = win(t, 3.55 + j * 0.17, 4.45 + j * 0.17);
        if (p >= 1) bump += Math.max(0, 1 - (t - 4.45 - j * 0.17) / 0.18);
        const side = j % 2 ? 1 : -1, x0 = side * W * 0.55, y0 = H * (0.12 - (j % 3) * 0.13), e = p * p * (3 - 2 * p), m = 1 - e;
        const x = m * m * x0 + 2 * m * e * side * W * 0.18, y = m * m * y0 + 2 * m * e * -H * 0.44;
        c.style.transform = `translate(-50%, -50%) translate3d(${x}px, ${y}px, ${40 + Math.sin(e * Math.PI) * 90}px) rotateY(${e * 900 * side}deg) rotateZ(${side * 18 * m}deg) scale(${1.15 - e * 0.55})`;
        c.style.opacity = p > 0 && p < 1 ? String(Math.min(1, p * 6, (1 - p) * 9)) : "0";
      });
      const size = up > 0 ? pop(up) * (1 - away * 0.4) * (1 + Math.min(1, bump) * 0.07) : 0;
      pill.style.transform = `translate(-50%, -50%) translateZ(40px) rotateX(${(1 - up) * -100 + away * 100}deg) scale(${Math.max(0, size)})`;
      pill.style.opacity = String(Math.min(1, up * 3) * (1 - away));
      const wave = win(t, 2.95, 3.85);
      ring.style.transform = `translate(-50%, -50%) scale(${0.3 + wave * 2.6})`;
      ring.style.opacity = String(wave > 0 && wave < 1 ? (1 - wave) * 0.55 : 0);
      const paid = win(t, 4.55, 4.95);
      got.style.transform = `translate(-50%, ${(1 - pop(paid)) * 26}px) translateZ(60px) scale(${0.8 + 0.2 * pop(paid)})`;
      got.style.opacity = String(paid * (1 - away));
      const line = t < 2.3 || t > 6.9 ? 0 : t < 3.9 ? 1 : 2;
      says.forEach((s, i) => s.classList.toggle("on", i === line));
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); removeEventListener("pointermove", move); };
  }, []);

  return (
    <div className={`ns ${className}`} ref={root} aria-hidden="true">
      <div className="ns-world">
        {Array.from(text, (c, i) => <span key={i} className="ns-ch">{c}</span>)}
        <span className="ns-ring" />
        <span className="ns-name">{name ?? demo}<i>{ID_SUFFIX}</i></span>
        {Array.from({ length: COINS }, (_, j) => <span key={j} className="ns-coin" style={logo ? { backgroundImage: `url("${logo}")` } : undefined}>{logo ? "" : "$"}</span>)}
      </div>
      <span className="ns-got"><b>+{amount} USDC</b> received</span>
      <p className="ns-say"><span>56 letters nobody can remember</span><span>One name instead</span><span>Money reaches the name</span></p>
    </div>
  );
}
