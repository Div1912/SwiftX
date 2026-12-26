"use client";
import { STOP_AFTER, STOP_BYTE } from "../../../../sdk/chairs";

// The game stage: your loan is a coin sitting on Pool A. While the music plays it dances; when a ledger rolls under
// STOP_BYTE, Pool A cracks and you jump to Pool B. A ghost coin replays your rival's time beside you.
export type StageMode = "idle" | "drop" | "dance" | "crack" | "jumped" | "fell" | "sunk";

function Coin({ ghost, face }: { ghost?: boolean; face: "happy" | "scared" | "cool" | "sad" }) {
  const eye = face === "scared" ? 5 : 3.6;
  return (
    <svg viewBox="0 0 80 80" width="100%" height="100%" aria-hidden>
      <defs>
        <radialGradient id={ghost ? "gg" : "cg"} cx="35%" cy="30%" r="75%">
          <stop offset="0" stopColor={ghost ? "#ffffff" : "#fff3b0"} />
          <stop offset=".55" stopColor={ghost ? "#c9d4ff" : "#ffc93c"} />
          <stop offset="1" stopColor={ghost ? "#8a97d8" : "#e08e00"} />
        </radialGradient>
      </defs>
      <circle cx="40" cy="40" r="34" fill={`url(#${ghost ? "gg" : "cg"})`} stroke={ghost ? "#aab4ee" : "#b86e00"} strokeWidth="3" />
      <circle cx="40" cy="40" r="25" fill="none" stroke={ghost ? "#ffffff88" : "#fff6"} strokeWidth="2" />
      {face === "cool" ? <path d="M22 33h14v6a7 7 0 0 1-14 0zM44 33h14v6a7 7 0 0 1-14 0zM36 35h8" fill="#1b1b2b" stroke="#1b1b2b" strokeWidth="2" />
        : <><circle cx="30" cy="35" r={eye} fill="#1b1b2b" /><circle cx="50" cy="35" r={eye} fill="#1b1b2b" /></>}
      {face === "happy" || face === "cool" ? <path d="M28 49q12 10 24 0" fill="none" stroke="#1b1b2b" strokeWidth="3.5" strokeLinecap="round" />
        : face === "scared" ? <ellipse cx="40" cy="52" rx="6" ry="7" fill="#1b1b2b" />
          : <path d="M29 55q11 -8 22 0" fill="none" stroke="#1b1b2b" strokeWidth="3.5" strokeLinecap="round" />}
    </svg>
  );
}

/** Ledger dice: each new ledger's first hash byte, red when it stops the music. */
function Dice({ start, latest, hashes, stop }: { start: number; latest: number; hashes: Map<number, string>; stop: number | null }) {
  const rows: { seq: number; byte: number; hit: boolean; warm: boolean }[] = [];
  for (let l = start + 1; l <= Math.min(latest, stop ?? latest); l++) {
    const h = hashes.get(l); if (!h) continue;
    const byte = parseInt(h.slice(0, 2), 16);
    rows.push({ seq: l, byte, hit: l > start + STOP_AFTER && byte < STOP_BYTE, warm: l <= start + STOP_AFTER });
  }
  return (
    <div className="g-dice">
      {rows.slice(-6).map((r) => <span key={r.seq} className={`g-die${r.hit ? " hit" : ""}${r.warm ? " warm" : ""}`}>{r.byte}</span>)}
      {stop === null && <span className="g-die rolling">?</span>}
    </div>
  );
}

export function Stage({ mode, ghost, ghostJumped, label, dice, flash, others = [] }: {
  mode: StageMode; ghost: boolean; ghostJumped: boolean; label?: string; flash?: string;
  others?: { key: string; jumped: boolean; out: boolean }[]; // other players' coins, in a party room
  dice?: { start: number; latest: number; hashes: Map<number, string>; stop: number | null };
}) {
  const face = mode === "crack" ? "scared" : mode === "jumped" ? "cool" : mode === "fell" || mode === "sunk" ? "sad" : "happy";
  return (
    <div className={`g-stage m-${mode}`}>
      <style>{STAGE_CSS}</style>
      {dice && <Dice {...dice} />}
      {label && <div className="g-label">{label}</div>}
      <div className="g-pit" />
      <div className="g-pool a"><span>Pool A</span><i className="crack c1" /><i className="crack c2" /></div>
      <div className="g-pool b"><span>Pool B</span></div>
      {others.map((o, i) => <div key={o.key} className={`g-coin other${o.jumped ? " jump" : ""}${o.out ? " out" : ""}`} style={{ left: `calc(5% + ${4 + i * 20}px)`, bottom: 90 + (i % 2) * 26 }}><Coin face={o.jumped ? "cool" : mode === "crack" ? "scared" : "happy"} /></div>)}
      {ghost && <div className={`g-coin ghost${ghostJumped ? " jump" : ""}`}><Coin ghost face={ghostJumped ? "cool" : "happy"} /></div>}
      <div className="g-coin me"><Coin face={face} /></div>
      {mode === "jumped" && <div className="g-burst">{Array.from({ length: 10 }, (_, i) => <i key={i} style={{ transform: `rotate(${i * 36}deg)` }} />)}</div>}
      {flash && <div className="g-warm" key={flash}>{flash}</div>}
      {(mode === "dance") && <div className="g-notes"><b>♪</b><b>♫</b><b>♪</b></div>}
    </div>
  );
}

const STAGE_CSS = `
.g-stage{container-type:inline-size;position:relative;height:300px;border-radius:24px;overflow:hidden;background:radial-gradient(1.5px 1.5px at 12% 20%,#fff9,transparent),radial-gradient(1px 1px at 30% 8%,#fff8,transparent),radial-gradient(1.5px 1.5px at 72% 16%,#fffa,transparent),radial-gradient(1px 1px at 88% 34%,#fff7,transparent),radial-gradient(1px 1px at 55% 40%,#fff6,transparent),radial-gradient(120% 90% at 50% 0%,#3b2a7a 0%,#1a1440 55%,#0c0a22 100%);box-shadow:inset 0 -40px 60px #0006;user-select:none}
.g-stage.m-crack{animation:g-flash .5s ease-out}
.g-stage.m-sunk{background:radial-gradient(120% 90% at 50% 0%,#5a1830 0%,#2a0c1c 60%,#12060c 100%)}
.g-pit{position:absolute;bottom:0;left:41%;right:41%;height:120px;background:linear-gradient(transparent,#000c);}
.g-warm{position:absolute;top:44px;left:0;right:0;height:80px;display:grid;place-items:center;color:#ffe066;font:900 44px system-ui;text-shadow:0 0 24px #ffb703;animation:g-in .15s}
.g-label{position:absolute;top:54px;left:0;right:0;text-align:center;color:#fff;font-weight:800;font-size:22px;letter-spacing:.5px;text-shadow:0 2px 12px #000a}
.g-pool{position:absolute;bottom:28px;width:36%;height:64px;border-radius:18px 18px 26px 26px;display:flex;align-items:flex-end;justify-content:center;padding-bottom:8px;color:#fff;font:700 13px/1 system-ui;letter-spacing:.4px}
.g-pool.a{left:5%;background:linear-gradient(#ff8a8a,#d4405a);box-shadow:0 10px 0 #8e2238}
.g-pool.b{right:5%;background:linear-gradient(#7ef0c0,#1fae7a);box-shadow:0 10px 0 #0f6b4a}
.g-pool .crack{position:absolute;top:0;width:3px;height:0;background:#1a0a10;transform-origin:top;transition:height .25s}
.g-pool .c1{left:38%;transform:rotate(14deg)}.g-pool .c2{left:64%;transform:rotate(-18deg)}
.m-crack .g-pool.a,.m-jumped .g-pool.a,.m-sunk .g-pool.a,.m-fell .g-pool.a{animation:g-shake .35s infinite}
.m-crack .g-pool .crack,.m-jumped .g-pool .crack,.m-fell .g-pool .crack{height:60px}
.m-sunk .g-pool.a,.m-fell .g-pool.a{animation:g-sink 1.2s ease-in forwards}
.g-coin{position:absolute;width:66px;height:66px;bottom:90px;left:calc(41% - 70px);transition:transform .2s}
.g-coin.ghost{opacity:.6;left:calc(5% + 2px);filter:drop-shadow(0 0 10px #a9b8ff)}
.m-idle .g-coin.me{animation:g-bob 1.6s ease-in-out infinite}
.m-drop .g-coin.me{animation:g-drop .8s cubic-bezier(.3,1.6,.5,1) both}
.m-dance .g-coin{animation:g-dance .48s ease-in-out infinite alternate}
.m-crack .g-coin.me{animation:g-shake .2s infinite}
.m-jumped .g-coin.me{animation:g-jump .55s cubic-bezier(.3,.7,.4,1) forwards}
.g-coin.other{width:46px;height:46px;opacity:.85}.g-coin.other.out{opacity:0;transition:opacity .6s}
.m-dance .g-coin.other{animation-delay:.12s}
.g-coin.other.jump,.g-coin.ghost.jump{animation:g-jumpg .55s cubic-bezier(.3,.7,.4,1) forwards}
.m-fell .g-coin.me{animation:g-fall 1s ease-in forwards}
.m-sunk .g-coin.me{animation:g-sinkc 1.2s ease-in forwards}
.g-burst{position:absolute;right:calc(5% + 26px);bottom:120px;width:20px;height:20px}
.g-burst i{position:absolute;left:9px;top:0;width:3px;height:16px;border-radius:2px;background:#ffe066;transform-origin:1px 30px;animation:g-pop .6s .45s ease-out both}
.g-notes{position:absolute;left:8%;bottom:170px;color:#ffe066;font-size:26px;display:flex;gap:10px}
.g-notes b{animation:g-note 1.2s ease-in-out infinite}.g-notes b:nth-child(2){animation-delay:.3s}.g-notes b:nth-child(3){animation-delay:.6s}
.g-dice{position:absolute;top:12px;left:0;right:0;display:flex;justify-content:center;gap:6px}
.g-die{min-width:38px;height:30px;border-radius:9px;display:grid;place-items:center;background:#ffffff1f;color:#fff;font:700 14px ui-monospace,monospace;animation:g-in .25s ease-out}
.g-die.warm{opacity:.45}.g-die.hit{background:#ff4d6d;box-shadow:0 0 16px #ff4d6d}
.g-die.rolling{animation:g-roll .5s linear infinite;background:#ffffff12}
@keyframes g-bob{50%{transform:translateY(-10px)}}
@keyframes g-drop{from{transform:translateY(-260px) rotate(-30deg)}}
@keyframes g-dance{from{transform:translateY(0) rotate(-8deg)}to{transform:translateY(-14px) rotate(8deg)}}
@keyframes g-shake{0%,100%{translate:0}25%{translate:-3px}75%{translate:3px}}
@keyframes g-jump{0%{transform:translate(0,0)}45%{transform:translate(calc(54cqw*.5),-120px) rotate(200deg)}100%{transform:translate(54cqw,0) rotate(360deg)}}
@keyframes g-jumpg{0%{transform:translate(0,0)}45%{transform:translate(calc(54cqw*.5),-110px)}100%{transform:translate(54cqw,0)}}
@keyframes g-fall{30%{transform:translate(60px,-30px)}100%{transform:translate(110px,260px) rotate(120deg)}}
@keyframes g-sink{to{transform:translateY(140px) rotate(8deg);opacity:.2}}
@keyframes g-sinkc{to{transform:translateY(200px) rotate(-20deg);opacity:0}}
@keyframes g-pop{from{opacity:0;transform:rotate(inherit) scaleY(0)}60%{opacity:1}to{opacity:0}}
@keyframes g-note{50%{transform:translateY(-14px);opacity:.6}}
@keyframes g-in{from{transform:scale(.4);opacity:0}}
@keyframes g-roll{50%{transform:rotate(12deg) scale(1.08)}}
@keyframes g-flash{from{box-shadow:inset 0 0 0 400px #ff4d6d88}}
`;

/** The dark game page around the stage, shared by the game screens. */
export const PAGE_CSS = `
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
