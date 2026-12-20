"use client";
import Link from "next/link";
import { walletName } from "../../../lib/wallet";
import { useEffect, useMemo, useState } from "react";
import { DEFAULT_STRESS, REQUEST, blendRequests, healthOf, projectLines, readMarket, stressedCapacity, stressedHfOf, submitArgs, type BlendRequest, type Market } from "../../../../../sdk/credit";
import { effectiveBorrowable, poolCapText } from "../../../../../sdk/blend";
import { poolRates } from "../../../../../sdk/discover";
import { fmt, parseUnits } from "../../../../../sdk/positions";
import { pctText } from "../../../../../sdk/rates";
import { POOLS, POOL_A, POOL_B, USDC, XLM, poolLabel, useApp } from "../../../lib/app-context";
import { AmountField, Details, HfBadge, PageHead, Row, TxPanel, amt, hfText, useTx } from "../../../lib/ui";

const FEE_RESERVE = 30_000_000n; // keep 3 XLM in the wallet for fees and account reserve

export default function Borrow() {
  const { address, snap, risk, balances, load } = useApp();
  const [pool, setPool] = useState<string>(() => (new URLSearchParams(window.location.search).get("pool") === "B" ? POOL_B : POOL_A));
  const [collText, setCollText] = useState("");
  const [borrowText, setBorrowText] = useState("");
  const [market, setMarket] = useState<Market | null>(null);
  const [apy, setApy] = useState<bigint | null>(null);
  const [mErr, setMErr] = useState<string | null>(null);
  const tx = useTx(address, async () => { await load(); setCollText(""); setBorrowText(""); });

  useEffect(() => {
    let live = true;
    setMarket(null); setMErr(null); setApy(null);
    readMarket(pool, XLM, USDC).then((m) => live && setMarket(m)).catch((e) => live && setMErr((e as Error).message.split("\n")[0]));
    poolRates(pool, USDC, XLM).then((r) => live && setApy(r.borrowApy)).catch(() => {});
    return () => { live = false; };
  }, [pool]);

  const rk = pool === POOL_A ? risk.a : risk.b;
  const pos = snap ? (pool === POOL_A ? snap.a : snap.b) : null;
  const coll = collText.trim() === "" ? 0n : parseUnits(collText, 7);
  const borrow = borrowText.trim() === "" ? 0n : parseUnits(borrowText, 7);
  const maxColl = balances && balances.xlm > FEE_RESERVE ? balances.xlm - FEE_RESERVE : 0n;

  const calc = useMemo(() => {
    if (!market || !rk || coll === null || borrow === null) return null;
    const base = rk.lines;
    const withColl = projectLines(base, market, coll, 0n);
    const safe = stressedCapacity(healthOf(withColl), { price: market.debtPrice, decimals: market.debtDecimals, lFactor: market.lFactor }, DEFAULT_STRESS);
    const cap = effectiveBorrowable(safe.maxExtra, market);
    const after = projectLines(base, market, coll, borrow);
    return { cap, now: rk.health.hf, hfAfter: healthOf(after).hf, stressedAfter: stressedHfOf(after, DEFAULT_STRESS.shockBps), stressedNow: stressedHfOf(base, DEFAULT_STRESS.shockBps) };
  }, [market, rk, coll, borrow]);

  const problems: string[] = [];
  if (coll === null) problems.push("Collateral must be a number like 1000");
  if (borrow === null) problems.push("Borrow amount must be a number like 50");
  if (market && !market.usable) problems.push(`Pool prices are not usable: ${market.why}. Borrowing is disabled until they are fresh.`);
  if (coll !== null && balances && coll > maxColl) problems.push(`You can supply at most ${amt(maxColl, 7)} XLM (3 XLM stay in your wallet for fees)`);
  if (calc && borrow !== null && borrow > calc.cap.amount) problems.push(calc.cap.cappedByPool
    ? `${poolLabel(pool)} can lend up to ${amt(calc.cap.amount, 7, 4)} USDC right now (its max utilization)`
    : `Above the safe limit: you can borrow up to ${amt(calc.cap.amount, 7, 4)} USDC with a ${Number(DEFAULT_STRESS.shockBps) / 100}% price drop still at health ${hfText(DEFAULT_STRESS.minHf)}`);
  const none = (coll ?? 0n) === 0n && (borrow ?? 0n) === 0n;
  const ready = !!calc && problems.length === 0 && !none && !tx.running;

  function submit() {
    if (!ready || coll === null || borrow === null) return;
    const reqs: BlendRequest[] = [];
    if (coll > 0n) reqs.push({ type: REQUEST.SupplyCollateral, asset: XLM, amount: coll });
    if (borrow > 0n) reqs.push({ type: REQUEST.Borrow, asset: USDC, amount: borrow });
    const note = `${coll > 0n ? `Supplied ${amt(coll, 7)} XLM` : ""}${coll > 0n && borrow > 0n ? ", " : ""}${borrow > 0n ? `borrowed ${amt(borrow, 7, 4)} USDC` : ""} on ${poolLabel(pool)}`;
    tx.run(pool, "submit", submitArgs(address, reqs), "open", note);
  }
  const pctOf = (p: bigint) => calc && setBorrowText(fmt((calc.cap.amount * p) / 100n, 7).replace(/0+$/, "").replace(/\.$/, ""));

  return (
    <>
      <PageHead title="Borrow" sub="Supply XLM as collateral and borrow test USDC. The limit keeps you healthy even if prices fall." />
      <p className="muted" style={{ margin: "0 0 4px", fontSize: 14 }}>Fund collateral: <Link href="/app/fund?tab=buy">buy XLM</Link>, <Link href="/app/fund?tab=bridge">bridge USDC</Link> or <Link href="/app/fund">swap what you hold</Link>.</p>
      <div className="app-grid">
        <section className="card">
          <div className="card-head"><h2>Open or grow a position</h2></div>
          <div className="seg">
            {POOLS.map((p) => <button key={p.id} className={pool === p.id ? "on" : ""} onClick={() => { setPool(p.id); tx.reset(); }} disabled={tx.running}>{p.label}</button>)}
          </div>
          {mErr && <div className="alert alert-bad">{mErr}</div>}
          <AmountField label="Collateral to supply" unit="XLM" value={collText} onChange={(v) => { setCollText(v); tx.reset(); }}
            max={balances ? `${amt(maxColl, 7)} XLM` : undefined} onMax={() => setCollText(fmt(maxColl, 7).replace(/0+$/, "").replace(/\.$/, ""))} disabled={tx.running} />
          <AmountField label="USDC to borrow" unit="USDC" value={borrowText} onChange={(v) => { setBorrowText(v); tx.reset(); }}
            max={calc ? `${amt(calc.cap.amount, 7, 4)} USDC safe limit` : undefined} disabled={tx.running}
            hint={<span className="chips">{[25n, 50n, 75n, 100n].map((p) => <button key={String(p)} type="button" className="chip" onClick={() => pctOf(p)} disabled={!calc || tx.running}>{String(p)}%</button>)}</span>} />
          {calc?.cap.cappedByPool && <div className="alert alert-warn">{poolCapText(poolLabel(pool), poolLabel(POOLS.find((p) => p.id !== pool)!.id))}</div>}
          {problems.map((p) => <div key={p} className="alert alert-bad">{p}</div>)}
          <button className="btn btn-accent wide" onClick={submit} disabled={!ready}>
            {tx.running ? "Working…" : none ? "Enter an amount" : `Confirm with ${walletName(address)}`}
          </button>
          <TxPanel tx={tx} done="Position updated" />
        </section>

        <aside className="stack">
          <section className="card">
            <div className="card-head"><h2>Preview · {poolLabel(pool)}</h2></div>
            {!calc ? <div className="empty">{mErr ? "Could not read the pool." : "Reading live prices…"}</div> : (
              <>
                <HfBadge hf={none ? calc.now : calc.hfAfter} big />
                <Row k="Now" v={hfText(calc.now)} />
                <Row k={`After a ${Number(DEFAULT_STRESS.shockBps) / 100}% price drop`} v={hfText(none ? calc.stressedNow : calc.stressedAfter)} strong />
                <Row k="Safe borrow limit" v={`${amt(calc.cap.amount, 7, 4)} USDC`} />
                <Row k="USDC available in pool" v={market ? `${amt(market.available, 7)} USDC` : "–"} />
                <Row k="Borrow rate" v={apy === null ? "–" : `${pctText(apy)} APY`} />
                <Row k="Existing collateral" v={pos ? `${amt(rk?.lines.find((l) => l.asset === XLM)?.collateral ?? 0n, 7)} XLM` : "…"} />
                <Details title="Advanced details">
                  <p className="mono">Pool {pool}</p>
                  <p className="mono">XLM {XLM}</p>
                  <p className="mono">USDC {USDC}</p>
                  <p className="muted" style={{ fontSize: 13 }}>One Blend submit call from your wallet: {coll ? "SupplyCollateral" : ""}{coll && borrow ? " + " : ""}{borrow ? "Borrow" : ""}. You must hold a USDC trustline to receive borrowed USDC. The estimate uses the pool oracle ({market?.ageSec === null ? "no price" : `${market?.ageSec}s old`}); Blend enforces the real check on chain.</p>
                </Details>
              </>
            )}
          </section>
        </aside>
      </div>
    </>
  );
}
