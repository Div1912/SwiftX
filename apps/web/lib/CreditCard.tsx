"use client";
import { useId, useRef } from "react";

export type CardStatus = "active" | "revoked" | "expired" | "draft";
const PILL: Record<CardStatus, string> = { active: "Active", revoked: "Cancelled", expired: "Expired", draft: "Preview" };

/** A credit line drawn as a card: how much can still be spent, the limit, who holds it and how long it lasts. Tilts with the pointer. */
export function CreditCard({ holder, amount, limit, usedPct, valid, status }: { holder: string; amount: string; limit: string; usedPct: number; valid: string; status: CardStatus }) {
  const gold = useId();
  const ref = useRef<HTMLDivElement>(null);
  const move = (e: React.PointerEvent) => {
    const el = ref.current; if (!el) return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty("--ry", `${(x * 16).toFixed(2)}deg`);
    el.style.setProperty("--rx", `${(-y * 12).toFixed(2)}deg`);
    el.style.setProperty("--sx", `${(30 + x * 60).toFixed(0)}%`);
  };
  const leave = () => { const el = ref.current; if (!el) return; el.style.removeProperty("--ry"); el.style.removeProperty("--rx"); el.style.removeProperty("--sx"); };
  return (
    <div className="cc3d" onPointerMove={move} onPointerLeave={leave}>
      <div ref={ref} className={`cc ${status}`} role="img" aria-label={`Credit line, ${amount} USDC available of ${limit}, ${PILL[status]}`}>
        <div className="cc-sheen" aria-hidden="true" />
        <div className="cc-top">
          <span className="cc-brand"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M5 9h10M12.5 6l3 3-3 3M19 15H9M11.5 12l-3 3 3 3" /></svg>SWITCH</span>
          <span className="cc-pill">{PILL[status]}</span>
        </div>
        <div className="cc-mid">
          <svg width="52" height="40" viewBox="0 0 58 44" aria-hidden="true"><defs><linearGradient id={gold} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f6e7b4" /><stop offset="0.5" stopColor="#d9b866" /><stop offset="1" stopColor="#a8873a" /></linearGradient></defs><rect x="1" y="1" width="56" height="42" rx="8" fill={`url(#${gold})`} stroke="rgba(0,0,0,.25)" /><path d="M1 15h16M1 29h16M41 15h16M41 29h16M17 1v42M41 1v42M17 15h24M17 29h24" stroke="rgba(0,0,0,.28)" fill="none" /></svg>
          <svg width="24" height="28" viewBox="0 0 26 30" fill="none" stroke="rgba(255,255,255,.8)" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 8c3 4 3 10 0 14M10 5c5 6 5 14 0 20M16 2c7 8 7 18 0 26" /></svg>
        </div>
        <div className="cc-sp"><span>Available to spend</span><b className="num">{amount}<small>USDC</small></b></div>
        <div className="cc-bar"><i style={{ width: `${Math.max(0, Math.min(100, usedPct))}%` }} /></div>
        <div className="cc-ft"><span>HOLDER<br />{holder}</span><span>{Math.round(usedPct)}% USED</span><span>LIMIT {limit}<br />{valid}</span></div>
      </div>
    </div>
  );
}
