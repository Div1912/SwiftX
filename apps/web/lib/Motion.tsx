"use client";
// All the movement of the signed-in app lives here and in motion.css, so no screen has to know about it.
// Nothing here changes what React renders: it only styles, animates, and draws on layers of its own.
import { useEffect, useRef, useState } from "react";
import "./motion.css";

const TILT = ".card, .banner, .line-item, .qrow a, .stats3";
const PRESS = ".btn, .chip, .qrow a, .pills button, .seg button, .stepper button, a.ri, .tabbar a";
/** Background coins: [left %, top %, size px, seconds per turn, depth blur px]. */
const SKY = [[93, 14, 64, 9, 0], [3, 92, 46, 12, 1], [97, 58, 34, 7, 2], [82, 88, 76, 14, 1], [9, 9, 26, 10, 3], [88, 36, 22, 8, 3], [45, 96, 30, 11, 2]];
const rand = (a: number, b: number) => a + Math.random() * (b - a);

export function Motion() {
  const [logos, setLogos] = useState<{ XLM?: string; USDC?: string }>({});
  const sky = useRef<HTMLDivElement>(null);
  const marks = useRef(logos);
  marks.current = logos;

  useEffect(() => {
    fetch("/api/coin-logos").then((r) => r.json()).then(setLogos).catch(() => {});
  }, []);

  useEffect(() => {
    const root = sky.current?.closest<HTMLElement>(".shell");
    if (!root || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const layer = (cls: string) => { const d = document.createElement("div"); d.className = cls; d.setAttribute("aria-hidden", "true"); document.body.appendChild(d); return d; };
    const glow = layer("mo-glow");
    let cur: HTMLElement | null = null;

    // cards lean towards the mouse, with a soft light under it; the background coins drift the other way
    const drop = () => { cur?.style.removeProperty("transform"); cur = null; glow.style.opacity = "0"; };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      sky.current?.style.setProperty("--px", String(e.clientX / innerWidth - 0.5));
      sky.current?.style.setProperty("--py", String(e.clientY / innerHeight - 0.5));
      const el = (e.target as Element).closest?.<HTMLElement>(TILT) ?? null;
      if (el !== cur) drop();
      if (!el || !root.contains(el)) return;
      cur = el;
      const r = el.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      // forms stay flat, so typing is never on a slant
      if (!el.matches(".line-item") && !el.querySelector("input, select, textarea")) {
        const max = Math.min(7, 2600 / r.width);
        el.style.transform = `perspective(1100px) rotateX(${(0.5 - y) * max}deg) rotateY(${(x - 0.5) * max}deg) translateY(-4px)`;
      }
      Object.assign(glow.style, { opacity: "1", left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, borderRadius: getComputedStyle(el).borderRadius });
      glow.style.setProperty("--mx", `${x * 100}%`); glow.style.setProperty("--my", `${y * 100}%`);
    };

    // a ring of light spreads from wherever a button is pressed
    const press = (e: PointerEvent) => {
      const el = (e.target as Element).closest?.<HTMLElement>(PRESS);
      if (!el || (el as HTMLButtonElement).disabled) return;
      const r = el.getBoundingClientRect(), box = layer("mo-rip"), dot = document.createElement("i");
      Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, borderRadius: getComputedStyle(el).borderRadius });
      const size = Math.hypot(r.width, r.height) * 2;
      Object.assign(dot.style, { width: `${size}px`, height: `${size}px`, left: `${e.clientX - r.left - size / 2}px`, top: `${e.clientY - r.top - size / 2}px` });
      box.appendChild(dot);
      dot.animate([{ transform: "scale(0)", opacity: 0.55 }, { transform: "scale(1)", opacity: 0 }], { duration: 650, easing: "cubic-bezier(.2,.7,.3,1)" }).onfinish = () => box.remove();
    };

    // a transaction went through: coins and confetti fly out of the message, and a big tick stamps the screen
    const celebrate = (el: HTMLElement) => {
      const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = Math.min(innerHeight - 90, Math.max(90, r.top));
      const stage = layer("mo-burst");
      for (let i = 0; i < 70; i++) {
        const p = document.createElement("i"), coin = i < 22, url = i % 3 ? marks.current.USDC : marks.current.XLM;
        p.className = coin ? "mo-coin" : "mo-bit";
        if (coin && url) p.style.backgroundImage = `url("${url}")`;
        if (!coin) p.style.background = ["#6a5ce0", "#2fae74", "#4a97e8", "#f0b43c", "#e86bb0"][i % 5];
        p.style.left = `${cx}px`; p.style.top = `${cy}px`;
        stage.appendChild(p);
        const a = rand(-Math.PI, 0), v = rand(140, 460), x = Math.cos(a) * v, y = Math.sin(a) * v, turn = rand(-900, 900);
        p.animate([
          { transform: "translate(-50%,-50%) scale(.3)", opacity: 1, offset: 0, easing: "cubic-bezier(.15,.75,.4,1)" },
          { transform: `translate(calc(-50% + ${x}px), calc(-50% + ${y}px)) rotateY(${turn / 2}deg) rotate(${turn / 3}deg) scale(1)`, opacity: 1, offset: 0.45, easing: "cubic-bezier(.5,0,.9,.6)" },
          { transform: `translate(calc(-50% + ${x * 1.35}px), calc(-50% + ${y + rand(260, 520)}px)) rotateY(${turn}deg) rotate(${turn}deg) scale(.8)`, opacity: 0, offset: 1 },
        ], { duration: rand(1400, 2200), fill: "forwards" });
      }
      const stamp = document.createElement("b");
      stamp.innerHTML = '<svg viewBox="0 0 60 60"><path d="M16 31l10 10 19-21"/></svg>';
      stage.appendChild(stamp);
      stamp.animate([{ transform: "translate(-50%,-50%) scale(2.6) rotate(-25deg)", opacity: 0, easing: "cubic-bezier(.2,.9,.3,1.3)" }, { transform: "translate(-50%,-50%) scale(1) rotate(0)", opacity: 1, offset: 0.25 }, { transform: "translate(-50%,-50%) scale(1.04)", opacity: 1, offset: 0.7 }, { transform: "translate(-50%,-90%) scale(.8)", opacity: 0 }], { duration: 1800, fill: "forwards" });
      el.animate([{ transform: "scale(.7)", opacity: 0 }, { transform: "scale(1.05)", opacity: 1 }, { transform: "scale(1)" }], { duration: 600, easing: "ease-out" });
      setTimeout(() => stage.remove(), 2300);
    };

    // new messages shake or celebrate; a number that changes glows for a moment
    const last = new WeakMap<Element, number>(), born = performance.now();
    const watch = new MutationObserver((list) => {
      for (const m of list) {
        m.addedNodes.forEach((n) => {
          if (!(n instanceof HTMLElement)) return;
          const ok = n.matches(".alert-ok") ? n : n.querySelector<HTMLElement>(".alert-ok");
          const bad = n.matches(".alert-bad") ? n : n.querySelector<HTMLElement>(".alert-bad");
          if (ok) celebrate(ok);
          bad?.animate([0, -12, 11, -8, 6, -3, 0].map((x) => ({ translate: `${x}px 0` })), { duration: 550 });
        });
        const at = (m.target instanceof Element ? m.target : m.target.parentElement)?.closest<HTMLElement>(".num, .badge");
        const now = performance.now();
        if (!at || now - born < 1500 || now - (last.get(at) ?? 0) < 1500) continue;
        last.set(at, now);
        at.animate([{ textShadow: "0 0 0 transparent", scale: "1" }, { textShadow: "0 0 16px #8b7ff5", scale: "1.07", offset: 0.35 }, { textShadow: "0 0 0 transparent", scale: "1" }], { duration: 800, easing: "ease-out" });
      }
    });
    watch.observe(root, { childList: true, subtree: true, characterData: true });

    addEventListener("pointermove", move, { passive: true });
    addEventListener("pointerdown", press, { passive: true });
    addEventListener("scroll", drop, { passive: true });
    return () => {
      watch.disconnect(); drop(); glow.remove();
      removeEventListener("pointermove", move); removeEventListener("pointerdown", press); removeEventListener("scroll", drop);
    };
  }, []);

  return (
    <div className="mo-sky" ref={sky} aria-hidden="true">
      <i className="mo-aurora a1" /><i className="mo-aurora a2" /><i className="mo-aurora a3" />
      {SKY.map(([left, top, size, turn, blur], i) => {
        const url = i % 2 ? logos.XLM : logos.USDC;
        return url && (
          <span key={i} style={{ left: `${left}%`, top: `${top}%`, translate: `calc(var(--px, 0) * ${-size}px) calc(var(--py, 0) * ${-size}px)` }}>
            <i style={{ width: size, height: size, backgroundImage: `url("${url}")`, animationDuration: `${turn}s`, animationDelay: `${-i * 1.7}s`, filter: blur ? `blur(${blur}px)` : undefined }} />
          </span>
        );
      })}
    </div>
  );
}
