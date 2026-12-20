"use client";
// Overview tab: collateral, debt, how much more the vaults can borrow (the pool's max utilization included), the worst
// stressed health and what borrowing costs in each pool.
import { useEffect, useState } from "react";
import Link from "next/link";
import deploy from "../../../../cli/testnet.json";
import { DEFAULT_STRESS, quotePay, readMarket, readRisk } from "../../../../../sdk/credit";
import { effectiveBorrowable } from "../../../../../sdk/blend";
import { borrowApr, pctText, toApy, type RateConfig, type RateData } from "../../../../../sdk/rates";
import { addr, read } from "../../../../../sdk/positions";
import { USDC, XLM } from "../../../lib/app-context";
import { HfBadge, Row, Stat, amt } from "../../../lib/ui";
import { Icon } from "../../../lib/icons";
import { short } from "../../../lib/wallet";
import type { BizVault } from "./model";

interface Line { v: BizVault; collateral: bigint; debt: bigint; headroom: bigint; stressed: bigint | null }
interface View { lines: Line[]; headroom: bigint; capped: boolean; apyA: bigint; apyB: bigint }

export function Treasury({ vaults, tick, onGo }: { vaults: BizVault[]; tick: number; onGo: (tab: number) => void }) {
  const [view, setView] = useState<View | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const key = vaults.map((v) => v.vault).join();
  useEffect(() => {
    let live = true;
    (async () => {
      const market = await readMarket(deploy.pools.B, XLM, USDC);
      const lines = await Promise.all(vaults.map(async (v) => {
        const risk = await readRisk(deploy.pools.B, v.vault);
        const q = quotePay(0n, 0n, risk.lines, market, DEFAULT_STRESS, false);
        return {
          v, collateral: risk.lines.find((l) => l.asset === XLM)?.collateral ?? 0n, debt: risk.lines.find((l) => l.asset === USDC)?.debt ?? 0n,
          headroom: q.eligible, stressed: q.stressedAfter,
        };
      }));
      const [a, b] = await Promise.all([deploy.pools.A, deploy.pools.B].map((p) => read<{ config: RateConfig; data: RateData }>(p, "get_reserve", addr(USDC)).then((r) => r.value)));
      // All three vaults borrow from the same pool, so their rooms together are still limited by that pool.
      const room = effectiveBorrowable(lines.reduce((s, l) => s + l.headroom, 0n), market);
      if (live) setView({ lines, headroom: room.amount, capped: room.cappedByPool, apyA: toApy(borrowApr(a.config, a.data)), apyB: toApy(borrowApr(b.config, b.data)) });
    })().catch((e) => live && setErr((e as Error).message.split("\n")[0]));
    return () => { live = false; };
  }, [key, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  if (err) return <div className="alert alert-bad">Could not read the vaults: {err}</div>;
  if (!view) return <section className="card"><div className="empty">Reading vaults and pools on Testnet…</div></section>;
  const total = (f: (l: Line) => bigint) => view.lines.reduce((s, l) => s + f(l), 0n);
  const worst = view.lines.reduce<bigint | null>((w, l) => (l.stressed !== null && (w === null || l.stressed < w) ? l.stressed : w), null);
  return (
    <div className="stack">
      {view.apyA - view.apyB > 200_000n && (
        <div className="alert alert-warn">
          Pool A charges {pctText(view.apyA)} to borrow and Pool B {pctText(view.apyB)}: more than 2% apart. Move a loan you hold in Pool A to Pool B in one transaction. <Link href="/app/switch">Open Switch pool →</Link>
        </div>
      )}
      <section className="card">
        <div className="card-head"><h2>Company credit</h2><span className="badge">{view.lines.length} vault{view.lines.length > 1 ? "s" : ""} · Pool B</span></div>
        <div className="stats four">
          <Stat label="Can borrow now" value={amt(view.headroom, 7)} unit="USDC" sub={view.capped ? "Limited by the pool's max utilization" : "Keeps room for a 20% price drop"} />
          <Stat label="Debt" value={amt(total((l) => l.debt), 7)} unit="USDC" />
          <Stat label="XLM collateral" value={amt(total((l) => l.collateral), 7)} unit="XLM" />
          <Stat label="Borrow APY" value={pctText(view.apyB)} sub={`Pool A ${pctText(view.apyA)}`} />
        </div>
      </section>
      <section className="card">
        <div className="card-head"><h2>Safety after a 20% price drop</h2></div>
        <HfBadge hf={worst} />
        {view.lines.map((l) => <Row key={l.v.vault} k={`${l.v.kind} vault ${short(l.v.vault)}`} v={`${amt(l.collateral, 7)} XLM · debt ${amt(l.debt, 7)} USDC`} />)}
      </section>
      <div className="qrow">
        <button onClick={() => onGo(1)}><Icon name="business" />Pay a salary</button>
        <button onClick={() => onGo(3)}><Icon name="pay" />Pay an invoice</button>
        <button onClick={() => onGo(2)}><Icon name="credit" />Company cards</button>
        <button onClick={() => onGo(4)}><Icon name="activity" />Get the statement</button>
      </div>
    </div>
  );
}
