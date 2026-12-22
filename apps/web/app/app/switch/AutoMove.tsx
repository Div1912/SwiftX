"use client";
import { useCallback, useEffect, useState } from "react";
import deploy from "../../../../cli/testnet.json";
import { parseUnits } from "../../../../../sdk/positions";
import { DEFAULT_RULE, GUARD_ERRORS, moveContracts, policyKey, policySigner, ruleScVal, type Rule } from "../../../../../sdk/keeper";
import { addr } from "../../../../../sdk/positions";
import { executeCall } from "../../../../../sdk/tx";
import { friendly } from "../../../lib/passkey";

// Automatic moves for passkey smart wallets, enforced on chain by MoveGuard: the owner signs twice to turn it on
// (add MoveGuard as a signer limited to the move's contracts, then set the rule). After that a keeper can move the
// loan with no signature from the owner, and only when the rule holds.
const route = { guard: deploy.moveGuard.contract, router: deploy.router, poolA: deploy.pools.A, poolB: deploy.pools.B, debt: deploy.assets.USDC, collateral: deploy.assets.XLM };
type State = { installed: boolean; triggered: boolean; keeper: boolean; rule: { trigger_hf: string; min_hf_after: string; cooldown: string } | null };
const hf = (v: bigint, digits: number) => (Number(v) / 1e7).toFixed(digits);
const X = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`;
const noSign = async () => { throw new Error("A passkey wallet signs this itself."); };

export function AutoMove({ address, onMoved }: { address: string; onMoved: () => void }) {
  const [st, setSt] = useState<State | null>(null);
  const [form, setForm] = useState({ trigger: "1.2", after: "1.1", days: "1" });
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ text: string; hash?: string } | null>(null);
  const smart = address.startsWith("C");

  const load = useCallback(async () => {
    if (!smart) return;
    const r = await fetch(`/api/keeper?wallet=${address}`, { cache: "no-store" });
    if (r.ok) setSt(await r.json());
  }, [address, smart]);
  useEffect(() => { load(); }, [load]);

  if (!smart) {
    return <section className="card"><div className="card-head"><h2>Automatic moves</h2></div>
      <p className="muted" style={{ margin: 0 }}>Automatic moves need a passkey smart wallet: a keeper can only move a loan for a wallet that has MoveGuard as a signer. Varial wallets move by hand above.</p></section>;
  }

  const rule = (): Rule | string => {
    const t = parseUnits(form.trigger, 7), a = parseUnits(form.after, 7), d = Number(form.days);
    if (t === null || a === null || !(d >= 1)) return "Use numbers like 1.2, 1.1 and 1.";
    if (t < 10_000_000n) return "The trigger must be at least 1.0.";
    if (a < 10_500_000n) return "Health after the move must be at least 1.05.";
    return { trigger_hf: t, min_hf_after: a, cooldown: BigInt(Math.round(d * 86_400)) };
  };

  async function turnOn() {
    const r = rule();
    if (typeof r === "string") { setMsg({ text: r }); return; }
    setMsg(null);
    try {
      if (!st?.installed) {
        setBusy("Step 1 of 2: your passkey adds MoveGuard as a signer that can only touch the router, the two pools and XLM…");
        const a = await executeCall(address, "add_signer", [policySigner(route.guard, moveContracts(route))], address, noSign);
        if (a.status !== "confirmed") throw new Error(a.error ?? "Adding MoveGuard did not confirm.");
      }
      setBusy(`${st?.installed ? "" : "Step 2 of 2: "}your passkey sets the rule on MoveGuard…`);
      const b = await executeCall(route.guard, "set_rule", [addr(address), ruleScVal(r)], address, noSign, undefined, undefined, undefined, GUARD_ERRORS);
      if (b.status !== "confirmed") throw new Error(b.error ?? "Setting the rule did not confirm.");
      setMsg({ text: "Automatic moves are on.", hash: b.hash });
    } catch (e) { setMsg({ text: friendly(e, GUARD_ERRORS) }); }
    setBusy(""); load();
  }

  async function turnOff() {
    setMsg(null);
    try {
      setBusy("Your passkey removes MoveGuard as a signer…");
      const r = await executeCall(address, "remove_signer", [policyKey(route.guard)], address, noSign);
      if (r.status !== "confirmed") throw new Error(r.error ?? "Removing MoveGuard did not confirm.");
      setMsg({ text: "Automatic moves are off. No keeper can move this loan now.", hash: r.hash });
    } catch (e) { setMsg({ text: friendly(e, GUARD_ERRORS) }); }
    setBusy(""); load();
  }

  async function runKeeper() {
    setMsg(null); setBusy("Asking the keeper to check your rule and move the loan if it holds…");
    const r = await fetch("/api/keeper", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ wallet: address }) });
    const j = await r.json().catch(() => ({}));
    setMsg(r.ok ? { text: "The keeper moved your loan to Pool B. You signed nothing.", hash: j.hash } : { text: `Not moved: ${j.error ?? "the keeper could not do it."}` });
    setBusy(""); load(); if (r.ok) onMoved();
  }

  const on = !!st?.installed && !!st?.rule;
  return (
    <section className="card">
      <div className="card-head"><h2>Automatic moves</h2>
        {st && <span className={`badge ${on ? "ok" : ""}`}>{on ? (st.triggered ? "Rule holds now" : "On") : "Off"}</span>}</div>
      <p style={{ margin: "0 0 10px" }}>
        Let a keeper move your loan from Pool A to Pool B when your rule holds, without your signature. MoveGuard checks every move on chain:
        only the whole loan, only to Pool B, only with the health you ask for after, and at most once per cooldown.
      </p>
      {on && st?.rule && (
        <p className="muted" style={{ margin: "0 0 10px" }}>
          Your rule: move when health on Pool A is below {hf(BigInt(st.rule.trigger_hf), 2)} or Pool A stops taking new loans, keep at least {hf(BigInt(st.rule.min_hf_after), 2)} after,
          at most once every {Number(st.rule.cooldown) / 86_400} day(s).
        </p>
      )}
      <div className="guards one">
        <label>Move when health on Pool A is below<input className="num" value={form.trigger} onChange={(e) => setForm({ ...form, trigger: e.target.value })} /></label>
        <label>Keep health on Pool B of at least<input className="num" value={form.after} onChange={(e) => setForm({ ...form, after: e.target.value })} /></label>
        <label>At most one move every (days)<input className="num" value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} /></label>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
        <button className="btn btn-primary btn-sm" disabled={!!busy} onClick={turnOn}>{on ? "Update rule" : "Turn on"}</button>
        {st?.installed && <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={turnOff}>Turn off</button>}
        {on && st?.keeper && <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={runKeeper}>Run the keeper now</button>}
      </div>
      {busy && <p className="muted" style={{ margin: "8px 0 0" }}>{busy}</p>}
      {msg && <p style={{ margin: "8px 0 0" }}>{msg.text} {msg.hash && <a className="mono" href={X(msg.hash)} target="_blank" rel="noreferrer">{msg.hash.slice(0, 8)}…</a>}</p>}
      <p className="muted" style={{ fontSize: 12, margin: "8px 0 0" }}>
        SWITCH's keeper checks every wallet with a rule every 15 minutes; anyone can run another with <span className="mono">npm run switch -- keeper {address.slice(0, 6)}…</span>. Default rule {hf(DEFAULT_RULE.trigger_hf, 1)} / {hf(DEFAULT_RULE.min_hf_after, 1)} / 1 day. Testnet only, unaudited.
      </p>
    </section>
  );
}
