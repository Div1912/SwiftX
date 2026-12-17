"use client";
import Link from "next/link";
import { stressedHfOf, DEFAULT_STRESS } from "../../../../sdk/credit";
import { worst } from "../../../../sdk/guard";
import type { Position } from "../../../../sdk/positions";
import type { Risk } from "../../../../sdk/credit";
import { POOL_A, POOL_B, poolLabel, tokenName, useApp } from "../../lib/app-context";
import { HfBadge, PageHead, Stat, amt, hfText } from "../../lib/ui";

function PoolCard({ id, pos, risk }: { id: string; pos: Position | null; risk: Risk | null }) {
  const debt = pos?.lines.filter((l) => l.debt > 0n) ?? [];
  const coll = pos?.lines.filter((l) => l.collateral > 0n) ?? [];
  const empty = pos && debt.length === 0 && coll.length === 0;
  const hf = risk?.health.hf ?? null;
  const stressed = risk ? stressedHfOf(risk.lines, DEFAULT_STRESS.shockBps) : null;
  return (
    <section className="card">
      <div className="card-head">
        <h2>{poolLabel(id)}</h2>
        {risk && risk.unpriced.length > 0 && <span className="badge">Price missing</span>}
      </div>
      {!pos ? <div className="empty">Loading position…</div> : empty ? (
        <div className="empty-box">
          <p>No position on {poolLabel(id)}.</p>
          <Link href="/app/borrow" className="btn btn-primary btn-sm">Open a position</Link>
        </div>
      ) : (
        <>
          <HfBadge hf={hf} big />
          <div className="stats two">
            <Stat label="Collateral" value={coll.length ? amt(coll[0].collateral, coll[0].decimals) : "0.00"} unit={coll[0] ? tokenName(coll[0].asset) : ""} />
            <Stat label="Debt" value={debt.length ? amt(debt[0].debt, debt[0].decimals, 4) : "0.00"} unit={debt[0] ? tokenName(debt[0].asset) : ""} />
          </div>
          <div className="kvrow"><span>Health if collateral falls {Number(DEFAULT_STRESS.shockBps) / 100}%</span><b className="num">{stressed === null ? "–" : hfText(stressed)}</b></div>
          <div className="actions">
            <Link href="/app/repay" className="btn btn-ghost btn-sm">Repay</Link>
            <Link href="/app/borrow" className="btn btn-ghost btn-sm">Add / borrow</Link>
            {id === POOL_A && debt.length > 0 && <Link href="/app/switch" className="btn btn-primary btn-sm">Switch pool</Link>}
          </div>
        </>
      )}
    </section>
  );
}

export default function Overview() {
  const { address, snap, risk, balances, radar, loadErr, load } = useApp();
  const alertA = radar && worst(radar.a) === "alert";
  const hfA = risk.a?.health.hf ?? null;
  const next = alertA ? { t: "PoolGuard sees risk on Pool A", d: "Check a route to move your loan to a safer pool.", href: "/app/switch", cta: "Open Switch & Protect" }
    : hfA !== null && hfA < 1_3000000n ? { t: "Your health factor is low", d: "Repay part of the debt to bring it back to a safe level. Cashflow Shield suggests the exact amount.", href: "/app/repay", cta: "Open Repay" }
    : snap && snap.a.lines.length === 0 && snap.b.lines.length === 0 ? { t: "Start with a position", d: "Supply XLM as collateral and optionally borrow test USDC.", href: "/app/borrow", cta: "Open a position" }
    : { t: "All clear", d: "Nothing needs your attention right now. PoolGuard keeps watching while this page is open.", href: "/app/switch", cta: "Compare pools" };
  return (
    <>
      <PageHead title="Overview" sub="Your lending positions on Stellar Testnet, in one place."
        right={<button className="btn btn-ghost btn-sm" onClick={() => load()}>Refresh</button>} />
      {loadErr && <div className="alert alert-bad">{loadErr}</div>}
      {alertA && radar && (
        <div className="alert alert-bad evac">
          <span><b>PoolGuard: evacuation suggested.</b> Pool A shows risk ({radar.a.filter((x) => x.level === "alert").map((x) => x.label).join(", ")}).</span>
          <Link href="/app/switch" className="btn btn-primary btn-sm">Check route</Link>
        </div>
      )}
      <div className="grid2">
        <PoolCard id={POOL_A} pos={snap?.a ?? null} risk={risk.a} />
        <PoolCard id={POOL_B} pos={snap?.b ?? null} risk={risk.b} />
      </div>
      <div className="grid3b">
        <section className="card">
          <div className="card-head"><h2>Wallet</h2></div>
          <div className="stats two">
            <Stat label="XLM" value={balances ? amt(balances.xlm, 7) : "…"} />
            <Stat label="USDC" value={balances ? amt(balances.usdc, 7) : "…"} />
          </div>
          <p className="mono muted" style={{ margin: "12px 0 0" }}>{address}</p>
        </section>
        <section className="card">
          <div className="card-head"><h2>PoolGuard</h2><span className="muted num" style={{ fontSize: 12 }}>{radar ? `updated ${new Date(radar.at * 1000).toLocaleTimeString()}` : "scanning…"}</span></div>
          {radar ? ([[POOL_A, radar.a], [POOL_B, radar.b]] as const).map(([id, sig]) => (
            <div key={id} className="radar">
              <div className="radar-head"><span className={`dot ${worst([...sig]) === "ok" ? "ok" : "bad"} ${worst([...sig])}`} />{poolLabel(id)}<b>{worst([...sig]) === "ok" ? "All clear" : worst([...sig]) === "warn" ? "Watch" : "Risk"}</b></div>
              {sig.filter((x) => x.level !== "ok").map((x, i) => <div key={i} className={`radar-sig ${x.level}`}>{x.label}: {x.detail}</div>)}
            </div>
          )) : <div className="empty">Scanning both pools…</div>}
        </section>
        <section className="card">
          <div className="card-head"><h2>Next step</h2></div>
          <p style={{ margin: "0 0 4px", fontWeight: 600 }}>{next.t}</p>
          <p className="muted" style={{ margin: "0 0 14px", fontSize: 14 }}>{next.d}</p>
          <Link href={next.href} className="btn btn-primary btn-sm">{next.cta}</Link>
        </section>
      </div>
    </>
  );
}
