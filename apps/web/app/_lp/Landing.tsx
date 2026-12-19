"use client";
import { useEffect, useRef } from "react";
import Link from "next/link";
import { Geist_Mono, Plus_Jakarta_Sans } from "next/font/google";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import { ThemeToggle } from "../../lib/ThemeToggle";
import "./landing.css";

const sans = Plus_Jakarta_Sans({ subsets: ["latin"], weight: ["300", "400", "500", "600"], variable: "--lp-font", display: "swap" });
const mono = Geist_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--lp-mono", display: "swap" });

const EXPLORER = "https://stellar.expert/explorer/testnet/tx/";
const PROOFS: [string, string, string][] = [
  ["Pool A to Pool B in one signature, Freighter in the browser", "bded7be07ff5140a27ff6420bf5afca1e509e5108b8dfbada867f0946d9135a9", "repaid 100.10 USDC · moved 3000 XLM"],
  ["Delegate with no collateral and no USDC pays a merchant", "a2063adddc634cad64b3a6dfce499bdd509bf9869aa7be82b0aa9ead74638560", "20 USDC · one signature"],
  ["Cash plus credit payment, Freighter in the browser", "585d7d583895e6691f942b8de69df095e6b42516edff7593964335e3caf05859", "5.10 cash + 1.90 borrowed"],
  ["A migration that failed a check and rolled back on chain", "e095bd5a54d4e6a255ebae6e2ce6d47178fb3c1c02b7364a0059a89557a43e4a", "Error #7 · nothing changed"],
];

const V3: [string, string, string, boolean][] = [
  ["Granted · 50 USDC", "0ac64669255800dd2b6a98d7bc1f9d80c6788496096c2421144ac6db3525a9bb", "", false],
  ["Spent 20 USDC", "a2063adddc634cad64b3a6dfce499bdd509bf9869aa7be82b0aa9ead74638560", "", false],
  ["Over limit · rejected #4", "cbb136af5814bb9230311bbff975f80ae014443e75abf53c4de895797c52f27e", "", true],
  ["Revoked · rejected #2", "731ea1ded8a7de1cb6f5afd43dd0a971aa81aa2a896130bb56fdb50f7ada1fe1", "", true],
];
const Arrow = () => (<svg width="18" height="18" viewBox="0 0 18 18" fill="none"><path d="M4 9h10M10 5l4 4-4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>);
const Mark = ({ s = 26 }: { s?: number }) => (
  <span className="l-mk" style={{ "--s": s + "px" } as React.CSSProperties} aria-hidden="true">
    <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="2.8" y="6.6" width="18.4" height="10.8" rx="5.4" /><path d="M6.6 9.6 9.2 12l-2.6 2.4M10.6 9.6 13.2 12l-2.6 2.4" strokeWidth="1.7" /><circle cx="17" cy="12" r="2.6" fill="#fff" stroke="none" /></svg>
  </span>
);
const Finger = () => (<svg viewBox="0 0 24 24" fill="none" stroke="var(--iris)" strokeWidth="1.3" strokeLinecap="round"><path d="M12 4a7 7 0 0 0-7 7v2" /><path d="M19 11a7 7 0 0 0-3-5.7" /><path d="M8.5 20c.8-1.8 1.5-4 1.5-7a2 2 0 1 1 4 0c0 1.5-.1 2.9-.4 4.2" /><path d="M12 13c0 3-.7 5.6-1.8 7.7M16.5 13.5c0 2-.3 4-.9 5.8M5 15c.2 1.2 0 2.4-.5 3.5" /></svg>);
const Wallet = () => (<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="2.5" y="5" width="15" height="11" rx="2.5" /><path d="M13.5 10.5h.01M4.5 5l9-2.2v2.2" /></svg>);
const Swap = () => (<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 7h11M12 4l3 3-3 3M16.5 13h-11M8 10l-3 3 3 3" /></svg>);
const Coin = () => (<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><circle cx="10" cy="10" r="7" /><path d="M10 6.5v7M7.8 8.4c0-1 1-1.6 2.2-1.6s2.2.6 2.2 1.6-1 1.4-2.2 1.6-2.2.6-2.2 1.6 1 1.6 2.2 1.6 2.2-.6 2.2-1.6" /></svg>);
const Shield = () => (<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M10 2.8l6 2.2v4.6c0 3.6-2.4 6.2-6 7.6-3.6-1.4-6-4-6-7.6V5l6-2.2z" /><path d="M7.4 10l1.8 1.8L12.8 8" /></svg>);


const HUES = [["#fff3b0", "#E9C22E", "#b8890f"], ["#ffd2b0", "#F2772F", "#b8470f"], ["#c9f2d9", "#3FB874", "#1f7f4c"], ["#f6cdf2", "#C564C4", "#8a2f89"]];
/** Glossy "inflated candy" icons drawn in SVG, one per step, each in its own panel hue. */
function Candy({ k }: { k: number }) {
  const [a, b, c] = HUES[k], id = "cg" + k;
  const body = [
    <circle key="b" cx="50" cy="52" r="38" />, <circle key="b" cx="50" cy="52" r="38" />,
    <rect key="b" x="14" y="16" width="72" height="72" rx="26" />,
    <path key="b" d="M50 10 L84 23 V50 C84 71 69 85 50 92 C31 85 16 71 16 50 V23 Z" strokeLinejoin="round" strokeWidth="6" stroke={`url(#${id})`} />,
  ][k];
  const glyph = [
    <path key="g" d="M50 32 V66 M34 52 L50 68 L66 52" />, <path key="g" d="M32 52 L46 66 L69 38" />,
    <g key="g"><path d="M26 38 H70 M58 26 L74 38 L58 50" /><path d="M74 64 H30 M42 52 L26 64 L42 76" /></g>,
    <path key="g" d="M33 52 L46 65 L68 38" />,
  ][k];
  return (
    <svg viewBox="0 0 100 100" className="l-candy" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0.2" y1="0" x2="0.8" y2="1"><stop offset="0" stopColor={a} /><stop offset="0.45" stopColor={b} /><stop offset="1" stopColor={c} /></linearGradient>
        <filter id={id + "b"}><feGaussianBlur stdDeviation="2.2" /></filter>
      </defs>
      <g fill={`url(#${id})`}>{body}</g>
      <g fill="none" stroke="#fff" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" opacity="0.95" style={{ filter: "drop-shadow(0 2px 1px rgba(0,0,0,.22))" }}>{glyph}</g>
      <ellipse cx="34" cy="30" rx="17" ry="9" fill="#fff" opacity="0.55" filter={`url(#${id}b)`} transform="rotate(-28 34 30)" />
    </svg>
  );
}
const STEP_WORDS = ["Borrow", "Repay", "Move", "Verify"];
const STEP_COPY = [
  "Pool B lends the USDC you owe, as a flash loan.",
  "That USDC clears Pool A in full.",
  "Your XLM moves from Pool A to Pool B.",
  "Every check passes, or everything reverts.",
];

export default function Landing() {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = root.current!;
    document.documentElement.classList.add("lp-on");
    gsap.registerPlugin(ScrollTrigger);
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const q = <T extends Element>(s: string) => [...el.querySelectorAll<T>(s)];
    const one = <T extends Element>(s: string) => el.querySelector<T>(s)!;

    let lenis: Lenis | null = null;
    let tick: ((t: number) => void) | null = null;
    if (!reduced) {
      lenis = new Lenis({ lerp: 0.12 });
      lenis.on("scroll", ScrollTrigger.update);
      tick = (t: number) => lenis!.raf(t * 1000);
      gsap.ticker.add(tick); gsap.ticker.lagSmoothing(0);
    }
    const onScroll = () => one("#l-nav").classList.toggle("scrolled", scrollY > 40);
    addEventListener("scroll", onScroll, { passive: true }); onScroll();

    const cleanups: (() => void)[] = [];
    const ctx = gsap.context(() => {
      // ----- reveals -----
      if (reduced) gsap.set(".l-rv", { opacity: 1, y: 0 });
      else {
        gsap.to(".l-hero .l-rv", { opacity: 1, y: 0, duration: 1.3, ease: "expo.out", stagger: 0.1, delay: 0.3 });
        q(".lp section:not(.l-hero) .l-rv").forEach((n) => gsap.to(n, { opacity: 1, y: 0, duration: 1.1, ease: "expo.out", scrollTrigger: { trigger: n, start: "top 88%" } }));
      }

      // ----- numbers roll into place like a slot machine -----
      q<HTMLElement>(".l-n .v").forEach((v) => {
        const str = v.dataset.to!, small = v.querySelector("small")!.outerHTML, digits = "01234567890123456789".split("");
        v.innerHTML = `<span class="l-odo">${[...str].map((ch) => (/\d/.test(ch) ? `<span class="col" data-d="${ch}">${digits.map((d) => `<span>${d}</span>`).join("")}</span>` : `<span class="st">${ch}</span>`)).join("")}</span>${small}`;
      });
      const roll = () => q<HTMLElement>(".l-odo .col").forEach((c, i) => { c.style.transitionDelay = `${i * 0.09}s`; c.style.transform = `translateY(-${10 + +c.dataset.d!}em)`; });
      if (reduced) roll(); else ScrollTrigger.create({ trigger: "#l-nums", start: "top 80%", once: true, onEnter: roll });

      // ----- savings calculator: plain arithmetic, nothing fetched -----
      const dep = one<HTMLInputElement>("#l-dep"), ra = one<HTMLInputElement>("#l-ra"), rb = one<HTMLInputElement>("#l-rb");
      const usd = (n: number) => "$" + Math.round(n).toLocaleString("en-US");
      const depAt = (v: number) => { const n = 100 * Math.pow(1000, v / 100), step = n < 1000 ? 50 : n < 10000 ? 500 : 5000; return Math.round(n / step) * step; };
      const calc = () => {
        const D = depAt(+dep.value), a = +ra.value / 1000, b = +rb.value / 1000, costA = D * a, costB = D * b, saved = Math.max(0, costA - costB);
        one("#l-depV").textContent = usd(D); one("#l-raV").textContent = (a * 100).toFixed(1) + "%"; one("#l-rbV").textContent = (b * 100).toFixed(1) + "%";
        one("#l-saved").textContent = usd(saved); one("#l-costA").textContent = usd(costA); one("#l-costB").textContent = usd(costB);
        one("#l-permonth").textContent = saved === 0 ? "No saving at these rates" : `${usd(saved / 12)} a month`;
        const tot = costA || 1;
        one<HTMLElement>("#l-barKeep").style.width = (costA ? Math.min(costB, costA) / tot * 100 : 0) + "%"; one<HTMLElement>("#l-barSave").style.width = (costA ? saved / tot * 100 : 0) + "%";
        dep.style.setProperty("--f", dep.value + "%"); ra.style.setProperty("--f", ((+ra.value - 10) / 190) * 100 + "%"); rb.style.setProperty("--f", ((+rb.value - 10) / 190) * 100 + "%");
      };
      [dep, ra, rb].forEach((i) => i.addEventListener("input", calc)); calc();

      // ----- statement: every word sharpens out of a blur as you scroll -----
      {
        const st = one<HTMLElement>("#l-statement"); st.dataset.orig ??= st.innerHTML; const html = st.dataset.orig.replace(/<em>(.*?)<\/em>/g, "\u0001$1\u0002");
        st.innerHTML = html.split(" ").map((w) => `<span class="w${w.includes("\u0001") ? " soft" : ""}">${w.replace(/[\u0001\u0002]/g, "")}</span>`).join(" ");
        if (reduced) gsap.set("#l-statement .w", { opacity: 1, filter: "none", y: 0 });
        else gsap.to("#l-statement .w", { opacity: 1, filter: "blur(0px)", y: 0, stagger: 0.06, ease: "none", scrollTrigger: { trigger: "#l-statement", start: "top 80%", end: "bottom 45%", scrub: true } });
      }

      // ----- oracle list: one price feed lights up at a time -----
      { const w = q("#l-wlist span"); let i = 0; const id = setInterval(() => { w.forEach((x, j) => x.classList.toggle("on", j === i)); i = (i + 1) % w.length; }, 1300); cleanups.push(() => clearInterval(id)); }

      // ----- hub: dashed lines flow from each way in, through the position, out to each use -----
      const hubLines = () => {
        const hub = one("#l-hub"), svg = one("#l-flow"), H = hub.getBoundingClientRect(), S = one("#l-hubShare").getBoundingClientRect();
        if (innerWidth < 900) { svg.innerHTML = ""; return; }
        const [sl, sr, sy] = [S.left - H.left, S.right - H.left, S.top - H.top + S.height / 2];
        let d = "";
        q("#l-hubIn .l-ht").forEach((t) => { const r = t.getBoundingClientRect(), x = r.right - H.left, y = r.top - H.top + r.height / 2, mx = (x + sl) / 2; d += `<path d="M${x} ${y}C${mx} ${y} ${mx} ${sy} ${sl} ${sy}"/>`; });
        q("#l-hubOut .l-ht").forEach((t) => { const r = t.getBoundingClientRect(), x = r.left - H.left, y = r.top - H.top + r.height / 2, mx = (sr + x) / 2; d += `<path d="M${sr} ${sy}C${mx} ${sy} ${mx} ${y} ${x} ${y}"/>`; });
        svg.innerHTML = d;
      };
      addEventListener("resize", hubLines); cleanups.push(() => removeEventListener("resize", hubLines));
      document.fonts?.ready.then(hubLines); const hubT = setTimeout(hubLines, 600); cleanups.push(() => clearTimeout(hubT));
      if (!reduced) {
        gsap.from("#l-hub .l-ht", { opacity: 0, y: 16, stagger: 0.07, duration: 0.8, ease: "expo.out", scrollTrigger: { trigger: "#l-hub", start: "top 80%" }, onComplete: hubLines });
        gsap.from("#l-hubShare", { scale: 0.94, opacity: 0, duration: 1, ease: "expo.out", scrollTrigger: { trigger: "#l-hub", start: "top 80%" } });
        gsap.from("#l-proof .r", { opacity: 0, x: -16, stagger: 0.12, duration: 0.8, ease: "expo.out", scrollTrigger: { trigger: "#l-proof", start: "top 85%" } });
        gsap.fromTo("#l-giant", { yPercent: 40, opacity: 0 }, { yPercent: 0, opacity: 1, ease: "none", scrollTrigger: { trigger: "#l-giant", start: "top bottom", end: "bottom bottom", scrub: true } });
      }

      // ----- how it works: steps light up as each device passes the middle; devices tilt upright as they arrive -----
      q(".l-panel").forEach((pn, i) => ScrollTrigger.create({ trigger: pn, start: "top 55%", end: "bottom 55%", onToggle: (s) => s.isActive && q(".l-step").forEach((x, j) => x.classList.toggle("on", i === j)) }));
      if (!reduced) q(".l-device").forEach((d) => gsap.fromTo(d, { rotateX: 10, y: 60, scale: 0.94 }, { rotateX: 0, y: 0, scale: 1, ease: "none", scrollTrigger: { trigger: d, start: "top bottom", end: "center center", scrub: true } }));

      // ----- hero: the panel colour drifts lilac -> lemon -> peach -> sage -> rose as you scroll through the pinned hero -----
      if (!reduced) {
        const hl = q<HTMLElement>(".l-hero .l-lyr");
        const ht = gsap.timeline({ defaults: { ease: "none" }, scrollTrigger: { trigger: ".l-hero", start: "top top", end: "bottom bottom", scrub: true } });
        ht.to({}, { duration: 0.3 });
        hl.forEach((l, i) => { ht.to(l, { opacity: 1, duration: 0.7 }, 0.3 + i * 1); if (i > 0) ht.to(hl[i - 1], { opacity: 0, duration: 0.7 }, 0.3 + i * 1); });
        ht.to({}, { duration: 0.3 });
      }

      // ----- engrave: the panel carries on from the hero's rose into sky, aqua and iris while the brief is written -----
      if (!reduced) {
        const el4 = q<HTMLElement>(".l-engrave .l-lyr");
        gsap.set(el4[0], { opacity: 1 });
        const et = gsap.timeline({ defaults: { ease: "none" }, scrollTrigger: { trigger: ".l-engrave", start: "top top", end: "bottom bottom", scrub: true } });
        et.to({}, { duration: 0.2 });
        for (let i = 1; i < el4.length; i++) { et.to(el4[i], { opacity: 1, duration: 0.8 }, 0.2 + (i - 1) * 1); et.to(el4[i - 1], { opacity: 0, duration: 0.8 }, 0.2 + (i - 1) * 1); }
        et.to({}, { duration: 0.2 });
      }

      // ----- pre-flight: checks run, the health gauge fills, the sign button charges, all driven by scroll -----
      {
        const rowsEl = q<HTMLElement>(".l-pr"), steps = q(".l-pre-steps span"), lyrs = q<HTMLElement>(".l-pre .l-lyr");
        const arc = one<SVGPathElement>("#l-gArc"), dev = one<HTMLElement>("#l-preDev"), dotk = one<SVGCircleElement>("#l-gDot"), bef = one<SVGCircleElement>("#l-gBef");
        const w2 = (x: number, a: number, b: number) => Math.min(1, Math.max(0, (x - a) / (b - a)));
        const alen = arc.getTotalLength(), at = (f: number) => arc.getPointAtLength(f * alen);
        const b0 = at(1.62 / 3); bef.setAttribute("cx", String(b0.x)); bef.setAttribute("cy", String(b0.y));
        const spring = (x: number) => { const e = w2(x, 0, 1); return 1 - Math.pow(1 - e, 3) * Math.cos(e * 9) * (1 - e * 0.2); };
        const render = (p: number) => {
          rowsEl.forEach((r, i) => { const sc = w2(p, 0.03 + i * 0.1, 0.1 + i * 0.1), ok = sc >= 1; r.style.setProperty("--sc", String(sc)); r.classList.toggle("ok", ok); r.classList.toggle("spin", sc > 0 && !ok); });
          const g = w2(p, 0.42, 0.72), hf = 1.62 + 0.38 * Math.min(1.04, spring(g)), shown = Math.min(2.02, hf);
          one("#l-hf").textContent = Math.min(2, shown).toFixed(2); arc.style.strokeDashoffset = String(1 - hf / 3);
          const pt = at(Math.min(1, hf / 3)); dotk.setAttribute("cx", String(pt.x)); dotk.setAttribute("cy", String(pt.y));
          one("#l-hfNote").textContent = g > 0.98 ? "after 2.00 · estimate" : "before 1.62 · estimate";
          const s = w2(p, 0.76, 0.92), done = p > 0.94, ew = dev.querySelector<HTMLElement>(".l-sign")!.clientWidth - 58;
          one<HTMLElement>("#l-sKn").style.transform = `translateX(${(done ? 1 : s) * ew}px)`; one<HTMLElement>("#l-sFill").style.width = ((done ? 1 : s) * (ew + 52)) + "px";
          one("#l-sign").classList.toggle("done", done); one("#l-sLabel").textContent = done ? "Signed · one transaction" : s > 0 ? "Keep going…" : "Slide to sign";
          const idx = p < 0.4 ? 0 : p < 0.72 ? 1 : 2; steps.forEach((x, i) => x.classList.toggle("on", i === idx));
          one("#l-preState").textContent = p < 0.4 ? "Checking…" : p < 0.74 ? "Estimating health" : done ? "Ready" : "Review and sign";
          const a1 = w2(p, 0.3, 0.45), a2 = w2(p, 0.62, 0.77);
          lyrs[0].style.opacity = String(1 - a1); lyrs[1].style.opacity = String(a1 - a2); lyrs[2].style.opacity = String(a2);
          dev.style.transform = `perspective(1400px) rotateX(${(1 - w2(p, 0, 0.14)) * 9}deg) rotateY(${-5 + p * 8}deg) translateY(-50%)`;
        };
        if (reduced) { one<HTMLElement>(".l-pre").style.height = "auto"; one<HTMLElement>(".l-pre-card").style.position = "relative"; render(1); }
        else { render(0); ScrollTrigger.create({ trigger: ".l-pre", start: "top top", end: "bottom bottom", onUpdate: (s) => render(s.progress) }); }
      }

      // ----- shared credit: grant, spend, hit the limit, revoke, driven by scroll -----
      {
        const lg = q<HTMLElement>(".l-v3 .l-lyr"), card = one<HTMLElement>("#l-vc"), ban = one<HTMLElement>("#l-vban");
        const flip = one<HTMLElement>("#l-vflip"), shield = one<HTMLElement>("#l-shield"), vlock = one<HTMLElement>("#l-vlock"), coins = q<HTMLElement>(".l-v3 .l-vcoin"), orb1 = one<HTMLElement>("#l-orb1"), orb2 = one<HTMLElement>("#l-orb2");
        // the revoked card, cut into triangles that can fly apart
        const box = one<HTMLElement>("#l-shards"), cols = 4, rowsN = 3;
        const pt = (x: number, y: number) => [x * (100 / cols) + (x % cols ? Math.sin(x * 7 + y * 3) * 7 : 0), y * (100 / rowsN) + (y % rowsN ? Math.cos(x * 5 + y * 11) * 9 : 0)];
        const shards: { n: HTMLElement; x: number; y: number; seed: number }[] = [];
        box.textContent = "";
        for (let y = 0; y < rowsN; y++) for (let x = 0; x < cols; x++) {
          const a = pt(x, y), b = pt(x + 1, y), c = pt(x + 1, y + 1), d = pt(x, y + 1);
          for (const tri of (x + y) % 2 ? [[a, b, c], [a, c, d]] : [[a, b, d], [b, c, d]]) {
            const n = card.cloneNode(true) as HTMLElement;
            n.removeAttribute("id"); n.classList.add("rev");
            n.querySelector("#l-vsp")!.textContent = "30.00"; n.querySelector("#l-vused")!.textContent = "20.00 USED"; n.querySelector("#l-vpill")!.textContent = "Revoked";
            (n.querySelector("#l-vbar") as HTMLElement).style.width = "40%";
            n.querySelectorAll("[id]").forEach((e) => e.removeAttribute("id"));
            const cx = (tri[0][0] + tri[1][0] + tri[2][0]) / 3, cy = (tri[0][1] + tri[1][1] + tri[2][1]) / 3;
            n.style.clipPath = `polygon(${tri.map(([u, v]) => `${u}% ${v}%`).join(",")})`;
            n.style.transformOrigin = `${cx}% ${cy}%`;
            box.appendChild(n);
            shards.push({ n, x: (cx - 50) / 50, y: (cy - 50) / 50, seed: Math.sin(shards.length * 12.9898) });
          }
        }
        const out = (x: number) => 1 - Math.pow(1 - x, 3);
        const logs = q("#l-vlog .r"), stp = q(".l-v3-steps li");
        const w2 = (x: number, a: number, b: number) => Math.min(1, Math.max(0, (x - a) / (b - a)));
        const render = (p: number) => {
          const sg = w2(p, 0.27, 0.44), used = 20 * sg * sg * (3 - 2 * sg);
          one("#l-vsp").textContent = (50 - used).toFixed(2); one("#l-vused").textContent = used.toFixed(2) + " USED";
          one<HTMLElement>("#l-vbar").style.width = (used / 50) * 100 + "%"; one("#l-vm").textContent = "+" + used.toFixed(2) + " USDC";
          const cin = out(w2(p, 0, 0.17)), rej = p > 0.52 && p < 0.7, shake = rej ? Math.sin(p * 260) * 9 * (1 - w2(p, 0.54, 0.68)) : 0, rev = p > 0.8;
          // 1. grant: the card flies out of the distance, spinning
          flip.style.opacity = String(Math.min(1, w2(p, 0, 0.04) + (reduced ? 1 : 0.15)));
          flip.style.transform = `translate3d(${shake}px, ${(1 - cin) * 160}px, ${(1 - cin) * -900}px) rotateY(${(1 - cin) * -540}deg) rotateX(${(1 - cin) * 55}deg) rotateZ(${(1 - cin) * -18}deg)`;
          const wrap3 = flip.parentElement!; wrap3.style.transform = `rotateY(${-22 + p * 40}deg) rotateX(${12 - Math.sin(p * Math.PI) * 8}deg)`; card.style.setProperty("--sx", String(-60 + p * 220) + "%");
          // the limit, orbiting the card
          [orb1, orb2].forEach((o, i) => { o.style.opacity = String(w2(p, 0.1, 0.2) * (1 - w2(p, 0.8, 0.86))); o.style.transform = `rotateX(${i ? 68 : 80}deg) rotateY(${i ? 24 : -14}deg) rotateZ(${p * (i ? -620 : 900)}deg) scale(${0.6 + out(w2(p, 0.1, 0.24)) * 0.4})`; });
          orb1.style.setProperty("--used", (used / 50) * 360 + "deg"); orb1.classList.toggle("bad", rej);
          // 2. spend: coins stream to the merchant. 3. over the limit: they hit the shield and bounce back
          coins.forEach((c, i) => {
            const spend = w2(p, 0.27 + i * 0.008, 0.37 + i * 0.008), over = w2(p, 0.52 + i * 0.006, 0.64 + i * 0.006), back = over > 0.5;
            const u = spend > 0 && spend < 1 ? spend : over > 0 && over < 1 ? (back ? 0.5 - (over - 0.5) : over) * 0.9 : -1;
            if (u < 0) { c.style.opacity = "0"; return; }
            const s = Math.sin(i * 7.3), arc = Math.sin(u * Math.PI), lift = innerWidth > 900 ? 1 : 0.4; // keep coins off the heading on phones
            c.style.opacity = String(Math.min(1, u * 8, (1 - u) * 8) || (back ? 0.9 : 0));
            c.style.left = 45 + u * 55 + s * 7 * arc + "%"; c.style.top = 55 - u * 62 * (0.4 + lift * 0.6) - arc * (18 + s * 14) * lift + (back ? (over - 0.5) * 120 * Math.abs(s) : 0) + "%";
            c.style.transform = `translateZ(${60 + arc * (170 + s * 90) * lift}px) rotateY(${u * 900 + i * 40}deg) rotateZ(${s * 30}deg) scale(${1 + arc * 0.35})`;
            c.classList.toggle("bad", back);
          });
          const sh = out(w2(p, 0.5, 0.55)) * (1 - w2(p, 0.68, 0.73));
          shield.style.opacity = String(sh); shield.style.transform = `translate(-50%, -50%) translateZ(${130 + (1 - sh) * 500}px) rotateY(${-14 + shake}deg) scale(${1.6 - sh * 0.6})`;
          // 4. revoke: the card shatters
          const br = out(w2(p, 0.8, 0.95)), broken = p > 0.8;
          card.style.opacity = broken ? "0" : "1"; box.style.visibility = broken ? "visible" : "hidden";
          flip.querySelectorAll<HTMLElement>(".l-vedge, .l-vback").forEach((e) => (e.style.opacity = broken ? "0" : "1"));
          shards.forEach((s) => { s.n.style.transform = `translate3d(${s.x * br * 62 + s.seed * br * 18}px, ${s.y * br * 70 + br * br * 34 * Math.abs(s.seed)}px, ${br * (50 + s.seed * 140)}px) rotateX(${br * s.y * -55 + br * s.seed * 30}deg) rotateY(${br * s.x * 60}deg) rotateZ(${br * s.seed * 24}deg)`; });
          vlock.style.opacity = String(br); vlock.style.transform = `translate(-50%, -50%) translateZ(${240 - br * 40}px) scale(${2.4 - br * 1.4}) rotateY(${(1 - br) * 180}deg)`;
          card.classList.toggle("rev", rev); card.classList.toggle("bad", rej);
          one("#l-vpill").textContent = rev ? "Revoked" : rej ? "Rejected" : "Active";
          ban.className = "l-vban l-mono" + (rej || rev ? " bad on" : p > 0.42 && p < 0.52 ? " ok on" : "");
          ban.textContent = rev ? "Rejected · LineRevoked (#2)" : rej ? "Rejected · over the limit (#4)" : p > 0.42 && p < 0.52 ? "Paid · 20 USDC" : "";
          [0.07, 0.45, 0.6, 0.87].forEach((s, i) => logs[i].classList.toggle("on", p > s));
          const idx = p < 0.25 ? 0 : p < 0.5 ? 1 : p < 0.75 ? 2 : 3; stp.forEach((x, i) => x.classList.toggle("on", i === idx));
          const a = w2(p, 0.18, 0.3), b = w2(p, 0.43, 0.55), c = w2(p, 0.68, 0.8);
          lg[0].style.opacity = String(1 - a); lg[1].style.opacity = String(a - b); lg[2].style.opacity = String(b - c); lg[3].style.opacity = String(c);
        };
        if (reduced) { one<HTMLElement>(".l-v3").style.height = "auto"; one<HTMLElement>(".l-v3-card").style.position = "relative"; render(0.5); }
        else { render(0); ScrollTrigger.create({ trigger: ".l-v3", start: "top top", end: "bottom bottom", onUpdate: (s) => render(s.progress) }); }
      }

      // ----- how it works: one device, three screens, driven by scroll -----
      {
        const scr = q(".l-hs"), tx = q(".l-hw-t > div"), dots = q(".l-hw-bar span"), rows2 = q(".l-hs.s2 .rw2"), lg = q<HTMLElement>(".l-hw .l-lyr"), dev = one<HTMLElement>("#l-hwd");
        const w2 = (x: number, a: number, b: number) => Math.min(1, Math.max(0, (x - a) / (b - a)));
        const render = (p: number) => {
          const s = p < 0.33 ? 0 : p < 0.66 ? 1 : 2, qq = (p - s / 3) * 3;
          scr.forEach((x, i) => x.classList.toggle("on", i === s)); tx.forEach((x, i) => x.classList.toggle("on", i === s)); dots.forEach((x, i) => x.classList.toggle("on", i === s));
          one<HTMLElement>("#l-hwBar").style.transform = `scaleX(${p})`;
          one("#l-hwBtn").classList.toggle("press", s === 0 && qq > 0.35); one("#l-hwRing").classList.toggle("ok", s === 0 && qq > 0.55); one("#l-hwOk").classList.toggle("in", s === 0 && qq > 0.6);
          rows2.forEach((r, i) => r.classList.toggle("in", s === 1 && qq > 0.08 + i * 0.13));
          const sg = s === 2 ? w2(qq, 0.05, 0.5) : 0, done = s === 2 && qq > 0.55;
          one<SVGCircleElement>("#l-hwSr").style.strokeDashoffset = String(1 - sg); one("#l-hwSgn").classList.toggle("done", done); one("#l-hwSl").textContent = done ? "Signed" : sg > 0 ? "Waiting for signature…" : "Sign with Varial"; one("#l-hwRc").classList.toggle("in", done);
          const a1 = w2(p, 0.27, 0.4), a2 = w2(p, 0.6, 0.73); lg[0].style.opacity = String(1 - a1); lg[1].style.opacity = String(a1 - a2); lg[2].style.opacity = String(a2);
          dev.style.transform = `perspective(1400px) rotateX(${(1 - w2(p, 0, 0.1)) * 8}deg) rotateY(${-4 + p * 8}deg) translateY(-50%)`;
        };
        if (reduced) { one<HTMLElement>(".l-hw").style.height = "auto"; one<HTMLElement>(".l-hw-card").style.position = "relative"; render(0.9); }
        else { render(0); ScrollTrigger.create({ trigger: ".l-hw", start: "top top", end: "bottom bottom", onUpdate: (st) => render(st.progress) }); }
      }

      // ----- one transaction, four steps, scrubbed by scroll -----
      if (!reduced) {
        const S = { aDebt: 100.1006, aColl: 3000, bDebt: 0, bColl: 0, borrow: 0, repay: 0, out: 0, inn: 0 };
        const stage = one<HTMLElement>(".l-stage"), svgEl = one<SVGSVGElement>(".l-wires");
        const wires = { borrow: one<SVGPathElement>("#l-w-borrow"), repay: one<SVGPathElement>("#l-w-repay"), out: one<SVGPathElement>("#l-w-out"), inn: one<SVGPathElement>("#l-w-in") };
        const toks = { borrow: q<HTMLElement>(".t-borrow"), repay: q<HTMLElement>(".t-repay"), out: q<HTMLElement>(".t-out"), inn: q<HTMLElement>(".t-in") };
        const lens = { borrow: wires.borrow.getTotalLength(), repay: wires.repay.getTotalLength(), out: wires.out.getTotalLength(), inn: wires.inn.getTotalLength() };
        const place = (k: keyof typeof wires) => {
          const w = wires[k], len = lens[k], p = S[k];
          w.style.strokeDashoffset = String(1 - Math.min(1, p * 1.25));
          toks[k].forEach((tk, i) => {
            const u = p - i * 0.07, on = u > 0 && u < 1;
            if (!on) { tk.style.opacity = "0"; return; }
            const pt = w.getPointAtLength(u * len), fade = Math.min(1, u * 8, (1 - u) * 8);
            tk.style.left = pt.x / 10 + "%"; tk.style.top = pt.y / 4 + "%"; tk.style.opacity = String(fade * (1 - i * 0.12)); tk.style.transform = `scale(${1 - i * 0.11})`;
          });
        };
        void svgEl; void stage;
        const f = (n: number, p = 2) => n.toLocaleString("en-US", { minimumFractionDigits: p, maximumFractionDigits: p });
        const cache = new Map<string, string>(); const ids = new Map<string, HTMLElement>();
        const gx = (id: string) => { let n = ids.get(id); if (!n) { n = one<HTMLElement>(id); ids.set(id, n); } return n; };
        const txt = (id: string, v: string) => { if (cache.get("t" + id) !== v) { cache.set("t" + id, v); gx(id).textContent = v; } };
        const sty = (id: string, v: string) => { if (cache.get("s" + id) !== v) { cache.set("s" + id, v); gx(id).style.transform = v; } };
        const pop = (id: string, v: number) => { const c = v > 0 && v < 1 ? "var(--iris)" : ""; if (cache.get("c" + id) !== c) { cache.set("c" + id, c); gx(id).style.color = c; } };
        const paint = () => {
          txt("#l-aDebt", f(S.aDebt)); txt("#l-aColl", f(S.aColl, 0)); txt("#l-bDebt", f(S.bDebt)); txt("#l-bColl", f(S.bColl, 0));
          sty("#l-aDebtM", `scaleX(${(S.aDebt / 100.1006).toFixed(3)})`); sty("#l-aCollM", `scaleX(${(S.aColl / 3000).toFixed(3)})`);
          sty("#l-bDebtM", `scaleX(${(S.bDebt / 100.1006).toFixed(3)})`); sty("#l-bCollM", `scaleX(${(S.bColl / 3000).toFixed(3)})`);
          pop("#l-aDebt", S.aDebt / 100.1006); pop("#l-aColl", S.aColl / 3000); pop("#l-bDebt", S.bDebt / 100.1006); pop("#l-bColl", S.bColl / 3000);
          (Object.keys(wires) as (keyof typeof wires)[]).forEach(place);
        };
        paint();
        const caps = q("#l-mig .l-cap"), gate = one("#l-gate"), A = one("#l-poolA"), B = one("#l-poolB"), brk = one("#l-bracket"), st = q("#l-st4 span");
        const sw = q<HTMLElement>("#l-mig .l-sw"), lyr = q<HTMLElement>("#l-mig .l-lyr"), slot = one<HTMLElement>("#l-slot");
        let swWidths = sw.map((w) => w.offsetWidth);
        const measureSlot = () => { swWidths = sw.map((w) => w.offsetWidth); };
        const syncSlot = (t: number) => {
          if (!swWidths.length) return;
          let w = swWidths[0];
          for (let i = 0; i < swWidths.length - 1; i++) {
            const start = i + 0.78, end = i + 1.18;
            if (t >= end) { w = swWidths[i + 1]; }
            else if (t > start) {
              const p = (t - start) / (end - start);
              const ease = p * p * (3 - 2 * p);
              w = swWidths[i] + (swWidths[i + 1] - swWidths[i]) * ease;
              break;
            } else {
              break;
            }
          }
          slot.style.width = `${w.toFixed(1)}px`;
        };
        measureSlot(); syncSlot(0);
        gsap.set(caps[0], { autoAlpha: 1 }); gsap.set(sw[0], { autoAlpha: 1 }); gsap.set(lyr[0], { opacity: 1 });
        const hot = (a: boolean, b: boolean, busy: boolean) => { A.classList.toggle("hot", a); B.classList.toggle("hot", b); gate.classList.toggle("busy", busy); };
        const tl = gsap.timeline({ defaults: { ease: "none" }, scrollTrigger: { trigger: "#l-mig", start: "top top", end: "bottom bottom", scrub: true } });
        caps.forEach((c, i) => {
          if (i > 0) tl.fromTo(c, { autoAlpha: 0, y: 20 }, { autoAlpha: 1, y: 0, duration: 0.22 }, i + 0.04);
          if (i < caps.length - 1) tl.to(c, { autoAlpha: 0, y: -20, duration: 0.2 }, i + 0.78);
        });
        sw.forEach((w, i) => {
          if (i > 0) { tl.fromTo(w, { autoAlpha: 0, yPercent: 32, scale: 0.96 }, { autoAlpha: 1, yPercent: 0, scale: 1, duration: 0.26 }, i + 0.03); tl.fromTo(w.querySelector(".ic"), { scale: 0.7, rotate: -14 }, { scale: 1, rotate: 0, duration: 0.28 }, i + 0.09); }
          if (i < sw.length - 1) { tl.to(w, { autoAlpha: 0, yPercent: -16, duration: 0.2 }, i + 0.78); tl.to(lyr[i], { opacity: 0, duration: 0.38 }, i + 0.81); tl.to(lyr[i + 1], { opacity: 1, duration: 0.38 }, i + 0.81); }
        });
        tl.fromTo(brk, { scaleX: 0, opacity: 0 }, { scaleX: 1, opacity: 1, duration: 0.3 }, 0.02);
        tl.to(S, { borrow: 1, duration: 0.85 }, 0.1);
        tl.to(S, { repay: 1, duration: 0.85 }, 1.1);
        tl.to(S, { aDebt: 0, duration: 0.7 }, 1.35);
        tl.to(S, { out: 1, duration: 0.8 }, 2.05);
        tl.to(S, { aColl: 0, duration: 0.7 }, 2.2);
        tl.to(S, { inn: 1, duration: 0.8 }, 2.4);
        tl.to(S, { bColl: 3000, duration: 0.7 }, 2.7);
        tl.to(S, { bDebt: 100.1006, duration: 0.45 }, 3.0);
        tl.to(".l-wires .w.hot", { opacity: 0, duration: 0.3 }, 3.5);
        tl.fromTo(".l-stat", { opacity: 0.3, y: 8 }, { opacity: 1, y: 0, duration: 0.22, stagger: 0.14 }, 3.15);
        tl.fromTo("#l-flash", { opacity: 0 }, { opacity: 0.32, duration: 0.14 }, 3.85).to("#l-flash", { opacity: 0, duration: 0.22 }, 4.0);
        tl.to({}, { duration: 0.3 }, 4.35);
        const total = 4.65;
        const phases: [number, boolean, boolean, boolean][] = [[0, false, true, true], [1, true, false, true], [2, true, true, true], [3, false, true, false]];
        tl.eventCallback("onUpdate", () => {
          paint();
          const t = tl.time(), idx = t >= 3 ? 3 : t >= 2 ? 2 : t >= 1 ? 1 : 0, ph = phases[idx];
          syncSlot(t);
          hot(ph[1], ph[2], ph[3] && t < 3.3);
          st.forEach((s, i) => s.classList.toggle("on", i === idx));
          { const act = st[idx] as HTMLElement, fr = Math.min(1, Math.max(0, idx === 3 ? (t - 3) / 0.8 : t - idx)), px = act.offsetLeft + fr * act.offsetWidth;
            one<HTMLElement>("#l-st4Bar").style.width = px + "px"; one<HTMLElement>("#l-st4Dot").style.transform = `translate(${px - 5}px, -50%)`;
            const pl = one<HTMLElement>("#l-st4Pill"); pl.style.left = act.offsetLeft - 11 + "px"; pl.style.width = act.offsetWidth + 22 + "px"; }
          { const aOpen = S.aDebt > 0.01 || S.aColl > 1, bOpen = S.bDebt > 0.01 || S.bColl > 1;
            txt("#l-aHf", aOpen ? "1.62" : "—"); txt("#l-bHf", S.bDebt > 50 && S.bColl > 1500 ? "2.00" : "—");
            txt("#l-aSt", aOpen ? (S.aDebt < 100 ? "Closing" : "Position open") : "Closed"); txt("#l-bSt", bOpen ? (S.bDebt > 99.9 && S.bColl > 2999 ? "Position open" : "Opening") : "Empty");
            one("#l-poolA").classList.toggle("done", !aOpen); one("#l-poolB").classList.toggle("done", S.bDebt > 99.9 && S.bColl > 2999); }
          const sealed = t > 3.8; gate.classList.toggle("ok", t > 3.2); brk.classList.toggle("sealed", sealed);
          txt("#l-brLabel", sealed ? "Sealed · all checks passed" : "One transaction");
        });
        const onResizeSlot = () => { measureSlot(); syncSlot(tl.time()); };
        window.addEventListener("resize", onResizeSlot);
        cleanups.push(() => window.removeEventListener("resize", onResizeSlot));
        document.fonts?.ready.then(() => { if (!gone) { measureSlot(); syncSlot(tl.time()); } });
      } else {
        one<HTMLElement>("#l-mig").style.display = "none"; // the scroll-scrubbed sequence is motion only: How it works says the same in text
      }

      // ----- iOS Notification Center deck sink: outgoing page sinks back into depth as the next page crosses over it -----
      if (!reduced) {
        [
          [".l-hero", ".l-hero-card"],
          [".l-engrave", ".l-engrave-card"],
          [".l-v3", ".l-v3-card"],
          [".l-mig", ".l-mig-card"],
          [".l-hw", ".l-hw-card"],
          [".l-pre", ".l-pre-card"],
        ].forEach(([sec, card], idx) => {
          if (idx > 0) {
            gsap.fromTo(card,
              { scale: 0.955, yPercent: 2.5 },
              { scale: 1, yPercent: 0, ease: "none", scrollTrigger: { trigger: sec, start: "top bottom", end: "top top", scrub: true } }
            );
          }
          gsap.fromTo(card,
            { scale: 1, yPercent: 0, opacity: 1 },
            { scale: 0.88, yPercent: 24, opacity: 0.14, ease: "none", immediateRender: false, scrollTrigger: { trigger: sec, start: "bottom bottom", end: "bottom top", scrub: true } }
          );
        });
        [
          ["#l-checks", "#l-checks > .l-wrap"],
          [".l-statement", ".l-statement > .l-wrap"],
          ["#l-savings", "#l-savings > .l-wrap"],
          ["#l-more", "#l-more > .l-wrap"],
          [".l-proof-sec", ".l-proof-sec > .l-wrap"],
        ].forEach(([sec, inner]) => {
          gsap.fromTo(inner,
            { scale: 1, y: 0, opacity: 1 },
            { scale: 0.93, y: 52, opacity: 0.22, ease: "none", immediateRender: false, scrollTrigger: { trigger: sec, start: "bottom 72%", end: "bottom top", scrub: true } }
          );
        });
        gsap.fromTo(".l-cta",
          { scale: 1, y: 0, opacity: 1 },
          { scale: 0.92, y: 48, opacity: 0.25, ease: "none", immediateRender: false, scrollTrigger: { trigger: ".l-cta", start: "bottom 72%", end: "bottom top", scrub: true } }
        );
      }
    }, el);

    // ----- the 3D coin (loaded on demand) -----
    let disposeScene: (() => void) | null = null, gone = false;
    import("./scene").then((m) => { if (!gone) disposeScene = m.initScene(el, one<HTMLCanvasElement>("#l-stage"))?.dispose ?? null; });

    return () => {
      gone = true; disposeScene?.();
      cleanups.forEach((c) => c());
      ctx.revert(); ScrollTrigger.getAll().forEach((s) => s.kill());
      removeEventListener("scroll", onScroll);
      if (tick) gsap.ticker.remove(tick);
      lenis?.destroy();
      document.documentElement.classList.remove("lp-on");
    };
  }, []);

  return (
    <div ref={root} className={`lp ${sans.variable} ${mono.variable}`}>
      <canvas id="l-stage" aria-hidden="true" />

      <div className="l-nav" id="l-nav"><div className="l-wrap"><div className="l-nav-in">
        <Link className="l-logo" href="/"><Mark />SWITCH</Link>
        <nav className="l-links"><a href="#l-how">How it works</a><a href="#l-migrate">The move</a><a href="#l-checks">On-chain checks</a><a href="#l-savings">Savings</a><Link href="/proof">Proof</Link></nav>
        <div className="l-actions"><ThemeToggle variant="lp" /><Link className="l-btn l-line" href="/login">Connect wallet</Link><Link className="l-btn l-dark" href="/login">Launch app</Link></div>
      </div></div></div>

      <section className="l-hero">
        <div className="l-hero-card l-grain" id="l-hero">
          {[0, 1, 2, 3].map((i) => <div key={i} className={`l-lyr s${i}`} />)}
          <div className="l-hero-copy">
            <div className="l-badge l-mono"><b />Blend V2 on Stellar · live on Testnet</div>
            <h1 className="l-h1 l-rv">Switch pools.<br /><span className="l-soft">In one transaction.</span></h1>
            <p className="l-lede l-rv">SWITCH moves your whole Blend loan, debt and collateral together, from one pool to a better one. One signature, no cash to repay first, and every step is checked on chain.</p>
            <div className="l-ctas l-rv">
              <Link className="l-btn l-dark l-big" href="/login">Launch app <span className="l-dot"><Arrow /></span></Link>
              <a className="l-link" href="#l-engrave">How it works</a>
            </div>
          </div>
          <div className="l-hint l-mono">Scroll<i /></div>
        </div>
      </section>

      <section className="l-engrave" id="l-engrave">
        <div className="l-engrave-card l-grain">
          {[0, 1, 2, 3].map((i) => <div key={i} className={`l-lyr e${i}`} />)}
          <div className="l-engrave-copy">
            <h2 className="l-h2 l-rv">Read the position.<br /><span className="l-soft">Seal the move.</span></h2>
            <p className="l-rv">SWITCH reads your debt and collateral, checks the destination pool, and builds one intent with exact amounts, a minimum health factor and a short expiry. You sign it once.</p>
            <div className="l-brief l-rv">
              <div className="l-mono">Your move</div>
              <div className="l-q" id="l-q" />
              <div className="l-chips" id="l-chips"><span className="l-chip">REPAY 100.10 USDC</span><span className="l-chip">MOVE 3000 XLM</span><span className="l-chip">HEALTH ≥ 1.10</span><span className="l-chip soft">LEFT BEHIND 0</span></div>
            </div>
          </div>
          <div className="l-prog l-mono"><i><b id="l-progBar" /></i><span id="l-progLabel">Reading your position</span></div>
        </div>
      </section>

      <section className="l-v3" id="l-shared">
        <div className="l-v3-card l-grain">
          <div className="l-lyr e2" /><div className="l-lyr s0" /><div className="l-lyr s1" /><div className="l-lyr s3" />
          <div className="l-v3-copy">
            <div className="l-eyebrow l-mono">Shared credit</div>
            <h2 className="l-h2 l-rv">Share your credit.<br /><span className="l-soft">Keep the limit.</span></h2>
            <p>A capped, expiring credit line. One signature to spend. Revoke it any time.</p>
            <ol className="l-v3-steps"><li className="on"><b>1</b>Grant</li><li><b>2</b>Spend</li><li><b>3</b>Limit holds</li><li><b>4</b>Revoke</li></ol>
          </div>
          <div className="l-v3-stage">
            <div className="l-vc3d">
            <div className="l-orbit o1" id="l-orb1" aria-hidden="true"><i /></div><div className="l-orbit o2" id="l-orb2" aria-hidden="true"><i /></div>
            <div className="l-vflip" id="l-vflip">
            {[1, 2, 3, 4, 5].map((n) => <i key={n} className="l-vedge" style={{ transform: `translateZ(${-n * 2}px)` }} aria-hidden="true" />)}
            <div className="l-vback" aria-hidden="true"><i /><span className="l-mono">SHARED CREDIT · ENFORCED ON CHAIN</span></div>
            <div className="l-vc" id="l-vc">
              <div className="sheen" aria-hidden="true" />
              <div className="holo" aria-hidden="true" />
              <div className="tp"><span className="brand"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M5 9h10M12.5 6l3 3-3 3M19 15H9M11.5 12l-3 3 3 3" /></svg>SWITCH</span><span className="l-vpill l-mono" id="l-vpill">Active</span></div>
              <div className="mid"><svg className="emv" width="58" height="44" viewBox="0 0 58 44" aria-hidden="true"><defs><linearGradient id="gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f6e7b4" /><stop offset="0.5" stopColor="#d9b866" /><stop offset="1" stopColor="#a8873a" /></linearGradient></defs><rect x="1" y="1" width="56" height="42" rx="8" fill="url(#gold)" stroke="rgba(0,0,0,.25)" /><path d="M1 15h16M1 29h16M41 15h16M41 29h16M17 1v42M41 1v42M17 15h24M17 29h24" stroke="rgba(0,0,0,.28)" strokeWidth="1" fill="none" /></svg>
                <svg className="nfc" width="26" height="30" viewBox="0 0 26 30" fill="none" stroke="rgba(255,255,255,.8)" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 8c3 4 3 10 0 14M10 5c5 6 5 14 0 20M16 2c7 8 7 18 0 26" /></svg></div>
              <div className="sp"><b><i id="l-vsp">50.00</i><small>USDC</small></b></div>
              <div className="bar"><i id="l-vbar" /></div>
              <div className="ft l-mono"><span>DELEGATE<br />GD7N…3SYJ</span><span id="l-vused">0.00 USED</span><span>LIMIT 50<br />VALID 24H</span></div>
              <div className="lock" aria-hidden="true"><svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><rect x="5" y="11" width="14" height="9" rx="2.5" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg></div>
            </div>
            </div>
            <div className="l-shards" id="l-shards" aria-hidden="true" />
            <div className="l-shield" id="l-shield" aria-hidden="true"><b>50</b><span className="l-mono">LIMIT</span></div>
            <div className="l-vlock" id="l-vlock" aria-hidden="true"><svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="5" y="11" width="14" height="9" rx="2.5" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg></div>
            {Array.from({ length: 16 }, (_, n) => <i key={n} className="l-vcoin" aria-hidden="true">$</i>)}
            </div>
            <div className="l-merch"><span className="l-mono">Merchant</span><b id="l-vm">+0.00 USDC</b></div>
            <div className="l-vban l-mono" id="l-vban" />
            <div className="l-vlog" id="l-vlog">
              {V3.map(([what, hash, , bad]) => (
                <a className={bad ? "r bad" : "r"} key={hash} href={EXPLORER + hash} target="_blank" rel="noreferrer"><i />{what}<span>{hash.slice(0, 8)}… ↗</span></a>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="l-mig" id="l-mig">
        <div id="l-migrate" style={{ position: "absolute", top: 0 }} />
        <div className="l-mig-card">
         <div className="l-vpanel l-grain">
          {[0, 1, 2, 3].map((i) => <div key={i} className={`l-lyr s${i}`} />)}
          <h2 className="l-vh"><span className="l-slot" id="l-slot">{STEP_WORDS.map((w, i) => <span key={w} className="l-sw"><span className="ic"><Candy k={i} /></span>{w}</span>)}</span><span className="l-vh-rest">in one transaction.</span></h2>
          {STEP_COPY.map((p, i) => <div key={i} className="l-cap"><div className="l-eyebrow l-mono">Step {i + 1} of 4</div><p>{p}</p></div>)}
          <div className="l-stage">
            <div className="l-bracket" id="l-bracket"><i /><span className="l-mono" id="l-brLabel">One transaction</span></div>
            <svg className="l-wires" viewBox="0 0 1000 400" preserveAspectRatio="none" aria-hidden="true">
              <path className="w" d="M755 156 C 655 6, 582 36, 542 184" /><path className="w hot" id="l-w-borrow" d="M755 156 C 655 6, 582 36, 542 184" pathLength="1" />
              <path className="w" d="M458 184 C 418 36, 345 6, 245 156" /><path className="w hot" id="l-w-repay" d="M458 184 C 418 36, 345 6, 245 156" pathLength="1" />
              <path className="w" d="M245 270 C 345 418, 418 390, 460 248" /><path className="w hot" id="l-w-out" d="M245 270 C 345 418, 418 390, 460 248" pathLength="1" />
              <path className="w" d="M540 248 C 582 390, 655 418, 755 270" /><path className="w hot" id="l-w-in" d="M540 248 C 582 390, 655 418, 755 270" pathLength="1" />
            </svg>
            <div className="l-pool a" id="l-poolA"><i className="edge" aria-hidden="true" />
              <div className="ph"><span className="av">A</span><h4>Pool A</h4><span className="role l-mono">source</span></div>
              <div className="l-mono lab">Debt</div><div className="v"><span id="l-aDebt">100.10</span><small>USDC</small></div><div className="m"><i id="l-aDebtM" className="m-debt" style={{ width: "100%" }} /></div>
              <div className="l-mono lab">Collateral</div><div className="v"><span id="l-aColl">3,000</span><small>XLM</small></div><div className="m"><i id="l-aCollM" className="m-coll" style={{ width: "100%" }} /></div>
              <div className="pf"><div className="hf"><span className="l-mono">Health</span><b id="l-aHf">1.62</b></div><div className="stt"><i className="d" /><span id="l-aSt">Position open</span></div></div></div>
            <div className="l-gate" id="l-gate"><i className="spin" /><span className="gm"><Mark s={68} /><em className="l-mono">Router</em></span></div>
            <div className="l-pool b" id="l-poolB"><i className="edge" aria-hidden="true" />
              <div className="ph"><span className="av">B</span><h4>Pool B</h4><span className="role l-mono">destination</span></div>
              <div className="l-mono lab">Debt</div><div className="v"><span id="l-bDebt">0.00</span><small>USDC</small></div><div className="m"><i id="l-bDebtM" className="m-debt" style={{ width: "100%", transform: "scaleX(0)" }} /></div>
              <div className="l-mono lab">Collateral</div><div className="v"><span id="l-bColl">0</span><small>XLM</small></div><div className="m"><i id="l-bCollM" className="m-coll" style={{ width: "100%", transform: "scaleX(0)" }} /></div>
              <div className="pf"><div className="hf"><span className="l-mono">Health</span><b id="l-bHf">—</b></div><div className="stt"><i className="d" /><span id="l-bSt">Empty</span></div></div></div>
            {["borrow", "repay"].flatMap((f) => [0, 1, 2, 3, 4, 5].map((n) => <span key={f + n} className={`l-tok u t-${f}`} />))}
            {["out", "in"].flatMap((f) => [0, 1, 2, 3, 4, 5].map((n) => <span key={f + n} className={`l-tok x t-${f}`} />))}
          </div>
         </div>
         <div className="l-strip">
          <svg className="l-notch" viewBox="0 0 1440 62" preserveAspectRatio="none" aria-hidden="true"><path d="M0 62 H1062 C1092 62 1098 54 1116 34 C1138 9 1146 1 1178 1 H1440 V62 Z" /></svg>
          <div className="l-shint l-mono">↓ Keep scrolling</div>
          <div className="l-strip-in">
            <div className="l-strip-t">Nothing left<br />behind.</div>
            <div className="l-st4 l-mono" id="l-st4"><i><b id="l-st4Bar" /></i><div className="l-st4-pill" id="l-st4Pill" /><div className="l-st4-dot" id="l-st4Dot" /><span className="on">Borrow</span><span>Repay</span><span>Move</span><span>Verify</span></div>
            <div className="l-stats">
              <div className="l-stat"><b>0</b><span>Source debt left</span></div>
              <div className="l-stat"><b>0</b><span>Router balance</span></div>
              <div className="l-stat"><b>≥1.10</b><span>Health you chose</span></div>
            </div>
          </div>
         </div>
         <div className="l-flash" id="l-flash" />
        </div>
      </section>



      <section className="l-hw" id="l-how">
        <div className="l-hw-card l-grain">
          <div className="l-lyr e1" /><div className="l-lyr s0" /><div className="l-lyr s1" />
          <div className="l-hw-copy">
            <div className="l-eyebrow l-mono">How it works</div>
            <div className="l-hw-t">
              <div className="on"><div className="k l-mono">01 · Connect</div><h3>Your wallet<br />is the login.</h3><p>Varial (formerly Freighter) on Testnet. No account, no password.</p></div>
              <div><div className="k l-mono">02 · Review</div><h3>See exactly<br />what moves.</h3><p>Every amount, pool and limit, before you sign.</p></div>
              <div><div className="k l-mono">03 · Sign once</div><h3>Then you are<br />on the new pool.</h3><p>One transaction, one receipt, one Explorer link.</p></div>
            </div>
            <div className="l-hw-bar l-mono"><i><b id="l-hwBar" /></i><span className="on">01</span><span>02</span><span>03</span></div>
          </div>
          <div className="l-hwd" id="l-hwd">
            <div className="wb"><i /><i /><i /><span className="l-mono">switch · Testnet</span></div>
            <div className="ws">
              <div className="l-hs s1 on">
                <div className="ring" id="l-hwRing"><Finger /></div>
                <h4>Connect your wallet</h4>
                <div className="btn" id="l-hwBtn">Connect Varial</div>
                <div className="chipok l-mono" id="l-hwOk">✓ Wallet connected · Testnet</div>
              </div>
              <div className="l-hs s2">
                <div className="l-mono tp2">Review · needs your signature</div>
                <h4>Pool A → Pool B</h4>
                {[["Repay on A", "100.10 USDC"], ["Withdraw from A", "3000 XLM"], ["Deposit on B", "3000 XLM"], ["Minimum health", "≥ 1.10"], ["Expires", "about 10 min"]].map(([a, b]) => <div className="rw2" key={a}><span>{a}</span><b className="l-mono">{b}</b></div>)}
              </div>
              <div className="l-hs s3">
                <div className="l-mono tp2">Receipt</div>
                <div className="sgn" id="l-hwSgn"><svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="16" className="r0" /><circle cx="20" cy="20" r="16" className="r1" id="l-hwSr" pathLength="1" /></svg><span id="l-hwSl">Sign with Varial</span></div>
                <div className="rc" id="l-hwRc"><div className="big">100.10<small> USDC</small></div><div className="sub">Debt now on Pool B · health 2.00</div>
                  <div className="rw2"><span>Source debt</span><b className="l-mono">0</b></div><div className="rw2"><span>Router balance</span><b className="l-mono">0</b></div>
                  <div className="ex l-mono">View on Explorer ↗</div></div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="l-sec" id="l-checks"><div className="l-wrap">
        <div className="l-hglass" style={{ marginBottom: 72 }}><div className="l-eyebrow l-mono">On-chain checks</div><h2 className="l-h2 l-rv">Three rules.<br /><span className="l-soft">Enforced in the contract.</span></h2></div>
        <div className="l-gcards">
          <div className="l-gcard"><div className="inner" /><div className="l-gvis"><div className="l-fp"><Finger /><i className="scan" /></div></div><div className="k l-mono">01 — Authorisation</div><h3>Only you can start it.</h3><p>The router needs the borrower&apos;s own signature, and the receiver only accepts a call from the destination pool with a matching single-use context.</p></div>
          <div className="l-gcard"><div className="inner" /><div className="l-gvis"><div className="l-wlist" id="l-wlist"><span>XLM price <i>12 S</i></span><span>USDC price <i>12 S</i></span><span>Reference oracle <i>40 S</i></span></div></div><div className="k l-mono">02 — Fresh prices</div><h3>No stale oracle, ever.</h3><p>Both prices on the destination must exist, be positive, not be from the future, and be recent, before the pool is even called.</p></div>
          <div className="l-gcard"><div className="inner" /><div className="l-gvis"><div className="l-zero"><span>Source debt <i>0</i></span><span>Router balance <i>0</i></span><span>Receiver balance <i>0</i></span></div></div><div className="k l-mono">03 — Nothing left behind</div><h3>Zero, or it reverts.</h3><p>After the pool returns, the source debt must be zero and the router and receiver must hold no tokens, per token. Anything else undoes the transaction.</p></div>
        </div>
      </div></section>

      <section className="l-statement"><div className="l-wrap"><p id="l-statement">Your loan should move as easily as <em>your money</em> does: in one step, with the checks built in, and nothing left to trust but the contract.</p><span className="sig l-mono">SWITCH · Stellar Testnet · unaudited</span></div></section>

      <section className="l-sec" id="l-savings" style={{ paddingTop: 40 }}><div className="l-wrap">
        <div className="l-split"><div className="l-hglass"><div className="l-eyebrow l-mono">Why move</div><h2 className="l-h2 l-rv">What could a move<br /><span className="l-soft">save you?</span></h2></div>
          <p>Pools price borrowing differently. Slide the numbers to see what a lower rate is worth over a year. This is plain arithmetic, not a quote: the app shows live rates before you sign.</p></div>
        <div className="l-nums" id="l-nums">
          <div className="l-n"><div className="v" data-to="1"><small>tx</small></div><p>One signature moves debt and collateral together.</p></div>
          <div className="l-n"><div className="v" data-to="0"><small>USDC</small></div><p>No repay capital needed first: a flash loan on the destination covers it.</p></div>
          <div className="l-n"><div className="v" data-to="3"><small>checks</small></div><p>Authorisation, fresh prices, nothing left behind. Any failure reverts it all.</p></div>
          <div className="l-n"><div className="v" data-to="49"><small>tests</small></div><p>27 contract tests on a real Blend V2 pool stack and 22 SDK tests.</p></div>
        </div>
        <div className="l-fee">
          <div className="l-fee-in"><h3>Your loan.</h3>
            <div className="l-ctl"><div className="lab"><span className="l-mono" style={{ color: "var(--faint)" }}>Debt moved</span><b id="l-depV">$1,000</b></div><input id="l-dep" type="range" min="0" max="100" defaultValue="33" aria-label="Debt moved" /></div>
            <div className="l-ctl"><div className="lab"><span className="l-mono" style={{ color: "var(--faint)" }}>Pool A borrow rate</span><b id="l-raV">9.0%</b></div><input id="l-ra" type="range" min="10" max="200" defaultValue="90" aria-label="Pool A rate" /></div>
            <div className="l-ctl"><div className="lab"><span className="l-mono" style={{ color: "var(--faint)" }}>Pool B borrow rate</span><b id="l-rbV">5.5%</b></div><input id="l-rb" type="range" min="10" max="200" defaultValue="55" aria-label="Pool B rate" /></div>
          </div>
          <div className="l-fee-out">
            <div><div className="l-mono" style={{ color: "var(--ink-2)" }}>You would save a year</div><div className="big" id="l-saved" style={{ marginTop: 14 }}>$35</div><div id="l-permonth" style={{ color: "var(--ink-2)", marginTop: 8 }} /></div>
            <div><div className="l-feebar"><i id="l-barKeep" className="m-debt" /><i id="l-barSave" className="m-coll" /></div>
              <div className="l-rows"><div className="r"><span>Interest a year on Pool A</span><span id="l-costA" /></div><div className="r"><span>Interest a year on Pool B</span><span id="l-costB" /></div></div>
              <p className="l-note">Illustrative. Rates move every block, and a move also costs a small Testnet network fee. Not financial advice.</p></div>
          </div>
        </div>
      </div></section>


      <section className="l-pre" id="l-vault">
        <div className="l-pre-card l-grain">
          <div className="l-lyr e3" /><div className="l-lyr s1" /><div className="l-lyr s2" />
          <div className="l-pre-copy">
            <div className="l-eyebrow l-mono">Know before you move</div>
            <h2 className="l-h2 l-rv">See the move<br /><span className="l-soft">before you sign it.</span></h2>
            <p>SWITCH reads your position on the source pool, checks the destination&apos;s oracle, liquidity and health factor, and shows the exact amounts you will sign. Estimates are labelled as estimates, and the contract re-checks everything when it runs.</p>
            <div className="l-pre-steps l-mono"><span className="on"><i />Route check</span><span><i />Health</span><span><i />Signature</span></div>
          </div>
          <div className="l-pre-dev" id="l-preDev">
            <div className="l-pre-h l-mono"><span><b className="dot" />Pre-flight</span><span id="l-preState">Checking…</span></div>
            <div className="l-pre-rows">
              {[["Destination oracle", "fresh · under 30 min"], ["Liquidity for the new debt", "enough"], ["Health after the move", "≥ your minimum"], ["Source debt afterwards", "0"]].map(([n, v]) => (
                <div className="l-pr" key={n}><i className="sp" /><b>{n}</b><span>{v}</span><u className="sc" /></div>
              ))}
            </div>
            <div className="l-gauge">
              <svg viewBox="0 0 200 118" aria-hidden="true">
                <defs><linearGradient id="l-gg" gradientUnits="userSpaceOnUse" x1="20" y1="0" x2="180" y2="0"><stop offset="0" stopColor="var(--iris)" /><stop offset="1" stopColor="var(--emerald, #38d9a9)" /></linearGradient></defs>
                <g className="ticks"><line key={0} x1="16.00" y1="100.00" x2="6.00" y2="100.00" /><line key={1} x1="16.46" y1="91.22" x2="10.49" y2="90.59" /><line key={2} x1="17.84" y1="82.54" x2="11.97" y2="81.29" /><line key={3} x1="20.11" y1="74.04" x2="14.40" y2="72.19" /><line key={4} x1="23.26" y1="65.83" x2="17.78" y2="63.39" /><line key={5} x1="27.25" y1="58.00" x2="18.59" y2="53.00" /><line key={6} x1="32.04" y1="50.63" x2="27.19" y2="47.10" /><line key={7} x1="37.58" y1="43.79" x2="33.12" y2="39.78" /><line key={8} x1="43.79" y1="37.58" x2="39.78" y2="33.12" /><line key={9} x1="50.63" y1="32.04" x2="47.10" y2="27.19" /><line key={10} x1="58.00" y1="27.25" x2="53.00" y2="18.59" /><line key={11} x1="65.83" y1="23.26" x2="63.39" y2="17.78" /><line key={12} x1="74.04" y1="20.11" x2="72.19" y2="14.40" /><line key={13} x1="82.54" y1="17.84" x2="81.29" y2="11.97" /><line key={14} x1="91.22" y1="16.46" x2="90.59" y2="10.49" /><line key={15} x1="100.00" y1="16.00" x2="100.00" y2="6.00" /><line key={16} x1="108.78" y1="16.46" x2="109.41" y2="10.49" /><line key={17} x1="117.46" y1="17.84" x2="118.71" y2="11.97" /><line key={18} x1="125.96" y1="20.11" x2="127.81" y2="14.40" /><line key={19} x1="134.17" y1="23.26" x2="136.61" y2="17.78" /><line key={20} x1="142.00" y1="27.25" x2="147.00" y2="18.59" /><line key={21} x1="149.37" y1="32.04" x2="152.90" y2="27.19" /><line key={22} x1="156.21" y1="37.58" x2="160.22" y2="33.12" /><line key={23} x1="162.42" y1="43.79" x2="166.88" y2="39.78" /><line key={24} x1="167.96" y1="50.63" x2="172.81" y2="47.10" /><line key={25} x1="172.75" y1="58.00" x2="181.41" y2="53.00" /><line key={26} x1="176.74" y1="65.83" x2="182.22" y2="63.39" /><line key={27} x1="179.89" y1="74.04" x2="185.60" y2="72.19" /><line key={28} x1="182.16" y1="82.54" x2="188.03" y2="81.29" /><line key={29} x1="183.54" y1="91.22" x2="189.51" y2="90.59" /><line key={30} x1="184.00" y1="100.00" x2="194.00" y2="100.00" /></g>
                <path d="M20 100 A80 80 0 0 1 180 100" className="bg" pathLength="1" />
                <path d="M20 100 A80 80 0 0 1 180 100" className="zone z1" pathLength="1" />
                <path d="M20 100 A80 80 0 0 1 180 100" className="zone z2" pathLength="1" />
                <path d="M20 100 A80 80 0 0 1 180 100" className="fg" id="l-gArc" pathLength="1" />
                <circle id="l-gBef" r="4" className="bef" /><circle id="l-gDot" r="6.5" className="dotk" />
                <line x1="72.3" y1="37.9" x2="62.6" y2="15.9" className="tick" />
                <text x="46" y="11" className="tl">min 1.10</text>
              </svg>
              <div className="gv"><b id="l-hf">1.62</b><span className="l-mono" id="l-hfNote">before 1.62 · estimate</span></div>
            </div>
            <div className="l-sign" id="l-sign"><i className="fill" id="l-sFill" /><i className="kn" id="l-sKn"><svg viewBox="0 0 24 24" fill="none" stroke="#14121c" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h13M13 6l6 6-6 6" /></svg></i><span id="l-sLabel">Slide to sign</span></div>
          </div>
        </div>
      </section>

      <section className="l-sec" id="l-more" style={{ paddingTop: 40 }}><div className="l-wrap">
        <div className="l-hglass" style={{ marginBottom: 56 }}><div className="l-eyebrow l-mono">Beyond the switch</div><h2 className="l-h2 l-rv">One position.<br /><span className="l-soft">Four ways to use it.</span></h2></div>
        <div className="l-hub" id="l-hub">
          <svg className="flow" id="l-flow" aria-hidden="true" />
          <div><div className="colh l-mono">Ways in</div><div className="stk" id="l-hubIn">
            <div className="l-ht"><div className="ic"><Wallet /></div><div><b>Varial wallet</b><small>Formerly Freighter · Testnet</small></div><span className="st">Live</span></div>
            <div className="l-ht"><div className="ic"><Finger /></div><div><b>Passkey wallet</b><small>Experimental, unaudited</small></div><span className="st">Beta</span></div>
            <div className="l-ht"><div className="ic"><Shield /></div><div><b>Sponsor vault</b><small>Collateral others can spend against</small></div><span className="st">Live</span></div>
          </div></div>
          <div className="l-share" id="l-hubShare">
            <div className="tp"><span className="l-mono">Blend V2 position</span><div className="coin" /></div>
            <h4>Health factor</h4><div className="v">2.00</div>
            <div className="bar"><i className="m-debt" style={{ width: "40%" }} /><i className="m-coll" style={{ width: "60%" }} /></div>
            <div className="lg l-mono"><span>Debt</span><span>Collateral</span></div>
            <div className="sealed"><Shield /> Checked on chain</div>
          </div>
          <div><div className="colh l-mono">Ways to use it</div><div className="stk" id="l-hubOut">
            <div className="l-ht"><div className="ic"><Swap /></div><div><b>Switch pools</b><small>The whole loan, one signature</small></div><span className="st">Live</span></div>
            <div className="l-ht"><div className="ic"><Coin /></div><div><b>Pay with credit</b><small>Cash first, borrow the rest</small></div><span className="st">Live</span></div>
            <div className="l-ht"><div className="ic"><Shield /></div><div><b>Cashflow Shield</b><small>Repay to a target health</small></div><span className="st">Live</span></div>
            <div className="l-ht"><div className="ic"><Wallet /></div><div><b>Delegated credit lines</b><small>Capped, revocable, one signature</small></div><span className="st">Live</span></div>
          </div></div>
        </div>
        <div className="l-hub-foot"><span><b>Testnet only</b> · unaudited</span><span><b>No custody</b> · the router never holds funds</span><span><b>Reverts</b> · with the reason, on chain</span></div>
      </div></section>

      <section className="l-sec l-proof-sec" style={{ paddingTop: 40 }}><div className="l-wrap">
        <div className="l-hglass" style={{ marginBottom: 48 }}><div className="l-eyebrow l-mono">Proof</div><h2 className="l-h2 l-rv">Real transactions.<br /><span className="l-soft">Open any of them.</span></h2></div>
        <div className="l-log" id="l-proof" style={{ maxWidth: 860 }}>
          {PROOFS.map(([what, hash, note]) => (
            <div className="r" key={hash}><b><i />{what}</b><a href={EXPLORER + hash} target="_blank" rel="noreferrer"><span>{note} · {hash.slice(0, 8)}… ↗</span></a></div>
          ))}
        </div>
        <p style={{ marginTop: 20, color: "var(--muted)" }}>More on the <Link href="/proof" className="l-proof-link">proof page</Link>, including transactions that failed a check and rolled back on purpose.</p>
      </div></section>

      <section className="l-cta l-grain">
        <div className="l-cta-glass">
          <h2 className="l-h2 l-rv">Ready to switch?</h2>
          <p className="l-rv">Connect Varial (formerly Freighter) on Stellar Testnet and see your own position, the route check and the exact transaction before you sign anything.</p>
          <div className="l-ctas l-rv"><Link className="l-btn l-dark l-big" href="/login">Launch app <span className="l-dot"><Arrow /></span></Link><Link className="l-link" href="/proof">See the proof</Link></div>
        </div>
      </section>

      <footer className="l-foot-wrap"><div className="l-wrap">
        <div className="l-foot">
          <div><Link className="l-logo" href="/"><Mark />SWITCH</Link><p className="tagl">Atomic Blend V2 loan migration on Stellar Testnet. Unaudited.</p></div>
          <div><h6>Product</h6><Link href="/login">Launch app</Link><a href="#l-how">How it works</a><a href="#l-checks">On-chain checks</a></div>
          <div><h6>Trust</h6><Link href="/proof">Proof</Link><a href="https://github.com/Div1912/SwiftX" target="_blank" rel="noreferrer">Source code</a></div>
          <div><h6>Network</h6><a href="https://stellar.expert/explorer/testnet" target="_blank" rel="noreferrer">Stellar Testnet</a><a href="https://varialwallet.com" target="_blank" rel="noreferrer">Varial (Freighter)</a></div>
        </div>
        <div className="l-giant" id="l-giant">SWITCH</div>
      </div></footer>
    </div>
  );
}
