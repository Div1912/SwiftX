"use client";
import Link from "next/link";
import { walletName } from "../../../lib/wallet";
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
  function pct(p: bigint) {
    if (!line || !balances) return;
    const want = (line.debt * p) / 100n;
    setEdited(true); setAmountText(trim(want < balances.usdc ? want : balances.usdc));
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
      <PageHead title="Repay" sub="Pay back part or all of your USDC debt. Pick an amount, check the result on the right, sign once." />
      <p className="muted" style={{ margin: "0 0 4px", fontSize: 14 }}>Need USDC? <Link href="/app/fund?tab=swap&mode=repay">Swap XLM or Circle USDC and repay</Link></p>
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
              {stale && <div className="alert alert-warn">Price feed data is missing or outdated, so the recommendation is switched off. You can still repay a manual amount.</div>}
              <div className="grid2s" style={{ margin: "18px 0 12px" }}>
                <div className="st" style={{ border: 0, padding: 0 }}><span>You owe on {poolLabel(pool)}</span><b className="num" style={{ fontSize: 34 }}>{amt(line.debt, 7, 2)} <small style={{ fontSize: 16 }}>USDC</small></b></div>
                <div className="st" style={{ border: 0, padding: 0 }}><span>Cash in your wallet</span><b className="num" style={{ fontSize: 34 }}>{amt(balances.usdc, 7, 2)} <small style={{ fontSize: 16 }}>USDC</small></b></div>
              </div>
              <AmountField label="How much do you want to repay?" unit="USDC" value={amountText} onChange={(v) => { setEdited(true); setAmountText(v); tx.reset(); }}
                max={`${amt(balances.usdc < line.debt ? balances.usdc : line.debt, 7)} USDC (the most you can repay)`} onMax={() => { setEdited(true); setAmountText(trim(balances.usdc < line.debt ? balances.usdc : line.debt)); }} disabled={tx.running}
                hint={<span className="chips">
                  {[25n, 50n, 75n].map((pc) => <button key={String(pc)} type="button" className="chip" onClick={() => pct(pc)}>{String(pc)}%</button>)}
                  <button type="button" className="chip" onClick={repayAll}>Repay all</button>
                </span>} />
              {quote && quote.repay > 0n && (
                <button type="button" className={`suggest ${quote.reachesTarget ? "ok" : "warn"}`} style={{ textAlign: "left", cursor: "pointer", width: "100%" }} onClick={() => { setEdited(false); setAmountText(trim(quote.repay)); }}>
                  <div><b>Recommended: {amt(quote.repay, 7, 2)} USDC</b> <span className="muted" style={{ fontSize: 13 }}>(tap to use)</span></div>
                  <div className="muted" style={{ fontSize: 13 }}>
                    {quote.cleared ? "This clears your debt."
                      : quote.reachesTarget ? `Brings your loan safety up to ${hfText(quote.newHf)}.`
                      : `Your cash is not enough to reach the target. It gets you to ${hfText(quote.newHf)}.`}
                  </div>
                </button>
              )}
              {quote && quote.needed === 0n && <div className="suggest ok"><div><b>Your loan is already safe</b></div><div className="muted" style={{ fontSize: 13 }}>No repayment is needed to stay above {targetText}. You can still repay any amount.</div></div>}
              <Details title="Smart recommendation settings">
                <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>The recommendation tells you the smallest repayment that reaches your target safety, without spending cash you want to keep.</p>
                <div className="grid2s">
                  <AmountField label="Target loan safety (health factor)" unit="HF" value={targetText} onChange={(v) => { setTargetText(v); setEdited(false); tx.reset(); }} />
                  <AmountField label="Cash to keep in wallet" unit="USDC" value={protectText} onChange={(v) => { setProtectText(v); setEdited(false); tx.reset(); }} />
                </div>
                <AmountField label="Spend at most (optional)" unit="USDC" value={limitText} onChange={(v) => { setLimitText(v); setEdited(false); tx.reset(); }} hint="For example the amount you just received." />
              </Details>
              {problems.map((p) => <div key={p} className="alert alert-bad">{p}</div>)}
              <button className="btn btn-accent wide" onClick={submit} disabled={!ready}>{tx.running ? "Working…" : `Repay with ${walletName(address)}`}</button>
              <TxPanel tx={tx} done="Repayment confirmed" />
            </>
          )}
        </section>

        <aside className="stack">
          <section className="card">
            <div className="card-head"><h2>Result after repaying · {poolLabel(pool)}</h2></div>
            {!line || !fx ? <div className="empty">{line ? "Choose an amount to see what changes." : "No debt on this pool."}</div> : (
              <>
                <HfBadge hf={fx.newHf} big />
                <Row k="Debt now" v={`${amt(line.debt, 7, 4)} USDC`} />
                <Row k="Debt after" v={fx.cleared ? "None" : `${amt(line.debt - fx.repay, 7, 4)} USDC`} strong />
                <Row k="Loan safety now" v={hfText(hfNow)} />
                <Row k={`If XLM drops ${Number(DEFAULT_STRESS.shockBps) / 100}%`} v={fx.cleared ? "No debt" : hfText(newStressed)} />
                <Row k="Cash left in wallet" v={balances ? `${amt(balances.usdc - fx.repay, 7, 4)} USDC` : "–"} />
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
