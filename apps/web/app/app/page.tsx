"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import deploy from "../../../cli/testnet.json";
import { fmt, getPosition, NET, parseUnits, type Position } from "../../../../sdk/positions";
import { checkRoute, positionHealth, quoteFromPosition, type Quote, type RouteCheck } from "../../../../sdk/risk";
import { DEFAULT_MIN_HF, executeMigrate, prepareMigrate, waitForTx, withGuards, type MigrationIntent, type Pending, type Receipt, type Status } from "../../../../sdk/tx";
import { currentAddress, freighterSigner, short } from "../../lib/wallet";
import { assess, scanPool, worst, type PoolScan, type Signal } from "../../../../sdk/guard";
import { comparePools, discoverPools, type Candidate } from "../../../../sdk/discover";
import { pctText } from "../../../../sdk/rates";
import { poolRates } from "../../../../sdk/discover";
import { mergeHistory, migrationHistory, verifySaved, type HistoryItem } from "../../../../sdk/history";
import { evaluatePolicy, loadPolicy, savePolicy, type RescuePolicy } from "../../../../sdk/policy";

const POOL_A = deploy.pools.A;
const POOL_B = deploy.pools.B;
// Replace raw contract IDs in messages with readable names.
const pretty = (t: string) => Object.entries(deploy.assets).reduce((acc, [k, v]) => acc.split(v).join(k), t);
const poolLabel = (id: string) => (id === POOL_A ? "Pool A" : id === POOL_B ? "Pool B" : short(id));
const name = (id: string) => Object.entries(deploy.assets).find(([, v]) => v === id)?.[0] ?? short(id);
const KNOWN: Record<string, string> = {
  [deploy.router]: "SwitchRouter", [POOL_A]: "Pool A", [POOL_B]: "Pool B",
  ...Object.fromEntries(Object.entries(deploy.assets).map(([k, v]) => [v, `${k} token`])),
};
// "CBBJ…LBMQ.migrate" -> "SwitchRouter.migrate"
const labelAuth = (line: string) => {
  const m = line.match(/^(\s*)(\w{4})…(\w{4})\.(.*)$/);
  const hit = m && Object.entries(KNOWN).find(([id]) => id.startsWith(m[2]) && id.endsWith(m[3]));
  return m && hit ? `${m[1]}${hit[1]}.${m[4]}` : line;
};
const STEPS: Status[] = ["simulating", "signing", "submitted", "confirmed"];
const LABEL: Record<Status, string> = {
  simulating: "Simulating", signing: "Waiting for your signature", submitted: "Submitted to Testnet",
  confirmed: "Confirmed", reverted: "Reverted on chain", expired: "Expired: not included in time",
  rejected: "Not submitted",
};
const FAILED: Status[] = ["reverted", "expired", "rejected"];
const RESULT: Record<string, string> = {
  confirmed: "Migration confirmed", reverted: "Transaction reverted on chain: nothing moved",
  expired: "Transaction expired: it was never included, nothing moved", rejected: "Transaction was not accepted: nothing moved",
};
// A submitted tx survives a page reload: its hash is kept until it lands or expires.
const pendingKey = (a: string) => `switch:pending:${a}`;

type Snap = { a: Position; b: Position };

export default function AppScreen() {
  const router = useRouter();
  const [address, setAddress] = useState<string | null>(null);
  const [snap, setSnap] = useState<Snap | null>(null);
  const [hfA, setHfA] = useState<bigint | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [route, setRoute] = useState<RouteCheck | null>(null);
  const [auth, setAuth] = useState<string[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkErr, setCheckErr] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [failAt, setFailAt] = useState<Status | null>(null); // step where it stopped
  const [runErr, setRunErr] = useState<string | null>(null);
  // before is null when resumed after a reload; after is null when the re-read failed (never faked from before).
  const [receipt, setReceipt] = useState<{ r: Receipt; before: Snap | null; after: Snap | null } | null>(null);
  const [minHfText, setMinHfText] = useState(fmt(DEFAULT_MIN_HF, 7).slice(0, -5));
  const [maxDebtText, setMaxDebtText] = useState("");
  const [dest, setDest] = useState<{ pool: string; router: string }>({ pool: POOL_B, router: deploy.router });
  const [cmp, setCmp] = useState<{ found: number; sourceApy: bigint; list: Candidate[] } | null>(null);
  const [comparing, setComparing] = useState(false);
  const [cmpErr, setCmpErr] = useState<string | null>(null);
  const [radar, setRadar] = useState<{ a: Signal[]; b: Signal[]; at: number } | null>(null);
  const [policy, setPolicy] = useState<RescuePolicy | null>(null);
  const [policyText, setPolicyText] = useState({ triggerHf: "", minHfAfter: "", maxApy: "" });
  const [policyMsg, setPolicyMsg] = useState<string | null>(null);
  const [srcApy, setSrcApy] = useState<bigint | null>(null);
  const [hist, setHist] = useState<HistoryItem[] | null>(null);
  const [sponsor, setSponsor] = useState<{ available: boolean; sponsor?: string; maxFeeStroops?: string } | null>(null);
  const [sponsorOn, setSponsorOn] = useState(false);
  const [sponsorErr, setSponsorErr] = useState<string | null>(null);
  const [histErr, setHistErr] = useState<string | null>(null);
  const [histUnverified, setHistUnverified] = useState<string[]>([]);

  // Auth guard: the app needs a connected Freighter wallet on Testnet.
  useEffect(() => {
    currentAddress()
      .then((a) => (a ? setAddress(a) : router.replace("/login")))
      .catch(() => router.replace("/login"));
  }, [router]);

  const load = useCallback(async (owner: string) => {
    setLoadErr(null);
    try {
      const [a, b] = await Promise.all([getPosition(POOL_A, owner), getPosition(POOL_B, owner)]);
      setSnap({ a, b });
      setHfA(await positionHealth(a));
      const qa = quoteFromPosition(a);
      if (typeof qa !== "string") poolRates(POOL_A, qa.debtAsset, qa.collAsset).then((r) => setSrcApy(r.borrowApy)).catch(() => {});
      return { a, b };
    } catch (e) {
      setLoadErr((e as Error).message);
      return null;
    }
  }, []);

  useEffect(() => { if (address) load(address); }, [address, load]);

  const finish = useCallback(async (owner: string, r: Receipt, before: Snap | null) => {
    localStorage.removeItem(pendingKey(owner));
    const after = r.status === "confirmed" || r.status === "reverted" ? await load(owner) : before;
    setReceipt({ r, before, after });
    if (r.status !== "confirmed") { setFailAt(r.status === "rejected" ? "submitted" : "confirmed"); setRunErr(r.error ?? RESULT[r.status]); }
  }, [load]);

  // PoolGuard: scan both pools every 30s while this screen is open (no background service).
  useEffect(() => {
    if (!address) return;
    const hist: Record<string, PoolScan[]> = {};
    let stop = false;
    const tick = async () => {
      try {
        const assets = Object.values(deploy.assets);
        const [sa, sb] = await Promise.all([POOL_A, POOL_B].map((p) => scanPool(p, address, deploy.oracle.adapter, assets)));
        const sig = (s: PoolScan) => { const h = (hist[s.pool] ??= []); const out = assess(s, h.slice(-30), name); h.push(s); return out; };
        if (!stop) setRadar({ a: sig(sa), b: sig(sb), at: sa.at });
      } catch { /* keep the last radar on RPC errors */ }
    };
    tick();
    const id = setInterval(tick, 30_000);
    return () => { stop = true; clearInterval(id); };
  }, [address]);

  // Rescue policy: per-wallet, kept in this browser only.
  useEffect(() => {
    if (!address) return;
    const p = loadPolicy(localStorage.getItem(`switch:policy:${address}`));
    setPolicy(p);
    setPolicyText({ triggerHf: fmt(p.triggerHf, 7).slice(0, -5), minHfAfter: fmt(p.minHfAfter, 7).slice(0, -5), maxApy: fmt(p.maxBorrowApy, 5).slice(0, -3) });
  }, [address]);

  // History: only migrations confirmed on chain. The browser keeps tx hashes of migrations sent from here,
  // and each one is re-checked with getTransaction; hashes the RPC cannot confirm are shown as unverified links.
  const histKey = (a: string) => `switch:history:${a}`;
  const savedHashes = (a: string): string[] => { try { const v = JSON.parse(localStorage.getItem(histKey(a)) ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; } };
  const loadHistory = useCallback(async (owner: string) => {
    setHist(null); setHistErr(null); setHistUnverified([]);
    try {
      const routers = deploy.history.routers;
      const [events, saved] = await Promise.all([migrationHistory(routers, owner), verifySaved(savedHashes(owner), routers, owner)]);
      const seen = new Set(events.map((e) => e.hash));
      setHist(mergeHistory(events, saved.confirmed)); setHistUnverified(saved.unverified.filter((h) => !seen.has(h)));
    } catch (e) { setHistErr((e as Error).message); }
  }, []);
  useEffect(() => { if (address) loadHistory(address); }, [address, loadHistory]);

  // Fee sponsorship (Testnet relayer): only offered when the server has a sponsor configured.
  useEffect(() => {
    fetch("/api/sponsor").then((r) => r.json()).then((j) => { setSponsor(j); setSponsorOn(!!j.available); }).catch(() => setSponsor({ available: false }));
  }, []);

  // Resume a tx that was submitted before a reload.
  useEffect(() => {
    if (!address) return;
    const raw = localStorage.getItem(pendingKey(address));
    if (!raw) return;
    const p = JSON.parse(raw) as Pending;
    setStatus("submitted");
    waitForTx(p, setStatus).then((r) => finish(address, r, null));
  }, [address, finish]);

  const quote: Quote | string | null = snap ? quoteFromPosition(snap.a) : null;
  const q = quote && typeof quote !== "string" ? quote : null;
  const minHf = parseUnits(minHfText, 7);
  const maxDebt = maxDebtText.trim() === "" ? undefined : parseUnits(maxDebtText, q?.debtDecimals ?? 7) ?? -1n;
  const guardErr = minHf === null ? "Min health factor must be a number like 1.25"
    : maxDebt === -1n ? "Max debt must be a number" : q && maxDebt !== undefined && maxDebt < q.repay ? `Max debt must be at least R (${fmt(q.repay, q.debtDecimals)})` : null;
  const intent: MigrationIntent | null =
    address && q && !guardErr
      ? withGuards({ borrower: address, source_pool: POOL_A, dest_pool: dest.pool, repay_cap: q.repay, withdraw_cap: q.withdraw, deposit: q.deposit }, snap!.a.ledger, { minHf: minHf!, maxDestDebt: maxDebt })
      : null;

  async function runCompare() {
    if (!snap || !q) return;
    setComparing(true); setCmpErr(null);
    try {
      const found = await discoverPools({ ...deploy.discovery, known: Object.values(deploy.pools) });
      const r = await comparePools({ source: snap.a, quote: q, candidates: found, routers: deploy.routes, priceOracle: deploy.oracle.adapter, feeStroops: BigInt(deploy.feeStroops), xlmAsset: deploy.assets.XLM });
      setCmp({ found: found.length, sourceApy: r.source.borrowApy, list: r.candidates });
    } catch (e) {
      setCmpErr((e as Error).message.split("\n")[0]);
    } finally {
      setComparing(false);
    }
  }

  async function runChecks() {
    if (!intent || typeof quote === "string" || !quote) return;
    setChecking(true); setCheckErr(null); setRoute(null); setAuth(null); setConsent(false);
    try {
      const r = await checkRoute({ destPool: dest.pool, owner: intent.borrower, debtAsset: quote.debtAsset, collAsset: quote.collAsset, repay: quote.repay, deposit: quote.deposit });
      const sel = cmp?.list.find((c) => c.rates.pool === dest.pool);
      if (policy?.allowedPools.length && !policy.allowedPools.includes(dest.pool)) r.blockReasons.push("destination is not in your rescue policy's allowed pools");
      if (policy && sel && sel.borrowApyAfter > policy.maxBorrowApy) r.blockReasons.push(`borrow APY after ${pctText(sel.borrowApyAfter)} is above your policy max ${pctText(policy.maxBorrowApy)}`);
      if (r.hf < intent.min_hf) r.blockReasons.push(`health factor after ${fmt(r.hf, 7).slice(0, -3)} is below your minimum ${fmt(intent.min_hf, 7).slice(0, -3)}`);
      setRoute(r);
      if (r.blockReasons.length === 0) setAuth((await prepareMigrate(dest.router, intent)).auth);
    } catch (e) {
      setCheckErr((e as Error).message.split("\n")[0]);
    } finally {
      setChecking(false);
    }
  }

  // The sponsor route checks the signed tx and submits it inside a fee-bump. It throws before anything is sent.
  const viaSponsor = async (signedXdr: string) => {
    const res = await fetch("/api/sponsor", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ xdr: signedXdr }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.hash) throw new SponsorError(j.error ?? `sponsor unavailable (HTTP ${res.status})`);
    return { hash: j.hash as string };
  };

  async function execute(sponsored = sponsorOn && !!sponsor?.available) {
    if (!intent || !snap || !address) return;
    const before = snap;
    let stage: Status = "simulating";
    setRunErr(null); setReceipt(null); setFailAt(null); setSponsorErr(null);
    try {
      const r = await executeMigrate(dest.router, intent, freighterSigner, (s) => { stage = s; setStatus(s); },
        (p) => localStorage.setItem(pendingKey(address), JSON.stringify(p)), sponsored ? viaSponsor : undefined);
      await finish(address, r, before);
      if (r.status === "confirmed") {
        localStorage.setItem(histKey(address), JSON.stringify([...new Set([...savedHashes(address), r.hash])]));
        loadHistory(address);
      }
    } catch (e) {
      // Thrown before submission (simulation failed, signing cancelled, or sponsor refused): nothing was sent.
      if (e instanceof SponsorError) setSponsorErr(e.message);
      setFailAt(stage); setStatus("rejected");
      setRunErr((e as Error).message.split("\n")[0]);
    }
    setRoute(null); setAuth(null); setConsent(false);
  }

  if (!address) return <main className="center"><p className="muted">Checking wallet…</p></main>;

  const ready = !!route && route.blockReasons.length === 0 && !!auth;
  const running = status === "simulating" || status === "signing" || status === "submitted";
  const resetRoute = () => { setRoute(null); setAuth(null); setConsent(false); };
  const evalP = policy ? evaluatePolicy(policy, { hf: hfA, sourceBorrowApy: srcApy, sourceSignals: radar?.a ?? [] }, cmp?.list ?? []) : null;
  function savePolicyForm(next?: Partial<RescuePolicy>) {
    if (!policy) return;
    const t = parseUnits(policyText.triggerHf, 7), m = parseUnits(policyText.minHfAfter, 7), x = parseUnits(policyText.maxApy, 5);
    if (t === null || m === null || x === null) return setPolicyMsg("Use plain numbers, like 1.25 and 10");
    const p = { ...policy, triggerHf: t, minHfAfter: m, maxBorrowApy: x, ...next };
    setPolicy(p); localStorage.setItem(`switch:policy:${address}`, savePolicy(p)); setPolicyMsg("Saved in this browser"); resetRoute();
  }
  function prepareRescue() {
    if (!evalP?.pick || !policy) return;
    setDest({ pool: evalP.pick.rates.pool, router: evalP.pick.router! });
    setMinHfText(fmt(policy.minHfAfter, 7).slice(0, -5));
    resetRoute();
    setPolicyMsg(`Destination set to ${poolLabel(evalP.pick.rates.pool)} and min HF to ${fmt(policy.minHfAfter, 7).slice(0, -5)}. Run the route check, review and sign.`);
  }

  return (
    <>
      <div className="app-head">
        <header className="wrap topbar">
          <Link href="/" className="brand"><span className="brand-mark" />SWITCH</Link>
          <div className="row">
            <span className="badge">Testnet · unaudited</span>
            <span className="addr" title={address}>{short(address)}</span>
            <Link href="/" className="btn btn-ghost btn-sm">Log out</Link>
          </div>
        </header>
      </div>

      <main className="wrap app-grid">
        <div className="stack">
          {radar && worst(radar.a) === "alert" && q && (
            <div className="alert alert-bad evac">
              <span><b>PoolGuard: evacuation suggested.</b> Pool A shows risk ({radar.a.filter((x) => x.level === "alert").map((x) => x.label).join(", ")}). Check the route to move your loan to Pool B.</span>
              <button className="btn btn-primary btn-sm" onClick={runChecks} disabled={!intent || checking || running}>Check route</button>
            </div>
          )}
          {/* 1. Position */}
          <section className="card">
            <div className="card-head">
              <h2><span className="step">1</span>Your position on Pool A</h2>
              <button className="btn btn-ghost btn-sm" onClick={() => load(address)}>Refresh</button>
            </div>
            {loadErr && <div className="alert alert-bad">{loadErr}</div>}
            {!snap ? <div className="empty">Loading position…</div> : (
              <>
                <div className="stats">
                  <Stat label="Debt" lines={snap.a.lines.filter((l) => l.debt > 0n).map((l) => [fmt(l.debt, l.decimals), name(l.asset)])} />
                  <Stat label="Collateral" lines={snap.a.lines.filter((l) => l.collateral > 0n).map((l) => [fmt(l.collateral, l.decimals), name(l.asset)])} />
                  <Stat label="Health factor" lines={hfA === null ? [] : [[fmt(hfA, 7).slice(0, -3), ""]]} />
                </div>
                <p className="muted num" style={{ fontSize: 13, margin: "12px 0 0" }}>
                  As of ledger {snap.a.ledger}. Pool B now: {snap.b.lines.length === 0 ? "no position" :
                    snap.b.lines.map((l) => `${l.debt > 0n ? `debt ${fmt(l.debt, l.decimals)} ` : ""}${l.collateral > 0n ? `collateral ${fmt(l.collateral, l.decimals)} ` : ""}${name(l.asset)}`).join(", ")}.
                </p>
                {typeof quote === "string" && <div className="alert alert-warn">Nothing to migrate: {quote}.</div>}
              </>
            )}
          </section>

          {/* Compare destinations */}
          <section className="card">
            <div className="card-head">
              <h2>Compare destination pools</h2>
              <button className="btn btn-ghost btn-sm" onClick={runCompare} disabled={!q || comparing || running}>{comparing ? "Comparing…" : cmp ? "Compare again" : "Find pools"}</button>
            </div>
            {cmpErr && <div className="alert alert-bad">{cmpErr}</div>}
            {!cmp ? <div className="empty">Discovers Blend pools that list your pair and ranks them by net yearly savings after the migration cost.</div> : (
              <>
                <p className="muted num" style={{ fontSize: 13, margin: "0 0 10px" }}>{cmp.found} pools found. You pay {pctText(cmp.sourceApy)} borrow APY on Pool A now.</p>
                <table className="ba num cmp">
                  <thead><tr><th></th><th>Pool</th><th>Borrow APY after</th><th>Collateral APY</th><th>Savings / yr</th><th>Cost</th><th>Break-even</th></tr></thead>
                  <tbody>
                    {cmp.list.map((c, i) => {
                      const ok = c.blockReasons.length === 0 && !!c.router;
                      return (
                        <tr key={c.rates.pool} className={ok ? "" : "off"} title={c.blockReasons.join(" · ")}>
                          <td><input type="radio" name="dest" disabled={!ok || running} checked={dest.pool === c.rates.pool}
                            onChange={() => { setDest({ pool: c.rates.pool, router: c.router! }); setRoute(null); setAuth(null); setConsent(false); }} /></td>
                          <td>{poolLabel(c.rates.pool)}{ok && i === 0 && <span className="best">Best</span>}{!ok && <div className="why">{pretty(c.blockReasons[0])}</div>}</td>
                          <td>{c.rates.hasPair ? pctText(c.borrowApyAfter) : "–"}</td>
                          <td>{c.rates.hasPair ? pctText(c.rates.collSupplyApy) : "–"}</td>
                          <td>${fmt(c.savingsPerYear, 7).slice(0, -5)}</td>
                          <td>${fmt(c.cost, 7).slice(0, -5)}</td>
                          <td>{c.breakEvenDays === null ? "never" : `${c.breakEvenDays} days`}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p className="muted" style={{ fontSize: 12, margin: "10px 0 0" }}>Savings = your debt × (borrow APY now − APY on the destination after your debt moves) + collateral × APY difference, valued at Reflector prices. Cost = network fee. Only pools with a SWITCH router for this pair can be selected.</p>
              </>
            )}
          </section>

          {/* 2. Route check */}
          <section className="card">
            <div className="card-head">
              <h2><span className={`step ${q ? "" : "off"}`}>2</span>Route check: Pool A → Pool B</h2>
              <button className="btn btn-primary btn-sm" onClick={runChecks} disabled={!intent || checking || running}>
                {checking ? "Checking…" : route ? "Check again" : "Run checks"}
              </button>
            </div>
            {q && (
              <div className="guards">
                <label>Min health factor on B after
                  <input className="num" value={minHfText} onChange={(e) => { setMinHfText(e.target.value); resetRoute(); }} />
                </label>
                <label>Max debt on B ({name(q.debtAsset)}), empty = R
                  <input className="num" value={maxDebtText} placeholder={fmt(q.repay + 10n, q.debtDecimals)} onChange={(e) => { setMaxDebtText(e.target.value); resetRoute(); }} />
                </label>
              </div>
            )}
            {guardErr && <div className="alert alert-bad">{guardErr}</div>}
            {!route && !checkErr && <div className="empty">Checks the destination pool before you sign: oracle prices, liquidity and your resulting health.</div>}
            {checkErr && <div className="alert alert-bad">{checkErr}</div>}
            {route && q && (
              <>
                <ul className="checks num">
                  {route.oracle.map((o) => (
                    <Check key={o.asset} ok={o.ageSec !== null && o.ageSec <= 1800n && o.price > 0n}
                      label={`${name(o.asset)} price on Pool B oracle`} value={o.ageSec === null ? "missing" : `${fmt(o.price, 7)} · ${o.ageSec}s old`} />
                  ))}
                  <Check ok={route.available >= q.repay && route.utilAfter <= route.maxUtil} label="Pool B liquidity"
                    value={`${fmt(route.available, q.debtDecimals)} ${name(q.debtAsset)} free · util after ${pct(route.utilAfter)} (max ${pct(route.maxUtil)})`} />
                  <Check ok={intent !== null && route.hf >= intent.min_hf && route.hf > 1_0000100n} label="Your health factor on Pool B after" value={`${fmt(route.hf, 7).slice(0, -3)} (your min ${minHfText})`} />
                </ul>
                {route.blockReasons.length > 0 && (
                  <div className="alert alert-bad"><b>Blocked.</b> {pretty(route.blockReasons.join(" · "))}</div>
                )}
              </>
            )}
          </section>

          {/* 3. Review */}
          <section className="card">
            <div className="card-head"><h2><span className={`step ${ready ? "" : "off"}`}>3</span>Review and consent</h2></div>
            {!ready || !q || !intent ? <div className="empty">Run the route check first. Review appears when every check passes.</div> : (
              <>
                <dl className="kv num">
                  <dt>From</dt><dd>Pool A <span className="mono">{POOL_A}</span></dd>
                  <dt>To</dt><dd>Pool B <span className="mono">{POOL_B}</span></dd>
                  <dt>Debt token</dt><dd>{name(q.debtAsset)} <span className="mono">{q.debtAsset}</span></dd>
                  <dt>Collateral token</dt><dd>{name(q.collAsset)} <span className="mono">{q.collAsset}</span></dd>
                  <dt>Repay on A (R)</dt><dd>{fmt(q.repay, q.debtDecimals)} {name(q.debtAsset)} <span className="muted">(debt + 0.1% buffer, extra is refunded to you)</span></dd>
                  <dt>Withdraw from A (W)</dt><dd>{fmt(q.withdraw, q.collDecimals)} {name(q.collAsset)}</dd>
                  <dt>Deposit to B (S)</dt><dd>{fmt(q.deposit, q.collDecimals)} {name(q.collAsset)}</dd>
                  <dt>New debt on B</dt><dd>{fmt(q.repay, q.debtDecimals)} {name(q.debtAsset)} at most</dd>
                  <dt>Min health factor</dt><dd>{fmt(intent.min_hf, 7).slice(0, -3)} on Pool B after, enforced by the contract</dd>
                  <dt>Max debt on B</dt><dd>{fmt(intent.max_dest_debt, q.debtDecimals)} {name(q.debtAsset)}, enforced by the contract</dd>
                  <dt>Expiry</dt><dd>Contract rejects it after ledger {intent.expiry_ledger}. Collateral approval is exactly S and is used up in the same transaction.</dd>
                </dl>
                <p className="muted" style={{ fontSize: 13, margin: "16px 0 6px" }}>Your signature covers exactly these calls (from simulation):</p>
                <pre className="tree">{auth!.map(labelAuth).join("\n")}</pre>
                <label className="consent">
                  <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                  <span>I understand SWITCH is unaudited Testnet software, and I authorize this exact migration from Pool A to Pool B.</span>
                </label>
              </>
            )}
          </section>
        </div>

        <aside className="stack">
          {policy && (
            <section className="card">
              <div className="card-head"><h2>Rescue policy</h2>
                <span className={`badge ${evalP?.triggered ? "" : "ok"}`}>{evalP?.triggered ? "Triggered" : "Watching"}</span></div>
              <div className="guards one">
                <label>Act when HF on Pool A is below<input className="num" value={policyText.triggerHf} onChange={(e) => setPolicyText({ ...policyText, triggerHf: e.target.value })} /></label>
                <label>Require HF on destination of at least<input className="num" value={policyText.minHfAfter} onChange={(e) => setPolicyText({ ...policyText, minHfAfter: e.target.value })} /></label>
                <label>Max borrow APY (%)<input className="num" value={policyText.maxApy} onChange={(e) => setPolicyText({ ...policyText, maxApy: e.target.value })} /></label>
              </div>
              <label className="consent" style={{ margin: "10px 0" }}><input type="checkbox" checked={policy.onRadarAlert} onChange={(e) => savePolicyForm({ onRadarAlert: e.target.checked })} /><span>Also act on PoolGuard alerts for Pool A</span></label>
              {cmp && (
                <div className="allowed">
                  <div className="muted" style={{ fontSize: 12 }}>Allowed destinations (none ticked = any with a router)</div>
                  {cmp.list.filter((c) => c.router).map((c) => (
                    <label key={c.rates.pool} className="consent" style={{ margin: "4px 0" }}>
                      <input type="checkbox" checked={policy.allowedPools.includes(c.rates.pool)}
                        onChange={(e) => savePolicyForm({ allowedPools: e.target.checked ? [...policy.allowedPools, c.rates.pool] : policy.allowedPools.filter((x) => x !== c.rates.pool) })} />
                      <span>{poolLabel(c.rates.pool)}</span>
                    </label>
                  ))}
                </div>
              )}
              <button className="btn btn-ghost btn-sm" onClick={() => savePolicyForm()}>Save policy</button>
              {evalP?.triggered && (
                <div className="alert alert-warn">
                  <b>Policy triggered:</b> {evalP.reasons.join(" · ")}.{" "}
                  {!cmp ? <button className="btn btn-ghost btn-sm" onClick={runCompare} disabled={!q || comparing}>Find a destination</button>
                    : evalP.pick ? <button className="btn btn-primary btn-sm" onClick={prepareRescue}>Prepare rescue to {poolLabel(evalP.pick.rates.pool)}</button>
                    : <span>No destination meets your policy{evalP.rejected[0] ? ` (${poolLabel(evalP.rejected[0].pool)}: ${pretty(evalP.rejected[0].why)})` : ""}.</span>}
                </div>
              )}
              {policyMsg && <p className="muted" style={{ fontSize: 12, margin: "8px 0 0" }}>{policyMsg}</p>}
              <p className="muted" style={{ fontSize: 12, margin: "8px 0 0" }}>The policy only suggests and pre-fills. Nothing moves until you review and sign.</p>
            </section>
          )}
          <section className="card">
            <div className="card-head"><h2>PoolGuard radar</h2><span className="muted num" style={{ fontSize: 12 }}>{radar ? `updated ${new Date(radar.at * 1000).toLocaleTimeString()}` : "scanning…"}</span></div>
            {radar && ([["Pool A (yours)", radar.a], ["Pool B (destination)", radar.b]] as [string, Signal[]][]).map(([label, sig]) => (
              <div key={label} className="radar">
                <div className="radar-head"><span className={`dot ${worst(sig) === "ok" ? "ok" : "bad"} ${worst(sig)}`} />{label}<b>{worst(sig) === "ok" ? "All clear" : worst(sig) === "warn" ? "Watch" : "Risk"}</b></div>
                {sig.map((x, i) => <div key={i} className={`radar-sig ${x.level}`}>{x.label}: {x.detail}</div>)}
              </div>
            ))}
            <p className="muted" style={{ fontSize: 12, margin: "10px 0 0" }}>Checks oracle age, price vs the independent oracle, utilization spikes and your health factor every 30s while open.</p>
          </section>
          {/* 4. Execute */}
          <section className="card">
            <div className="card-head"><h2><span className={`step ${ready && consent ? "" : "off"}`}>4</span>Execute</h2></div>
            <label className="consent" style={{ margin: "0 0 12px" }}>
              <input type="checkbox" checked={sponsorOn && !!sponsor?.available} disabled={!sponsor?.available || running} onChange={(e) => setSponsorOn(e.target.checked)} />
              <span><b>Sponsor Gas (Testnet Relayer)</b>{" "}
                {sponsor?.available ? <>· the network fee is paid by {short(sponsor.sponsor!)} (cap {fmt(BigInt(sponsor.maxFeeStroops!), 7).replace(/0+$/, "")} XLM). You still sign the migration.</>
                  : <>· not available on this server. You pay the fee.</>}</span>
            </label>
            <button className="btn btn-accent" style={{ width: "100%" }} onClick={() => execute()} disabled={!ready || !consent || running}>
              {running ? "Migrating…" : sponsorOn && sponsor?.available ? "Migrate with Freighter (fee-sponsored)" : "Migrate with Freighter"}
            </button>
            {sponsorErr && (
              <div className="alert alert-warn">Sponsorship failed: {sponsorErr}. Nothing was sent.{" "}
                <button className="btn btn-ghost btn-sm" onClick={() => { setSponsorOn(false); execute(false); }} disabled={!ready || !consent || running}>Pay the fee myself instead</button>
              </div>
            )}
            {status && (
              <ul className="status" style={{ marginTop: 18 }}>
                {STEPS.map((s) => {
                  const failed = FAILED.includes(status);
                  const idx = STEPS.indexOf(s);
                  const at = failed ? STEPS.indexOf(failAt ?? "confirmed") : STEPS.indexOf(status);
                  const failedHere = failed && idx === at;
                  const cls = failedHere ? "fail" : idx < at || status === "confirmed" ? "done" : idx === at ? "now" : "";
                  return <li key={s} className={cls}><span className="s" />{failedHere ? LABEL[status] : LABEL[s]}</li>;
                })}
              </ul>
            )}
            {runErr && <div className="alert alert-bad">{runErr}</div>}
          </section>

          {/* 5. Receipt */}
          <section className="card">
            <div className="card-head"><h2><span className={`step ${receipt ? "" : "off"}`}>5</span>Receipt</h2></div>
            {!receipt ? <div className="empty">Appears after the transaction lands.</div> : (
              <>
                <div className={`alert ${receipt.r.status === "confirmed" ? "alert-ok" : "alert-bad"}`} style={{ marginTop: 0 }}>
                  {RESULT[receipt.r.status]}{receipt.r.ledger ? ` · ledger ${receipt.r.ledger}` : ""}
                </div>
                <p className="mono" style={{ margin: "12px 0 4px" }}>{receipt.r.hash}</p>
                {receipt.r.fee && (
                  <p style={{ margin: "6px 0", fontSize: 13 }}>
                    {receipt.r.fee.sponsored && <span className="badge ok" style={{ marginRight: 6 }}>Fee-Sponsored</span>}
                    Fee payer <span className="mono">{short(receipt.r.fee.payer)}</span>{receipt.r.fee.payer === address ? " (you)" : ""} · charged {fmt(receipt.r.fee.charged, 7)} XLM
                  </p>
                )}
                <a href={receipt.r.explorer} target="_blank" rel="noreferrer">View on Stellar Expert ↗</a>
                {receipt.r.status !== "rejected" && receipt.r.status !== "expired" && (
                  <table className="ba num" style={{ marginTop: 14 }}>
                    <thead><tr><th></th><th>Before</th><th>After</th></tr></thead>
                    <tbody>
                      <BA label="Pool A debt" before={receipt.before?.a} after={receipt.after?.a} kind="debt" />
                      <BA label="Pool A collateral" before={receipt.before?.a} after={receipt.after?.a} kind="collateral" />
                      <BA label="Pool B debt" before={receipt.before?.b} after={receipt.after?.b} kind="debt" />
                      <BA label="Pool B collateral" before={receipt.before?.b} after={receipt.after?.b} kind="collateral" />
                    </tbody>
                  </table>
                )}
                {receipt.after === null && (
                  <div className="alert alert-warn">Could not read positions after the transaction.{" "}
                    <button className="btn btn-ghost btn-sm" onClick={async () => { const a = await load(address); if (a) setReceipt({ ...receipt, after: a }); }}>Retry</button>
                  </div>
                )}
              </>
            )}
          </section>
          {/* History */}
          <section className="card">
            <div className="card-head"><h2>Migration history</h2>
              <button className="btn btn-ghost btn-sm" onClick={() => address && loadHistory(address)}>Refresh</button></div>
            {histErr && <div className="alert alert-warn">Could not read on-chain history: {histErr}</div>}
            {hist === null ? <div className="empty">{histErr ? "Nothing is listed until it can be confirmed on chain." : "Loading…"}</div>
              : hist.length === 0 ? <div className="empty">No migrations for this wallet yet.</div> : (
              <ul className="hist">
                {hist.map((h) => (
                  <li key={h.hash}>
                    <div><b>{new Date(h.at).toLocaleString()}</b> <span className="muted">· ledger {h.ledger} · confirmed on chain</span></div>
                    <div className="num">Repaid {fmt(h.repay, 7)} {name(deploy.assets.USDC)} · moved {fmt(h.deposit, 7)} {name(deploy.assets.XLM)}
                      {h.destHf !== null && <> · HF after {fmt(h.destHf, 7).slice(0, -5)}</>}</div>
                    <a href={`https://stellar.expert/explorer/testnet/tx/${h.hash}`} target="_blank" rel="noreferrer" className="mono">{h.hash.slice(0, 10)}…{h.hash.slice(-6)} ↗</a>
                  </li>
                ))}
              </ul>
            )}
            {histUnverified.length > 0 && (
              <div className="alert alert-warn">{histUnverified.length} transaction{histUnverified.length > 1 ? "s" : ""} sent from this browser could not be confirmed by the RPC (older than its window, or not a migration). Check on Explorer:{" "}
                {histUnverified.map((h) => <a key={h} className="mono" href={`https://stellar.expert/explorer/testnet/tx/${h}`} target="_blank" rel="noreferrer">{h.slice(0, 8)}… </a>)}
              </div>
            )}
            <p className="muted" style={{ fontSize: 12, margin: "8px 0 0" }}>Only migrations confirmed on chain: SWITCH router events, and transactions sent from here that the RPC reports as successful. The RPC keeps about 7 days.</p>
          </section>
          <p className="muted" style={{ fontSize: 12, margin: 0 }}>Network: Stellar Testnet · RPC {NET.rpcUrl.replace("https://", "")}</p>
        </aside>
      </main>
    </>
  );
}

class SponsorError extends Error {}

const pct = (v: bigint) => `${fmt(v * 100n, 7).slice(0, -5)}%`;

function Stat({ label, lines }: { label: string; lines: [string, string][] }) {
  return (
    <div className="stat">
      <div className="l">{label}</div>
      {lines.length === 0 ? <div className="v">–</div> : lines.map(([v, u], i) => (
        <div className="v num" key={i}>{v} <span className="u">{u}</span></div>
      ))}
    </div>
  );
}

function Check({ ok, label, value }: { ok: boolean; label: string; value: string }) {
  return <li><span><span className={`dot ${ok ? "ok" : "bad"}`} />{label}</span><b>{value}</b></li>;
}

function sum(p: Position, kind: "debt" | "collateral") {
  const ls = p.lines.filter((l) => l[kind] > 0n);
  return ls.length === 0 ? "0" : ls.map((l) => `${fmt(l[kind], l.decimals)} ${name(l.asset)}`).join(", ");
}

function BA({ label, before, after, kind }: { label: string; before?: Position; after?: Position; kind: "debt" | "collateral" }) {
  return <tr><td>{label}</td><td>{before ? sum(before, kind) : "not recorded"}</td><td>{after ? sum(after, kind) : "unavailable"}</td></tr>;
}
