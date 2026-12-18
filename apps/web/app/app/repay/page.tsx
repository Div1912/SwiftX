"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { quoteRepay, repayEffect, repayRequests, submitArgs, stressedHfOf, DEFAULT_STRESS, type RepayInput } from "../../../../../sdk/credit";
import { fmt, parseUnits } from "../../../../../sdk/positions";
import { MAX_ORACLE_AGE } from "../../../../../sdk/risk";
import { POOLS, POOL_A, USDC, poolLabel, useApp } from "../../../lib/app-context";
import { AmountField, Details, HfBadge, PageHead, Row, TxPanel, amt, hfText, useTx } from "../../../lib/ui";

const trim = (v: bigint) => fmt(v, 7).replace(/0+$/, "").replace(/\.$/, "");

export default function Repay() {
  const { address, snap, risk, balances, load } = useApp();
  const [pool, setPool] = useState<string>(POOL_A);
  const picked = useRef(false);
  const [targetText, setTargetText] = useState("1.50");
  const [protectText, setProtectText] = useState("0");
  const [limitText, setLimitText] = useState("");
  const [amountText, setAmountText] = useState("");
  const [edited, setEdited] = useState(false);
  const tx = useTx(address, async () => { await load(); setEdited(false); });

  // Open on the pool that actually has debt.
  useEffect(() => {
    if (!snap || picked.current) return;
    picked.current = true;
    if (!snap.a.lines.some((l) => l.debt > 0n) && snap.b.lines.some((l) => l.debt > 0n)) setPool(snap.b.pool);
  }, [snap]);

  const rk = pool === POOL_A ? risk.a : risk.b;
  const line = rk?.lines.find((l) => l.asset === USDC && l.debt > 0n) ?? null;
  const target = parseUnits(targetText, 7);
  const protect = protectText.trim() === "" ? 0n : parseUnits(protectText, 7);
  const limit = limitText.trim() === "" ? undefined : parseUnits(limitText, 7);
  const stale = !!rk && (rk.unpriced.length > 0 || (rk.oldestPriceSec ?? 0n) > MAX_ORACLE_AGE);

  const input: RepayInput | null = useMemo(() => {
    if (!line || !rk || !balances || target === null || protect === null || limit === null || target < 1_0000100n) return null;
    return { debt: line.debt, decimals: line.decimals, price: line.price, lFactor: line.lFactor, C: rk.health.C, targetHf: target, spendable: balances.usdc, protectedCash: protect, limit };
  }, [line, rk, balances, target, protect, limit]);
  const quote = input && !stale ? quoteRepay(input) : null;

  // The amount box follows the suggestion until the user types their own number.
  useEffect(() => { if (!edited && quote) setAmountText(quote.repay > 0n ? trim(quote.repay) : ""); }, [quote?.repay, edited]); // eslint-disable-line react-hooks/exhaustive-deps

  const amount = amountText.trim() === "" ? 0n : parseUnits(amountText, 7);
  const fx = input && amount !== null ? repayEffect(input, amount) : null;
  const problems: string[] = [];
  if (target === null || target < 1_0000100n) problems.push("Target health factor must be a number above 1.00, like 1.50");
  if (protect === null) problems.push("Protected cash must be a number");
  if (limit === null) problems.push("The limit must be a number");
  if (amount === null) problems.push("Amount must be a number like 25");
  if (amount !== null && balances && amount > balances.usdc) problems.push(`You only have ${amt(balances.usdc, 7)} USDC in your wallet`);
  if (amount !== null && line && amount > line.debt + line.debt / 500n + 10n) problems.push("That is more than you owe. Use Repay all instead.");
  const ready = !!fx && problems.length === 0 && (amount ?? 0n) > 0n && !tx.running;

  function submit() {
    if (!ready || amount === null) return;
    tx.run(pool, "submit", submitArgs(address, repayRequests(USDC, amount)), "repay", `Repaid ${amt(amount, 7, 4)} USDC on ${poolLabel(pool)}`);
  }
  function repayAll() {
    if (!line || !balances) return;
    const want = line.debt + line.debt / 1000n + 1n; // small buffer for interest until the tx lands; Blend refunds any excess
    setEdited(true); setAmountText(trim(want < balances.usdc ? want : balances.usdc));
  }
  const hfNow = rk?.health.hf ?? null;
  const newStressed = rk && fx && line && !fx.cleared && input
    ? stressedHfOf(rk.lines.map((l) => (l.asset === USDC ? { ...l, debt: l.debt - fx.repay } : l)), DEFAULT_STRESS.shockBps) : null;

  return (
    <>
      <PageHead title="Repay" sub="Smart repay suggests how much USDC to repay to reach your target health, never touching cash you want to keep." />
      <div className="app-grid">
        <section className="card">
          <div className="card-head"><h2>Repay debt</h2></div>
          <div className="seg">
            {POOLS.map((p) => <button key={p.id} className={pool === p.id ? "on" : ""} onClick={() => { picked.current = true; setPool(p.id); setEdited(false); tx.reset(); }} disabled={tx.running}>{p.label}</button>)}
          </div>
          {!snap || !balances ? <div className="empty">Loading position…</div> : !line ? (
            <div className="empty-box"><p>No USDC debt on {poolLabel(pool)}. Nothing to repay.</p></div>
          ) : (
            <>
              {stale && <div className="alert alert-warn">Price feed data is missing or outdated, so the suggestion is switched off. You can still repay a manual amount.</div>}
              <div className="grid2s">
                <AmountField label="Target health factor" unit="HF" value={targetText} onChange={(v) => { setTargetText(v); setEdited(false); tx.reset(); }} />
                <AmountField label="Keep this much USDC" unit="USDC" value={protectText} onChange={(v) => { setProtectText(v); setEdited(false); tx.reset(); }} />
              </div>
              <AmountField label="Use at most (optional)" unit="USDC" value={limitText} onChange={(v) => { setLimitText(v); setEdited(false); tx.reset(); }} hint="For example the amount you just received." />
              {quote && (
                <div className={`suggest ${quote.reachesTarget ? "ok" : "warn"}`}>
                  <div><b>Suggested repayment: {amt(quote.repay, 7, 4)} USDC</b></div>
                  <div className="muted" style={{ fontSize: 13 }}>
                    {quote.needed === 0n ? "You already meet your target, so no repayment is needed."
                      : quote.cleared ? "This clears your debt."
                      : quote.reachesTarget ? `Brings health to ${hfText(quote.newHf)}.`
                      : `Limited by your cash. Reaches ${hfText(quote.newHf)}; ${amt(quote.gap, 7, 4)} USDC more would reach the target.`}
                  </div>
                </div>
              )}
              <AmountField label="Amount to repay" unit="USDC" value={amountText} onChange={(v) => { setEdited(true); setAmountText(v); tx.reset(); }}
                max={`${amt(balances.usdc, 7)} USDC in wallet`} onMax={() => { setEdited(true); setAmountText(trim(balances.usdc < line.debt ? balances.usdc : line.debt)); }} disabled={tx.running}
                hint={<span className="chips">
                  {quote && <button type="button" className="chip" onClick={() => { setEdited(false); setAmountText(quote.repay > 0n ? trim(quote.repay) : ""); }}>Use suggestion</button>}
                  <button type="button" className="chip" onClick={repayAll}>Repay all</button>
                </span>} />
              {problems.map((p) => <div key={p} className="alert alert-bad">{p}</div>)}
              <button className="btn btn-accent wide" onClick={submit} disabled={!ready}>{tx.running ? "Working…" : "Repay with Freighter"}</button>
              <TxPanel tx={tx} done="Repayment confirmed" />
            </>
          )}
        </section>

        <aside className="stack">
          <section className="card">
            <div className="card-head"><h2>After repayment · {poolLabel(pool)}</h2></div>
            {!line || !fx ? <div className="empty">{line ? "Enter an amount." : "No debt on this pool."}</div> : (
              <>
                <div className="mini-l">Health factor</div>
                <HfBadge hf={fx.newHf} big />
                <Row k="Debt now" v={`${amt(line.debt, 7, 4)} USDC`} />
                <Row k="Debt after" v={fx.cleared ? "None" : `${amt(line.debt - fx.repay, 7, 4)} USDC`} strong />
                <Row k="Health now" v={hfText(hfNow)} />
                <Row k={`After a ${Number(DEFAULT_STRESS.shockBps) / 100}% price drop`} v={fx.cleared ? "No debt" : hfText(newStressed)} />
                <Row k="Wallet USDC after" v={balances ? `${amt(balances.usdc - fx.repay, 7, 4)} USDC` : "–"} />
                <Details title="Advanced details">
                  <p className="mono">Pool {pool}</p>
                  <p className="muted" style={{ fontSize: 13 }}>A standard Blend Repay from your wallet. No new contract and no approval: you sign one transaction. Repay all adds a 0.1% buffer for interest; Blend refunds anything above what you owe. Estimates use the pool price feed; Blend enforces the final result on chain.</p>
                </Details>
              </>
            )}
          </section>
        </aside>
      </div>
    </>
  );
}
