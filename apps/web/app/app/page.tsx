"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { poolRates } from "../../../../sdk/discover";
import { pctText } from "../../../../sdk/rates";
import { stressedHfOf, DEFAULT_STRESS } from "../../../../sdk/credit";
import { worst } from "../../../../sdk/guard";
import type { Position } from "../../../../sdk/positions";
import type { Risk } from "../../../../sdk/credit";
import { POOL_A, POOL_B, USDC, XLM, poolLabel, tokenName, useApp } from "../../lib/app-context";
import { Icon } from "../../lib/icons";
import { Beads, Odo, Skel, Stat, amt, hfText, hfTier, type Tier } from "../../lib/ui";

const greeting = () => { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"; };

const SAFETY: Record<Tier, string> = { none: "No debt", ok: "Safe", warn: "Watch", bad: "At risk" };
const safetyText = (hf: bigint | null) => (hf === null ? "No debt" : `${SAFETY[hfTier(hf)]} (${hfText(hf)})`);

/** Plain-English health factor: same numbers, borrower-first words. */
function LoanSafety({ hf }: { hf: bigint | null }) {
  const tier = hfTier(hf);
  const pos = hf === null ? 100 : Math.max(2, Math.min(100, Number(((hf - 1_0000000n) * 100n) / 1_0000000n)));
  return (
    <div className={`hf ${tier} big`}>
      <div className="hf-cap">Loan safety</div>
      <div className="hf-top"><span className="hf-num num">{hfText(hf)}</span><span className="hf-tag">{SAFETY[tier]}</span></div>
      <Beads on={Math.round((pos / 100) * 24)} cells={24} />
    </div>
  );
}

function PoolCard({ id, pos, risk, apy }: { id: string; pos: Position | null; risk: Risk | null; apy: bigint | null | undefined }) {
  const debt = pos?.lines.filter((l) => l.debt > 0n) ?? [];
  const coll = pos?.lines.filter((l) => l.collateral > 0n) ?? [];
  const empty = pos && debt.length === 0 && coll.length === 0;
  const hf = risk?.health.hf ?? null;
  const stressed = risk ? stressedHfOf(risk.lines, DEFAULT_STRESS.shockBps) : null;
  return (
    <section className="card pos">
      <div className="card-head">
        <h2><span className="pool-av">{poolLabel(id).slice(-1)}</span>{poolLabel(id)}</h2>
        {risk && risk.unpriced.length > 0 ? <span className="badge">Price missing</span> : pos && !empty ? <span className="badge ok">Open</span> : null}
      </div>
      {!pos ? (
        <div className="skel-box"><Skel h={14} w="40%" /><Skel h={40} w="55%" r={12} /><Skel h={14} /><div className="grid2s"><Skel h={64} r={16} /><Skel h={64} r={16} /></div></div>
      ) : empty ? (
        <div className="empty-state">
          <span className="empty-ico"><Icon name="borrow" /></span>
          <b>No open position</b>
          <p>You have no collateral or debt on {poolLabel(id)}.{apy ? ` Borrowing here costs ${pctText(apy)} APY.` : ""}</p>
          <Link href="/app/borrow" className="btn btn-primary btn-sm">Open a position</Link>
        </div>
      ) : (
        <>
          <LoanSafety hf={hf} />
          <div className="stats two">
            <Stat label="Collateral" value={coll.length ? amt(coll[0].collateral, coll[0].decimals) : "0.00"} unit={coll[0] ? tokenName(coll[0].asset) : ""} />
            <Stat label="Debt" value={debt.length ? amt(debt[0].debt, debt[0].decimals, 4) : "0.00"} unit={debt[0] ? tokenName(debt[0].asset) : ""} />
          </div>
          <div className="kvrow"><span>If XLM drops {Number(DEFAULT_STRESS.shockBps) / 100}%</span><b className="num">{stressed === null ? "–" : stressed >= 1_0000000n ? `Still safe (${hfText(stressed)})` : "At risk (< 1.0)"}</b></div>
          <div className="kvrow"><span>Borrow rate on this pool</span><b className="num">{apy === undefined ? <Skel w={70} h={14} /> : apy === null ? "–" : `${pctText(apy)} APY`}</b></div>
          <div className="actions">
            <Link href="/app/repay" className="btn btn-ghost btn-sm">Repay</Link>
            <Link href="/app/borrow" className="btn btn-ghost btn-sm">Add or borrow</Link>
            {id === POOL_A && debt.length > 0 && <Link href="/app/switch" className="btn btn-primary btn-sm">Switch pool</Link>}
          </div>
        </>
      )}
    </section>
  );
}


export default function Overview() {
  const { address, snap, risk, balances, radar, loadErr, load } = useApp();
  // Borrow rate per pool (undefined = still loading, null = unavailable). Loaded on the side, never blocks the page.
  const [apy, setApy] = useState<{ a?: bigint | null; b?: bigint | null }>({});
  useEffect(() => {
    let live = true;
    ([[POOL_A, "a"], [POOL_B, "b"]] as const).forEach(([pool, k]) =>
      poolRates(pool, USDC, XLM).then((r) => live && setApy((s) => ({ ...s, [k]: r.borrowApy }))).catch(() => live && setApy((s) => ({ ...s, [k]: null }))));
    return () => { live = false; };
  }, []);
  const lines = snap ? [snap.a, snap.b].flatMap((p) => p.lines) : [];
  const borrowed = lines.reduce((s, l) => s + l.debt, 0n);
  const locked = lines.reduce((s, l) => s + l.collateral, 0n);
  const lockedPools = snap ? [snap.a, snap.b].filter((p) => p.lines.some((l) => l.collateral > 0n)).length : 0;
  const unit = lines.find((l) => l.debt > 0n) ? tokenName(lines.find((l) => l.debt > 0n)!.asset) : "USDC";
  const collUnit = lines.find((l) => l.collateral > 0n) ? tokenName(lines.find((l) => l.collateral > 0n)!.asset) : "XLM";
  const collDec = lines.find((l) => l.collateral > 0n)?.decimals ?? 7;
  const debtDec = lines.find((l) => l.debt > 0n)?.decimals ?? 7;
  const alertA = radar && worst(radar.a) === "alert";
  const hfA = risk.a?.health.hf ?? null;
  const hfB = risk.b?.health.hf ?? null;
  const open = snap ? [snap.a, snap.b].filter((p) => p.lines.some((l) => l.debt > 0n || l.collateral > 0n)).length : null;
  const noPositions = !!snap && open === 0;
  const lowest = [hfA, hfB].filter((v): v is bigint => v !== null).sort((x, y) => (x < y ? -1 : 1))[0] ?? null;
  const tier = hfTier(lowest);
  const lowestPos = lowest === null ? 24 : Math.max(1, Math.min(24, Math.round(Number(((lowest - 1_0000000n) * 100n) / 1_0000000n) / 100 * 24)));
  const next = alertA ? { t: "The risk monitor flagged Pool A", d: "Check a safer pool and move your loan in one transaction.", href: "/app/switch", cta: "Switch pool", tone: "bad" }
    : hfA !== null && hfA < 1_3000000n ? { t: "Your health factor is low", d: "Repay part of your debt to move away from liquidation. Smart repay suggests the exact amount.", href: "/app/repay", cta: "Repay now", tone: "warn" }
    : noPositions ? { t: "Open your first position", d: "Deposit XLM as collateral, then borrow test USDC against it.", href: "/app/borrow", cta: "Open a position", tone: "ok" }
    : { t: "All good", d: "Nothing needs your attention. The risk monitor keeps checking while this page is open.", href: "/app/switch", cta: "Compare pools", tone: "ok" };
  return (
    <>
      <header className="hello">
        <div><h1>{greeting()}.</h1><p>Your loans, wallet and risk on Stellar Testnet.</p></div>
        <button className="btn btn-ghost btn-sm" onClick={() => load()}>Refresh</button>
      </header>
      {loadErr && <div className="alert alert-bad">{loadErr}</div>}

      <section className="stats3">
        <div className="st">
          <span>Total borrowed</span>
          <b className="num">{snap ? <Odo text={`${amt(borrowed, debtDec)} ${unit}`} /> : <Skel w="60%" h={48} r={12} />}</b>
          <Beads on={open ?? 0} cells={2} />
          <small>{snap ? (locked > 0n ? `${amt(locked, collDec, 0)} ${collUnit} locked across ${lockedPools} ${lockedPools === 1 ? "pool" : "pools"}` : "No collateral locked yet") : "Reading the network…"}</small>
        </div>
        <div className="st">
          <span>Loan safety</span>
          <b className="num">{snap ? <Odo text={safetyText(lowest)} /> : <Skel w="60%" h={48} r={12} />}</b>
          <Beads on={snap ? lowestPos : 0} cells={24} />
          <small>{snap ? "Above 1.0 keeps your XLM safe. Below 1.0 risks liquidation." : ""}</small>
        </div>
        <div className="st">
          <span>Wallet cash</span>
          <b className="num">{balances ? <Odo text={`${amt(balances.usdc, 7)} USDC`} /> : <Skel w="70%" h={48} r={12} />}</b>
          <Beads on={balances && balances.usdc > 0n ? 24 : 0} cells={24} />
          <small>{balances ? `Available to pay or repay · ${amt(balances.xlm, 7, 0)} XLM in wallet` : ""}</small>
        </div>
      </section>

      <div className="qrow">
        <Link href="/app/borrow"><Icon name="borrow" />Borrow</Link>
        <Link href="/app/repay"><Icon name="repay" />Repay</Link>
        <Link href="/app/pay"><Icon name="pay" />Pay</Link>
        <Link href="/app/switch"><Icon name="switch" />Switch pool</Link>
        <Link href="/app/cards"><Icon name="credit" />Credit lines</Link>
      </div>

      <section className={`banner ${next.tone}`}>
        <span className="banner-ico">{next.tone === "ok" ? <Icon name="check" /> : "!"}</span>
        <div><b>{next.t}</b><p>{next.d}</p></div>
        <Link href={next.href} className="btn btn-primary btn-sm">{next.cta}</Link>
      </section>

      {noPositions && (
        <section className="card start">
          <div className="card-head"><h2>Get started in 3 steps</h2></div>
          <ol>
            <li><b>1</b><div><span>Fund your wallet</span><p>Your wallet holds test XLM already. This is Testnet, so nothing here has real value.</p></div></li>
            <li><b>2</b><div><span>Deposit collateral</span><p>Supply XLM to a pool. It backs the USDC you borrow.</p></div></li>
            <li><b>3</b><div><span>Borrow and move</span><p>Borrow USDC, then switch pools in one transaction whenever a better rate appears.</p></div></li>
          </ol>
        </section>
      )}

      {alertA && radar && (
        <div className="alert alert-bad evac">
          <span><b>Risk monitor:</b> Pool A shows risk ({radar.a.filter((x) => x.level === "alert").map((x) => x.label).join(", ")}).</span>
          <Link href="/app/switch" className="btn btn-primary btn-sm">Check a safer pool</Link>
        </div>
      )}

      <div className="section-row"><div><h2>Your loans (by lending pool)</h2><p className="muted" style={{ fontSize: 13, margin: "4px 0 0" }}>Each Blend pool acts like a separate lender with its own interest rate and risk rules.</p></div><span className="muted num" style={{ fontSize: 13 }}>2 pools</span></div>
      <div className="grid2">
        <PoolCard id={POOL_A} pos={snap?.a ?? null} risk={risk.a} apy={apy.a} />
        <PoolCard id={POOL_B} pos={snap?.b ?? null} risk={risk.b} apy={apy.b} />
      </div>

      <div className="grid2">
        <section className="card">
          <div className="card-head"><h2>Risk monitor</h2><span className="muted num" style={{ fontSize: 12 }}>{radar ? `updated ${new Date(radar.at * 1000).toLocaleTimeString()}` : "scanning…"}</span></div>
          {radar ? ([[POOL_A, radar.a], [POOL_B, radar.b]] as const).map(([id, sig]) => (
            <div key={id} className="radar">
              <div className="radar-head"><span className={`dot ${worst([...sig]) === "ok" ? "ok" : "bad"} ${worst([...sig])}`} />{poolLabel(id)}<b>{worst([...sig]) === "ok" ? "All clear" : worst([...sig]) === "warn" ? "Watch" : "Risk"}</b></div>
              {sig.filter((x) => x.level !== "ok").map((x, i) => <div key={i} className={`radar-sig ${x.level}`}>{x.label}: {x.detail}</div>)}
            </div>
          )) : <div className="skel-box"><Skel h={16} /><Skel h={16} w="80%" /></div>}
        </section>
        <section className="card">
          <div className="card-head"><h2>Wallet</h2><span className="badge ok">Connected</span></div>
          <div className="stats two">
            <Stat label="XLM" value={balances ? amt(balances.xlm, 7) : "…"} />
            <Stat label="USDC" value={balances ? amt(balances.usdc, 7) : "…"} />
          </div>
          <p className="mono muted" style={{ margin: "12px 0 0" }}>{address}</p>
        </section>
      </div>
    </>
  );
}
