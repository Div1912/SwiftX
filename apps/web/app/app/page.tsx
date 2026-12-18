"use client";
import Link from "next/link";
import { stressedHfOf, DEFAULT_STRESS } from "../../../../sdk/credit";
import { worst } from "../../../../sdk/guard";
import type { Position } from "../../../../sdk/positions";
import type { Risk } from "../../../../sdk/credit";
import { POOL_A, POOL_B, poolLabel, tokenName, useApp } from "../../lib/app-context";
import { Icon } from "../../lib/icons";
import { Beads, HfBadge, Odo, Skel, Stat, amt, hfText, hfTier } from "../../lib/ui";

const greeting = () => { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"; };

function PoolCard({ id, pos, risk }: { id: string; pos: Position | null; risk: Risk | null }) {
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
          <p>You have no collateral or debt on {poolLabel(id)}.</p>
          <Link href="/app/borrow" className="btn btn-primary btn-sm">Open a position</Link>
        </div>
      ) : (
        <>
          <HfBadge hf={hf} big />
          <div className="stats two">
            <Stat label="Collateral" value={coll.length ? amt(coll[0].collateral, coll[0].decimals) : "0.00"} unit={coll[0] ? tokenName(coll[0].asset) : ""} />
            <Stat label="Debt" value={debt.length ? amt(debt[0].debt, debt[0].decimals, 4) : "0.00"} unit={debt[0] ? tokenName(debt[0].asset) : ""} />
          </div>
          <div className="kvrow"><span>Health factor if prices drop {Number(DEFAULT_STRESS.shockBps) / 100}%</span><b className="num">{stressed === null ? "–" : hfText(stressed)}</b></div>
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

const TIER_TEXT = { none: "No debt on any pool", bad: "Close to liquidation", warn: "Keep an eye on it", ok: "Healthy" } as const;

export default function Overview() {
  const { address, snap, risk, balances, radar, loadErr, load } = useApp();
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
          <span>Open positions</span>
          <b className="num">{open === null ? <Skel w="40%" h={48} r={12} /> : <Odo text={String(open)} />}</b>
          <Beads on={open ?? 0} cells={2} />
          <small>{open === null ? "Reading the network…" : "out of 2 pools"}</small>
        </div>
        <div className="st">
          <span>Lowest health factor</span>
          <b className="num">{snap ? <Odo text={lowest === null ? "No debt" : hfText(lowest)} /> : <Skel w="60%" h={48} r={12} />}</b>
          <Beads on={snap ? lowestPos : 0} cells={24} />
          <small>{snap ? TIER_TEXT[tier] : ""}</small>
        </div>
        <div className="st">
          <span>Wallet balance</span>
          <b className="num">{balances ? <Odo text={amt(balances.usdc, 7)} /> : <Skel w="70%" h={48} r={12} />}</b>
          <Beads on={balances && balances.usdc > 0n ? 24 : 0} cells={24} />
          <small>{balances ? `USDC · ${amt(balances.xlm, 7, 0)} XLM for fees and collateral` : ""}</small>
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

      <div className="section-row"><h2>Your positions</h2><span className="muted num" style={{ fontSize: 13 }}>2 pools</span></div>
      <div className="grid2">
        <PoolCard id={POOL_A} pos={snap?.a ?? null} risk={risk.a} />
        <PoolCard id={POOL_B} pos={snap?.b ?? null} risk={risk.b} />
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
