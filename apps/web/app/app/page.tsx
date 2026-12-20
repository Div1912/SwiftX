"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { poolRates } from "../../../../sdk/discover";
import { pctText } from "../../../../sdk/rates";
import { stressedHfOf, DEFAULT_STRESS } from "../../../../sdk/credit";
import { worst } from "../../../../sdk/guard";
import type { Position } from "../../../../sdk/positions";
import { oraclePrices, type Risk } from "../../../../sdk/credit";
import deploy from "../../../cli/testnet.json";
import { POOL_A, POOL_B, USDC, XLM, poolLabel, tokenName, useApp } from "../../lib/app-context";
import { Icon } from "../../lib/icons";
import { Beads, Odo, Skel, Stat, TokenLogo, amt, hfText, hfTier, type Tier } from "../../lib/ui";
import { PROFILE_EVENT, cachedProfile } from "../../lib/profile";

/** The first name to greet: the saved profile's, then the ID's display name. */
function useFirstName(address: string, label: string | undefined) {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    if (!address) return;
    const read = () => setName(cachedProfile(address)?.displayName ?? null);
    read();
    addEventListener(PROFILE_EVENT, read);
    return () => removeEventListener(PROFILE_EVENT, read);
  }, [address]);
  return (name || label || "").trim().split(" ").filter(Boolean)[0] || null;
}

/** Inline token marks (no external images). */
const XlmLogo = () => (
  <svg width="38" height="38" viewBox="0 0 38 38" aria-hidden="true"><circle cx="19" cy="19" r="18.25" fill="#171b26" stroke="rgba(255,255,255,0.16)" strokeWidth="1.5" />
    <ellipse cx="19" cy="19" rx="10" ry="4.2" transform="rotate(-28 19 19)" fill="none" stroke="#fff" strokeWidth="1.6" />
    <circle cx="19" cy="19" r="2.2" fill="#fff" /><circle cx="27.6" cy="14.2" r="1.7" fill="#fff" /></svg>
);
const UsdcLogo = () => (
  <svg width="38" height="38" viewBox="0 0 38 38" aria-hidden="true"><circle cx="19" cy="19" r="19" fill="#2775ca" />
    <path d="M23.6 22.1c0-2.4-1.5-3.2-4.5-3.6-2.1-.3-2.5-.8-2.5-1.7 0-.9.7-1.4 2-1.4 1.2 0 1.9.4 2.2 1.4.1.2.3.3.5.3h1.1c.3 0 .5-.2.5-.5v-.1c-.3-1.4-1.4-2.4-2.9-2.6v-1.5c0-.3-.2-.5-.5-.6h-1c-.3 0-.5.2-.6.6v1.4c-1.9.3-3.1 1.5-3.1 3.1 0 2.3 1.4 3.1 4.4 3.5 2 .4 2.7.9 2.7 1.8s-.9 1.6-2.1 1.6c-1.7 0-2.3-.7-2.5-1.7-.1-.3-.3-.4-.5-.4H15c-.3 0-.5.2-.5.5v.1c.3 1.6 1.3 2.7 3.4 3v1.5c0 .3.2.5.6.6h1c.3 0 .5-.2.6-.6v-1.5c1.9-.3 3.1-1.6 3.1-3.3z" fill="#fff" /></svg>
);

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
  const dpx = debt[0] ? risk?.lines.find((l) => l.asset === debt[0].asset)?.price ?? 0n : 0n;
  const debtUsd = debt[0] && dpx > 0n && debt[0].decimals === 7 ? (debt[0].debt * dpx) / 10_000_000n : null;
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
            <Stat label="Debt" value={debtUsd !== null ? `$${amt(debtUsd, 7, 2)}` : debt.length ? amt(debt[0].debt, debt[0].decimals, 4) : "0.00"} unit={debtUsd !== null ? "" : debt[0] ? tokenName(debt[0].asset) : ""} sub={debt.length ? `${amt(debt[0].debt, debt[0].decimals, 4)} ${tokenName(debt[0].asset)}` : undefined} />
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
  const { address, me, snap, risk, balances, radar, loadErr, load } = useApp();
  const first = useFirstName(address, me?.label);
  // Borrow rate per pool (undefined = still loading, null = unavailable). Loaded on the side, never blocks the page.
  const [apy, setApy] = useState<{ a?: bigint | null; b?: bigint | null }>({});
  useEffect(() => {
    let live = true;
    ([[POOL_A, "a"], [POOL_B, "b"]] as const).forEach(([pool, k]) =>
      poolRates(pool, USDC, XLM).then((r) => live && setApy((s) => ({ ...s, [k]: r.borrowApy }))).catch(() => live && setApy((s) => ({ ...s, [k]: null }))));
    return () => { live = false; };
  }, []);
  const radarLevel = radar ? worst([...radar.a, ...radar.b]) : "ok";
  // Wallet prices come straight from the oracle, so they show even without a loan. Test USDC falls back to $1.00.
  const [px, setPx] = useState<{ xlm: bigint | null; usdc: bigint } | null>(null);
  useEffect(() => {
    let live = true;
    oraclePrices(deploy.oracle.adapter, [XLM, USDC]).then(([xlm, usdc]) => live && setPx({ xlm, usdc: usdc ?? 1_0000000n }));
    return () => { live = false; };
  }, [snap]);
  const xlmPx = px?.xlm ?? null, usdcPx = px?.usdc ?? null;
  const usdOf = (bal: bigint | undefined, px: bigint | null) => (bal === undefined || px === null ? null : (bal * px) / 10_000_000n); // 7-decimal balance x 7-decimal price
  const usdA = usdOf(balances?.xlm, xlmPx), usdB = usdOf(balances?.usdc, usdcPx);
  const totalUsd = usdA !== null && usdB !== null ? usdA + usdB : null;
  const usdText = (v: bigint) => amt(v, 7, 2);
  const [copied, setCopied] = useState(false);
  const copyAddr = () => { navigator.clipboard?.writeText(address).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => {}); };
  const lines = snap ? [snap.a, snap.b].flatMap((p) => p.lines) : [];
  const borrowed = lines.reduce((s, l) => s + l.debt, 0n);
  const locked = lines.reduce((s, l) => s + l.collateral, 0n);
  const lockedPools = snap ? [snap.a, snap.b].filter((p) => p.lines.some((l) => l.collateral > 0n)).length : 0;
  const unit = lines.find((l) => l.debt > 0n) ? tokenName(lines.find((l) => l.debt > 0n)!.asset) : "USDC";
  const collUnit = lines.find((l) => l.collateral > 0n) ? tokenName(lines.find((l) => l.collateral > 0n)!.asset) : "XLM";
  const collDec = lines.find((l) => l.collateral > 0n)?.decimals ?? 7;
  const debtDec = lines.find((l) => l.debt > 0n)?.decimals ?? 7;
  const borrowedUsd = debtDec === 7 && unit === "USDC" ? usdOf(borrowed, usdcPx) : null;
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
        <div>
          <h1>{first ? `Welcome back, ${first}` : "Welcome back"}</h1>
          <p>{!balances || !snap ? "Reading your wallet and loans on Stellar Testnet…"
            : `${totalUsd !== null ? `Your wallet holds $${usdText(totalUsd)}` : "Your wallet is ready"}${alertA ? ", and Pool A needs a look." : hfA !== null && hfA < 1_3000000n ? ", and your loan health is getting low." : noPositions ? ". Open a loan whenever you are ready." : ", and your loans look healthy."}`}</p>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={() => load()}>Refresh</button>
      </header>
      {loadErr && <div className="alert alert-bad">{loadErr}</div>}

      <div className="grid2" style={{ marginTop: 4 }}>
        <section className="card">
          <div className="card-head"><h2>Your wallet</h2><span className="badge ok">Connected</span></div>
          <span className="muted" style={{ fontSize: 14 }}>Total wallet value</span>
          <div className="num" style={{ fontSize: 46, fontWeight: 300, letterSpacing: "-0.05em", lineHeight: 1.1, margin: "6px 0 10px" }}>
            {balances && totalUsd !== null ? <Odo text={`$${usdText(totalUsd)}`} /> : balances && px ? "–" : <Skel w="55%" h={48} r={12} />}
          </div>
          <button type="button" className="chip" onClick={copyAddr} title="Copy wallet address" style={{ marginBottom: 14 }}>
            <span className="mono">{address.slice(0, 6)}…{address.slice(-6)}</span> · {copied ? "Copied" : "Copy"}
          </button>
          {[{ k: "XLM", name: "Stellar Lumens", logo: <TokenLogo sym="XLM" fallback={<XlmLogo />} />, bal: balances?.xlm, usd: usdOf(balances?.xlm, xlmPx) },
            { k: "USDC", name: "USD Coin", logo: <TokenLogo sym="USDC" fallback={<UsdcLogo />} />, bal: balances?.usdc, usd: usdOf(balances?.usdc, usdcPx) }].map((r) => (
            <div key={r.k} className="kvrow" style={{ alignItems: "center", gap: 12 }}>
              <span style={{ display: "flex", alignItems: "center", gap: 12 }}>{r.logo}<span><b style={{ display: "block", fontWeight: 600 }}>{r.name}</b><span className="muted" style={{ fontSize: 13 }}>{r.k}</span></span></span>
              <span style={{ textAlign: "right" }}><b className="num" style={{ display: "block" }}>{r.bal === undefined ? <Skel w={90} h={16} /> : amt(r.bal, 7, 2)}</b><span className="muted num" style={{ fontSize: 13 }}>{r.bal === undefined ? "" : r.usd === null ? (px ? "price unavailable" : "price loading…") : `$${usdText(r.usd)}`}</span></span>
            </div>
          ))}
          <div className="wact" aria-label="Wallet actions">
            {[{ href: "/app/fund?tab=buy", icon: "buy", t: "Buy", d: "From an anchor" },
              { href: "/app/fund", icon: "swap", t: "Swap", d: "XLM ⇄ USDC" },
              { href: "/app/fund?tab=bridge", icon: "bridge", t: "Bridge", d: "Circle CCTP" }].map((a) => (
              <Link key={a.t} href={a.href} className="wact-tile">
                <span className="wact-ico"><Icon name={a.icon} /></span>
                <b>{a.t}</b><small>{a.d}</small>
              </Link>
            ))}
          </div>
          <Link href="/app/fund?tab=swap&mode=repay" className="wact-repay">
            <span className="wact-ico"><Icon name="repay" /></span>
            <span><b>Repay a loan from your wallet</b><small>Pay with XLM or Circle USDC</small></span>
            <span className="wact-go"><Icon name="chevron" /></span>
          </Link>
        </section>

        <section className="card">
          <div className="card-head"><h2>Loan summary</h2>{radar && <span className={`badge ${radarLevel === "ok" ? "ok" : ""}`}>{radarLevel === "ok" ? "All clear" : radarLevel === "warn" ? "Watch" : "Risk"}</span>}</div>
          <span className="muted" style={{ fontSize: 14 }}>Total borrowed</span>
          <div className="num" style={{ fontSize: 46, fontWeight: 300, letterSpacing: "-0.05em", lineHeight: 1.1, margin: "6px 0 4px" }}>
            {snap ? <Odo text={borrowedUsd !== null ? `$${usdText(borrowedUsd)}` : `${amt(borrowed, debtDec)} ${unit}`} /> : <Skel w="60%" h={48} r={12} />}
          </div>
          <small className="muted" style={{ fontSize: 13, display: "flex", alignItems: "center", gap: 6 }}>
            {snap ? <>{unit === "USDC" && <span style={{ display: "inline-flex", zoom: 0.42 }}><TokenLogo sym="USDC" fallback={<UsdcLogo />} /></span>}{amt(borrowed, debtDec)} {unit}{locked > 0n ? ` · ${amt(locked, collDec, 0)} ${collUnit} locked across ${lockedPools} ${lockedPools === 1 ? "pool" : "pools"}` : " · No collateral locked yet"}</> : "Reading the network…"}
          </small>
          <div style={{ marginTop: 22 }}>
            <span className="muted" style={{ fontSize: 14 }}>Loan safety</span>
            <div className="num" style={{ fontSize: 34, fontWeight: 300, letterSpacing: "-0.04em", margin: "4px 0 8px" }}>
              {snap ? <Odo text={lowest === null ? "No debt" : `${SAFETY[tier]} ${hfText(lowest)}`} /> : <Skel w="45%" h={38} r={12} />}
            </div>
            <Beads on={snap ? lowestPos : 0} cells={24} />
            <small className="muted" style={{ display: "block", marginTop: 8, fontSize: 13 }}>Above 1.0 keeps your XLM safe. Below 1.0 risks liquidation.</small>
          </div>
          <div className="kvrow" style={{ marginTop: 14 }}><span>Risk monitor</span><b>{radar ? (radarLevel === "ok" ? "All clear" : radarLevel === "warn" ? "Watch" : "Risk detected") : "Scanning…"}</b></div>
        </section>
      </div>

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
            <li><b>1</b><div><span>Fund your wallet</span><p>A new wallet can get free test XLM. This is Testnet, so nothing here has real value.</p></div></li>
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
      </div>
    </>
  );
}
