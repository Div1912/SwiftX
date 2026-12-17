"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { FibreCanvas } from "./FibreCanvas";
import { scrambleLine } from "./scramble";
import { STORY_TRACKS } from "./tracks";

const HERO_EYE = "BLEND V2 · STELLAR TESTNET";
const HERO_L1 = "Move your Blend loan";
const HERO_L2 = "without paying it off first";

const SECB_EYE = "HOW THE MOVE WORKS";
const SECB_L1 = "One signature.";
const SECB_L2 = "Nothing left half-done.";

const SECC_EYE = "SAFETY & ORACLE CHECKS";
const SECC_L1 = "Every route is checked";
const SECC_L2 = "before you sign";

function ScrambledText({
  text,
  elapsed,
  seed,
  instant,
}: {
  text: string;
  elapsed: number;
  seed: number;
  instant: boolean;
}) {
  const { resolved, pending } = scrambleLine(text, elapsed, seed, instant);
  return (
    <>
      <span>{resolved}</span>
      {pending ? <span className="ef-scramble-pending">{pending}</span> : null}
    </>
  );
}

export function EnergyFibresLanding() {
  const [reducedMotion, setReducedMotion] = useState(false);
  const [uiState, setUiState] = useState({
    tau: 3.2,
    introSec: 0,
    isNarrow: false,
  });

  const lastUpdateRef = useRef(0);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = () => setReducedMotion(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const handleFrame = useCallback((tau: number, introSec: number) => {
    const now = performance.now();
    if (now - lastUpdateRef.current < 15) return;
    lastUpdateRef.current = now;
    const isNarrow = window.innerWidth <= 820 || window.innerWidth < window.innerHeight;
    setUiState((prev) => {
      if (
        Math.abs(prev.tau - tau) < 0.001 &&
        introSec > 3.5 &&
        prev.introSec > 3.5 &&
        prev.isNarrow === isNarrow
      ) {
        return prev;
      }
      return { tau, introSec, isNarrow };
    });
  }, []);

  const { tau, introSec, isNarrow } = uiState;

  const navAlpha = reducedMotion ? 1 : Math.min(1, Math.max(0, (introSec - 0.067) / 0.07));
  const heroScrambleT = reducedMotion ? 10 : Math.max(0, introSec - 0.13);
  const pillWipeRaw = reducedMotion ? 1 : Math.min(1, Math.max(0, (introSec - 0.83) / 0.3));
  const pillWipe = 1 - Math.pow(1 - pillWipeRaw, 3);
  const heroParaAlpha = reducedMotion ? 1 : Math.min(1, Math.max(0, (introSec - 0.97) / 0.33));
  const demoBtnAlpha = reducedMotion ? 1 : Math.min(1, Math.max(0, (introSec - 1.17) / 0.15));

  const heroSlide = STORY_TRACKS.heroTextSlide.eval(tau);
  const heroOpacity = 1 - heroSlide;
  const isNavSunk = tau > 3.45;

  const secBReveal = STORY_TRACKS.secBReveal.eval(tau);
  const secBSlide = STORY_TRACKS.secBSlide.eval(tau);
  const secBVisible = tau >= 4.7;
  const secBElapsed = secBVisible ? Math.max(0, (tau - 4.75) * 2.2) : 0;
  const secBAlpha = secBReveal * (1 - secBSlide);

  const secCReveal = STORY_TRACKS.secCReveal.eval(tau);
  const secCSlide = STORY_TRACKS.secCSlide.eval(tau);
  const secCVisible = tau >= 13.9;
  const secCElapsed = secCVisible ? Math.max(0, (tau - 13.95) * 2.2) : 0;
  const secCAlpha = secCReveal * (1 - secCSlide);

  const dashP = STORY_TRACKS.dashRise.eval(tau);
  const dashTilt = (1 - dashP) * 48;
  const dashY = (1 - dashP) * 62;
  const dashOpacity = Math.min(1, dashP * 1.6);

  return (
    <div className="ef-root">
      <div className="ef-track" aria-hidden="true" />

      <div className="ef-stage">
        <FibreCanvas onFrame={handleFrame} reducedMotion={reducedMotion} />

        {/* Nav Strip */}
        <header
          className={`ef-nav${isNavSunk ? " is-sunk" : ""}`}
          style={{ opacity: navAlpha }}
        >
          <Link href="/" className="ef-brand">
            <svg
              width="28"
              height="22"
              viewBox="0 0 28 22"
              fill="none"
              aria-hidden="true"
              style={{ width: "calc(26 * var(--u))", height: "auto" }}
            >
              <defs>
                <linearGradient id="efGoldGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#f4d898" />
                  <stop offset="100%" stopColor="#c8913f" />
                </linearGradient>
              </defs>
              <path d="M5 19L10.5 3H14.5L9 19H5Z" fill="url(#efGoldGrad)" />
              <path d="M12 19L17.5 3H21.5L16 19H12Z" fill="url(#efGoldGrad)" opacity="0.86" />
              <path d="M19 19L23 7.5H27L23 19H19Z" fill="url(#efGoldGrad)" opacity="0.65" />
            </svg>
            <span>SWITCH</span>
          </Link>

          <nav className="ef-nav-links" aria-label="Primary">
            <a href="#top" className="ef-nav-link">
              Protocol
            </a>
            <a href="#invariants" className="ef-nav-link">
              Invariants +
            </a>
            <Link href="/proof" className="ef-nav-link">
              Testnet Proof
            </Link>
            <Link href="/app" className="ef-nav-link">
              Console
            </Link>
          </nav>

          <Link href="/login" className="ef-nav-cta">
            Launch App
          </Link>
        </header>

        {/* Moment 1: Hero */}
        <section
          className="ef-hero ef-glass-card"
          style={{
            opacity: heroOpacity,
            pointerEvents: heroOpacity < 0.05 ? "none" : "auto",
            transform: isNarrow
              ? `translate3d(0, ${-heroSlide * 65}vh, 0)`
              : `translate3d(0, calc(-185 * var(--u) - ${heroSlide * 75}vh), 0)`,
          }}
        >
          <div className="ef-eyebrow">
            <span className="ef-ring-icon" aria-hidden="true" />
            <ScrambledText
              text={HERO_EYE}
              elapsed={heroScrambleT}
              seed={11}
              instant={reducedMotion}
            />
          </div>

          <h1 className="ef-h1">
            <ScrambledText
              text={HERO_L1}
              elapsed={heroScrambleT}
              seed={22}
              instant={reducedMotion}
            />
            <br />
            <ScrambledText
              text={HERO_L2}
              elapsed={Math.max(0, heroScrambleT - 0.27)}
              seed={33}
              instant={reducedMotion}
            />
          </h1>

          <p className="ef-para" style={{ opacity: heroParaAlpha }}>
            Moving a loan between Blend pools usually means finding spare cash
            to repay your old debt before you can touch your collateral. SWITCH
            handles the whole move in one Soroban transaction—borrowing from the
            new pool to close the old one.
          </p>

          <div className="ef-spec-row" style={{ opacity: heroParaAlpha }}>
            <span className="ef-spec-item">
              <span className="ef-spec-dot" aria-hidden="true" />
              Zero upfront USDC
            </span>
            <span className="ef-spec-item">
              <span className="ef-spec-dot" aria-hidden="true" />
              Reverts if any check fails
            </span>
            <span className="ef-spec-item">
              <span className="ef-spec-dot" aria-hidden="true" />
              Fee-sponsored option
            </span>
          </div>

          <div className="ef-hero-actions">
            <Link
              href="/login"
              className="ef-btn-white"
              style={{
                clipPath: `inset(0 ${(1 - pillWipe) * 100}% 0 0 round 9999px)`,
              }}
            >
              <span className="ef-plus-disc" aria-hidden="true">
                +
              </span>
              <span>Open SWITCH</span>
            </Link>

            <Link
              href="/proof"
              className="ef-btn-dark"
              style={{ opacity: demoBtnAlpha }}
            >
              See Testnet Proof
            </Link>
          </div>
        </section>

        {/* Moment 2: Section B */}
        <section
          className="ef-sec-b ef-glass-card"
          style={{
            opacity: secBAlpha,
            pointerEvents: secBAlpha < 0.05 ? "none" : "auto",
            transform: isNarrow
              ? `translate3d(0, ${-secBSlide * 65}vh, 0)`
              : `translate3d(0, calc(66 * var(--u) - ${secBSlide * 70}vh), 0)`,
          }}
        >
          <div className="ef-eyebrow">
            <span className="ef-ring-icon" aria-hidden="true" />
            <ScrambledText
              text={SECB_EYE}
              elapsed={secBElapsed}
              seed={44}
              instant={reducedMotion}
            />
          </div>

          <h2 className="ef-h2-b">
            <ScrambledText
              text={SECB_L1}
              elapsed={secBElapsed}
              seed={55}
              instant={reducedMotion}
            />
            <br />
            <ScrambledText
              text={SECB_L2}
              elapsed={Math.max(0, secBElapsed - 0.27)}
              seed={66}
              instant={reducedMotion}
            />
          </h2>

          <p
            className="ef-para"
            style={{ opacity: Math.min(1, secBReveal * 1.4), marginBottom: "calc(16 * var(--u))" }}
          >
            Because Blend pools are isolated, moving a position by hand takes
            multiple transactions and spare capital. SWITCH chains the flash
            loan, repayment, and collateral deposit into one atomic call.
          </p>

          <ul className="ef-step-list" style={{ opacity: Math.min(1, secBReveal * 1.4) }}>
            <li>
              <strong>1. Destination pool fronts the repayment:</strong> Pool B
              lends the exact USDC needed to clear your Pool A debt.
            </li>
            <li>
              <strong>2. Collateral moves straight across:</strong> Your XLM is
              withdrawn from Pool A and locked in Pool B.
            </li>
            <li>
              <strong>3. The router checks the math:</strong> Source debt must hit
              zero and your health factor must hold—or everything reverts.
            </li>
          </ul>
        </section>

        {/* Moment 3: Section C */}
        <section
          className="ef-sec-c ef-glass-card"
          style={{
            opacity: secCAlpha,
            pointerEvents: secCAlpha < 0.05 ? "none" : "auto",
            transform: isNarrow
              ? `translate3d(0, ${-secCSlide * 65}vh, 0)`
              : `translate3d(-50%, calc(168 * var(--u) - ${secCSlide * 70}vh), 0)`,
          }}
        >
          <div className="ef-eyebrow" style={{ justifyContent: "center" }}>
            <span className="ef-ring-icon" aria-hidden="true" />
            <ScrambledText
              text={SECC_EYE}
              elapsed={secCElapsed}
              seed={77}
              instant={reducedMotion}
            />
          </div>

          <h2 className="ef-h2-c">
            <ScrambledText
              text={SECC_L1}
              elapsed={secCElapsed}
              seed={88}
              instant={reducedMotion}
            />
            <br />
            <ScrambledText
              text={SECC_L2}
              elapsed={Math.max(0, secCElapsed - 0.27)}
              seed={99}
              instant={reducedMotion}
            />
          </h2>

          <p
            className="ef-para"
            style={{
              margin: "0 auto",
              maxWidth: "calc(580 * var(--u))",
              opacity: Math.min(1, secCReveal * 1.4),
            }}
          >
            Stale or manipulated price feeds can drain a lending pool in
            minutes. SWITCH checks destination prices against an independent
            Reflector SEP-40 feed, enforces your minimum health factor, and
            watches both pools every 30 seconds with PoolGuard.
          </p>

          <div className="ef-pill-row" style={{ opacity: Math.min(1, secCReveal * 1.4) }}>
            <span className="ef-detail-pill">Reflector SEP-40</span>
            <span className="ef-detail-pill">30s PoolGuard Radar</span>
            <span className="ef-detail-pill">Signed Expiry &amp; HF Guards</span>
          </div>
        </section>

        {/* Moment 4: Rising 3D Dashboard */}
        <section
          className="ef-dash-wrap"
          aria-label="SWITCH Protocol Dashboard Preview"
          style={{
            opacity: dashOpacity,
            pointerEvents: dashP < 0.2 ? "none" : "auto",
            transform: `translate3d(-50%, ${dashY}vh, 0) perspective(calc(1400 * var(--u))) rotateX(${dashTilt}deg)`,
          }}
        >
          <div className="ef-dash">
            <aside className="ef-dash-side">
              <Link href="/app" className="ef-dash-nav-item active">
                Dashboard
              </Link>
              <Link href="/app" className="ef-dash-nav-item">
                Pool Compare
              </Link>
              <Link href="/app" className="ef-dash-nav-item">
                PoolGuard Radar
              </Link>
              <Link href="/app" className="ef-dash-nav-item">
                Rescue Policy
              </Link>
              <Link href="/proof" className="ef-dash-nav-item">
                Testnet Proof
              </Link>
            </aside>

            <div className="ef-dash-main">
              <div className="ef-kpi-row">
                <div className="ef-kpi">
                  <div className="ef-kpi-label">
                    <span>Migrated Debt</span>
                    <span className="ef-chip">100%</span>
                  </div>
                  <div className="ef-kpi-val">300 USDC</div>
                </div>
                <div className="ef-kpi">
                  <div className="ef-kpi-label">
                    <span>Collateral Moved</span>
                    <span className="ef-chip">Atomic</span>
                  </div>
                  <div className="ef-kpi-val">8,000 XLM</div>
                </div>
                <div className="ef-kpi">
                  <div className="ef-kpi-label">
                    <span>Resulting HF</span>
                  </div>
                  <div className="ef-kpi-val">2.00</div>
                </div>
                <div className="ef-kpi">
                  <div className="ef-kpi-label">
                    <span>Borrower Gas</span>
                  </div>
                  <div className="ef-kpi-val">0 XLM</div>
                </div>
              </div>

              <div className="ef-payout-bar">
                <span>
                  Confirmed Freighter Run (A2 → B2, Router v3):{" "}
                  <strong>100.10 USDC repaid · 3,000 XLM moved</strong>
                </span>
                <Link href="/proof" className="ef-dash-link">
                  Inspect Testnet Proof →
                </Link>
              </div>

              <div className="ef-dash-mid">
                <div className="ef-panel">
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      fontSize: "calc(13 * var(--u))",
                      fontWeight: 500,
                    }}
                  >
                    <span>Pool Borrow APY Comparison</span>
                    <span style={{ color: "var(--ef-muted)" }}>Source → Dest</span>
                  </div>
                  <div className="ef-bars">
                    {[
                      { pct: 86, label: "Pool A" },
                      { pct: 58, label: "Pool A2" },
                      { pct: 36, label: "Pool B" },
                      { pct: 24, label: "Pool B2" },
                      { pct: 14, label: "Net APY" },
                    ].map((b) => (
                      <div key={b.label} className="ef-bar-col">
                        <div className="ef-bar-3d" style={{ height: `${b.pct}%` }} />
                        <span
                          style={{
                            fontSize: "calc(10 * var(--u))",
                            color: "var(--ef-muted)",
                          }}
                        >
                          {b.label}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="ef-panel" style={{ display: "flex", flexDirection: "column", gap: "calc(10 * var(--u))" }}>
                  <div style={{ fontSize: "calc(13 * var(--u))", fontWeight: 500 }}>
                    On-Chain Telemetry
                  </div>
                  <div
                    style={{
                      fontSize: "calc(12 * var(--u))",
                      color: "var(--ef-muted)",
                      lineHeight: 1.45,
                    }}
                  >
                    <strong style={{ color: "var(--ef-text)", fontWeight: 500 }}>
                      Reflector SEP-40 Verified:
                    </strong>{" "}
                    Destination oracle freshness & deviation checks passed before flash-loan
                    settlement.
                  </div>
                  <div
                    style={{
                      fontSize: "calc(12 * var(--u))",
                      color: "var(--ef-muted)",
                      lineHeight: 1.45,
                    }}
                  >
                    <strong style={{ color: "var(--ef-text)", fontWeight: 500 }}>
                      PoolGuard Radar Active:
                    </strong>{" "}
                    30s polling for oracle drift, utilization spikes, and rescue policy triggers.
                  </div>
                </div>
              </div>

              <div className="ef-opp-row">
                <div className="ef-opp-tile">
                  <div style={{ fontSize: "calc(11 * var(--u))", color: "var(--ef-muted)" }}>
                    Router v3
                  </div>
                  <div style={{ fontSize: "calc(14 * var(--u))", fontWeight: 500, marginTop: "calc(4 * var(--u))" }}>
                    A2 → B2 · 8,000 XLM
                  </div>
                </div>
                <div className="ef-opp-tile">
                  <div style={{ fontSize: "calc(11 * var(--u))", color: "var(--ef-muted)" }}>
                    Fee Sponsorship
                  </div>
                  <div style={{ fontSize: "calc(14 * var(--u))", fontWeight: 500, marginTop: "calc(4 * var(--u))" }}>
                    /api/sponsor · 0 XLM
                  </div>
                </div>
                <div className="ef-opp-tile">
                  <div style={{ fontSize: "calc(11 * var(--u))", color: "var(--ef-muted)" }}>
                    Passkey Wallet
                  </div>
                  <div style={{ fontSize: "calc(14 * var(--u))", fontWeight: 500, marginTop: "calc(4 * var(--u))" }}>
                    C-Address Verified
                  </div>
                </div>
                <div className="ef-opp-tile">
                  <div style={{ fontSize: "calc(11 * var(--u))", color: "var(--ef-muted)" }}>
                    Oracle Guard
                  </div>
                  <div style={{ fontSize: "calc(14 * var(--u))", fontWeight: 500, marginTop: "calc(4 * var(--u))" }}>
                    4,500 bps Caught
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
