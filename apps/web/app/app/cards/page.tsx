"use client";
import { relayer, vaultDeployer } from "../../../lib/passkey";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import deploy from "../../../../cli/testnet.json";
import { DEFAULT_STRESS, hasUsdcTrustline, repayEffect, USDC_CLASSIC } from "../../../../../sdk/credit";
import {
  DELEGATE_ERRORS, LINE_DEFAULT_LEDGERS, deployVaultOp, findVaultsFor, lineEvents, vaultAddressFor, vaultExists, vaultIsPinned, depositCall, effectiveLimit, grantCall, lineStatus, lineStress, parsePayLink, payLinkQuery, quoteDelegatedSpend,
  quoteVaultRepay, readLine, readVaultState, remainingLimit, repayCall, revokeCall, spendCall, spendInput, vaultCapacity, withdrawCall,
  type Call, type LineEvent, type VaultLine, type VaultState,
} from "../../../../../sdk/delegate";
import { fmt, parseUnits } from "../../../../../sdk/positions";
import { loadActivity, poolLabel, useApp, type ActivityItem } from "../../../lib/app-context";
import { short, walletName } from "../../../lib/wallet";
import { getList, putSaved } from "../../../lib/saved";
import { CreditCard } from "../../../lib/CreditCard";
import { Icon } from "../../../lib/icons";
import { AmountField, Details, HfBadge, PageHead, Pills, Row, Skel, Stat, Stepper, TxPanel, amt, hfText, useTx } from "../../../lib/ui";

const LIVE = deploy.delegate.vaults.B; // the deployed Pool B2 sponsor vault, so anyone can inspect live Testnet state
const LEDGERS_PER_DAY = 17_280;
const trim = (v: bigint) => fmt(v, 7).replace(/0+$/, "").replace(/\.$/, "");
const validAddr = (a: string) => StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a);
const tracked = (me: string, vault: string) => getList(me, `lines:${vault}`, `switch:lines:${vault}`);
const track = async (me: string, vault: string, d: string) => {
  const next = [d, ...(await tracked(me, vault)).filter((x) => x !== d)].slice(0, 20);
  await putSaved(me, `lines:${vault}`, JSON.stringify(next));
  return next;
};

function TextField({ label, value, onChange, placeholder, mono, disabled }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; mono?: boolean; disabled?: boolean }) {
  return (
    <label className="field">
      <span className="field-l">{label}</span>
      <span className="field-in"><input className={mono ? "font-mono !text-[14px]" : ""} placeholder={placeholder} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} /></span>
    </label>
  );
}

const STATUS_TEXT = { none: "No line", revoked: "Cancelled", expired: "Expired", active: "Active" } as const;

export default function Cards() {
  const { address, balances, load } = useApp();
  const [picked, setVaultId] = useState<string | null>(null); // a vault chosen by hand or by a pay link
  const [mine, setMine] = useState("");
  useEffect(() => {
    if (!address) return;
    let live = true;
    vaultDeployer(address).then((d) => live && setMine(vaultAddressFor(address, d))).catch((e) => live && setErr((e as Error).message));
    return () => { live = false; };
  }, [address]);
  const [mineState, setMineState] = useState<"checking" | "none" | "ready">("checking");
  const vaultId = picked ?? (mineState === "ready" ? mine : mineState === "none" ? LIVE.vault : "");
  const [vaultInput, setVaultInput] = useState("");
  const [vs, setVs] = useState<VaultState | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [view, setView] = useState<"sponsor" | "delegate" | null>(null);
  const [link, setLink] = useState<{ to?: string; amount?: string; label?: string }>({});
  const [viewAs, setViewAs] = useState<string | null>(null); // read-only look at another delegate's card
  const [tick, setTick] = useState(0);

  // A pay link prefills the delegate checkout (and can point at another vault); it never sends anything.
  useEffect(() => {
    const p = parsePayLink(window.location.search);
    const issuer = new URLSearchParams(window.location.search).get("issuer");
    if (p.vault) { setVaultId(p.vault); setView("delegate"); }
    else if (issuer && StrKey.isValidEd25519PublicKey(issuer)) { setVaultId(vaultAddressFor(issuer)); setView("delegate"); }
    if (p.to || p.amount || p.label) { setLink({ to: p.to, amount: p.amount, label: p.label }); setView("delegate"); }
  }, []);

  // Credit lines other people issued to this wallet, found from on-chain events: no manual linking needed.
  const [found, setFound] = useState<string[] | null>(null);
  useEffect(() => {
    if (!address) return;
    let live = true;
    findVaultsFor(address, deploy.delegate.wasmHash).then((v) => live && setFound(v.filter((x) => x !== mine))).catch(() => live && setFound([]));
    return () => { live = false; };
  }, [address, mine, tick]);

  // Every wallet gets its own vault; its address is fixed, so we only need to check whether it was deployed yet.
  useEffect(() => {
    if (!mine) return;
    let live = true;
    setMineState("checking");
    vaultExists(mine).then((ok) => live && setMineState(ok ? "ready" : "none"));
    return () => { live = false; };
  }, [mine]);

  // Changing vault clears the screen; refreshing after a transaction keeps what is shown so no step or message is lost.
  useEffect(() => { setVs(null); setErr(null); }, [vaultId]);
  useEffect(() => {
    if (!vaultId) return;
    let live = true;
    readVaultState(vaultId).then((s) => live && setVs(s)).catch((e) => live && setErr((e as Error).message.includes("MissingValue") ? "This vault does not exist yet. Check the wallet or vault address, or ask the issuer to create their vault first." : `Could not read this vault: ${(e as Error).message.split("\n")[0]}`));
    return () => { live = false; };
  }, [vaultId, tick]);

  const refresh = useCallback(async () => { setTick((t) => t + 1); await load(); }, [load]);
  const isSponsor = !!vs && vs.config.sponsor === address;
  const noVault = mineState === "none";
  const [tab, setTab] = useState<number | null>(null);
  const shown = tab ?? (view === "delegate" ? 1 : 0);
  const me = viewAs ?? address;
  // Issuing always happens in your own vault; spending happens in the vault of whoever gave you the line. Remember each side's vault.
  const [spendVault, setSpendVault] = useState<string | null>(null);
  const switchTab = (i: number) => {
    if (i === 0 && shown === 1) { setSpendVault(picked); setViewAs(null); setVaultId(null); }
    if (i === 1 && shown === 0) { const target = spendVault ?? found?.[0] ?? null; if (target) setVaultId(target); }
    setTab(i);
  };
  useEffect(() => { if (view === "delegate") setTab(1); }, [view]);
  useEffect(() => { if (vs && tab === null && found !== null) { const spend = view === "delegate" || (mineState === "none" && found.length > 0); setTab(spend ? 1 : 0); if (spend && !picked && found[0]) setVaultId(found[0]); } }, [vs, tab, view, found, mineState, picked]);

  return (
    <>
      <PageHead title="Credit lines" sub="Share your borrowing power with a wallet you trust. They can spend up to a limit you set, and you stay in control." right={<span className="chips"><Link href="/app/private" className="btn btn-ghost btn-sm">Private cards (V4)</Link><Link href="/app/business" className="btn btn-ghost btn-sm">Business treasury</Link></span>} />
      <Pills tabs={["Issue credit", "My credit line"]} tab={shown} onTab={switchTab} />
      {err && <div className="alert alert-bad evac"><span>{err}</span>{picked && <button className="btn btn-sm" onClick={() => { setViewAs(null); setVaultId(null); }}>Back to my vault</button>}</div>}
      {(!vs || mineState === "checking") && !err && (
        <section className="card"><div className="skel-box"><Skel h={18} w="35%" /><div className="stats"><Skel h={74} r={20} /><Skel h={74} r={20} /><Skel h={74} r={20} /></div><Skel h={14} w="70%" /></div></section>
      )}
      {vs && mineState !== "checking" && shown === 0 && (
        <>
          {noVault ? <MyVault state={mineState} mine={mine} viewing={vaultId} vs={vs} address={address} onPick={(v) => setVaultId(v)} onCreated={() => { setVaultId(null); setMineState("ready"); setTick((x) => x + 1); }} big /> : <>
          <MyVault state={mineState} mine={mine} viewing={vaultId} vs={vs} address={address} onPick={(v) => { setViewAs(null); setVaultId(v); }} onCreated={() => {}} />
          <Sponsor vs={vs} isSponsor={isSponsor} address={address} refresh={refresh} balances={balances} />
          </>}
        </>
      )}
      {vs && mineState !== "checking" && shown === 1 && (
        <>
          <p className="role-note">Spend from the limit you were given. You do not need any collateral of your own.</p>
          <Delegate found={found} vs={vs} address={address} me={me} setViewAs={setViewAs} onVault={(v) => { setViewAs(null); setVaultId(v); }} refresh={refresh} link={link} />
        </>
      )}
    </>
  );
}

/** Every wallet owns one vault. This card shows it, lets you switch to the demo vault, or creates it. */
function MyVault({ state, mine, viewing, vs, address, onPick, onCreated, big }: { state: "checking" | "none" | "ready"; mine: string; viewing: string; vs: VaultState; address: string; onPick: (v: string | null) => void; onCreated: () => void; big?: boolean }) {
  const tx = useTx(address, async () => { onCreated(); });
  if (state === "ready") {
    const onMine = viewing === mine;
    return (
      <div className="vault-strip">
        <span className={`badge ${onMine ? "ok" : ""}`}>{onMine ? "Your vault" : "Demo vault, view only"}</span>
        <span className="mono" title={viewing}>{viewing.slice(0, 8)}…{viewing.slice(-6)}</span>
        <button className="btn btn-ghost btn-sm" onClick={() => onPick(onMine ? LIVE.vault : null)}>{onMine ? "Look at the demo vault" : "Back to my vault"}</button>
      </div>
    );
  }
  return (
    <section className={big ? "gate" : "card"} style={big ? { gap: 14 } : undefined}>
      {big && <span className="lock-ico"><Icon name="credit" /></span>}
      {big ? <h2>Create your own vault first</h2> : <div className="card-head"><h2>Create your vault</h2><span className="badge">Not created</span></div>}
      <p className="muted" style={{ margin: 0, maxWidth: 560 }}>A vault is your own safe place on Testnet where your collateral sits and your credit lines live. {address.startsWith("C") ? "Creating it is free for you" : "You sign once to create it, it costs a small network fee"}, and only your wallet can control it. Then you add collateral and issue lines.</p>
      <div className="actions" style={{ marginTop: 4 }}>
        <button className="btn btn-primary" disabled={tx.running || state === "checking"} onClick={async () => tx.runOp(deployVaultOp(address, deploy.delegate.wasmHash, vs.config, await vaultDeployer(address)), "open", "Created my credit vault")}>{tx.running ? "Working…" : "Create my vault"}</button>
      </div>
      <TxPanel tx={tx} done="Vault created" />
      <Details title="Technical details">
        <p className="mono">Your vault will be {mine}</p>
        <p className="muted" style={{ fontSize: 13 }}>It is a new instance of the same (unaudited, Testnet only) vault contract the demo uses, with you as the only owner. The demo vault is untouched.</p>
      </Details>
    </section>
  );
}

/** Vault hero: the sponsor's real Blend position and what the vault could still lend. Anyone can read it. */
function Hero({ vs, isSponsor }: { vs: VaultState; isSponsor: boolean }) {
  const coll = vs.risk.lines.find((l) => l.asset === vs.config.coll_asset)?.collateral ?? 0n;
  const debt = vs.risk.lines.find((l) => l.asset === vs.config.debt_asset)?.debt ?? 0n;
  const cap = vaultCapacity(vs, DEFAULT_STRESS);
  return (
    <section className="card" style={{ marginBottom: 16 }}>
      <div className="card-head"><h2>Shared vault · {poolLabel(vs.config.pool)}</h2><span className="badge ok">{isSponsor ? "You are the owner" : `Owner ${short(vs.config.sponsor)}`}</span></div>
      <div className="stats">
        <Stat label="Collateral in vault" value={amt(coll, 7)} unit="XLM" />
        <Stat label="Vault debt" value={amt(debt, 7, 4)} unit="USDC" sub={`Idle USDC in vault ${amt(vs.vaultUsdc, 7, 4)}`} />
        <Stat label="Safe to lend now" value={amt(cap, 7, 2)} unit="USDC" sub={`${Number(DEFAULT_STRESS.shockBps) / 100}% price drop, floor ${hfText(DEFAULT_STRESS.minHf)}`} />
      </div>
      <HfBadge hf={vs.risk.health.hf} />
      <Details title="Advanced details">
        <p className="mono">Vault {vs.vault}</p>
        <p className="mono">Sponsor {vs.config.sponsor}</p>
        <p className="mono">Pool {vs.config.pool}</p>
        <p className="mono">Debt token {vs.config.debt_asset}</p>
        <p className="mono">Collateral token {vs.config.coll_asset}</p>
        <p className="muted" style={{ fontSize: 13 }}>Pinned at deploy: max oracle age {String(vs.config.max_oracle_age)}s, max oracle deviation {Number(vs.config.max_deviation_bps) / 100}%, vault stress floor {hfText(vs.config.vault_min_stress_hf)}. No admin, no upgrade. Latest ledger {vs.ledger}.</p>
      </Details>
    </section>
  );
}

function Sponsor({ vs, isSponsor, address, refresh, balances }: { vs: VaultState; isSponsor: boolean; address: string; refresh: () => Promise<void>; balances: { xlm: bigint; usdc: bigint } | null }) {
  const [xlmText, setXlmText] = useState("");
  const [dText, setDText] = useState(""), [limText, setLimText] = useState("50"), [daysText, setDaysText] = useState("20"), [shockText, setShockText] = useState("20"), [floorText, setFloorText] = useState("1.30"), [reset, setReset] = useState(false);
  const [trackText, setTrackText] = useState("");
  const [list, setList] = useState<string[]>([]);
  const vaultColl = vs.risk.lines.find((l) => l.asset === vs.config.coll_asset)?.collateral ?? 0n;
  const hasColl = vaultColl > 0n;
  const [panel, setPanel] = useState<"collateral" | "new" | null>(hasColl ? null : "collateral");
  const activity = useActivity(address, vs.ledger);
  const tx = useTx(address, async () => { await refresh(); });
  useEffect(() => { tx.reset(); }, [panel]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let live = true;
    tracked(address, vs.vault).then((t) => live && setList([...new Set([...t, ...(vs.vault === LIVE.vault ? [LIVE.demoDelegate] : [])])]));
    return () => { live = false; };
  }, [address, vs.vault, vs.ledger]);

  const run = (c: Call, kind: "open" | "repay", note: string) => tx.run(c.contract, c.fn, c.args, kind, note, DELEGATE_ERRORS);
  const xlm = xlmText.trim() === "" ? 0n : parseUnits(xlmText, 7);
  const lim = parseUnits(limText, 7), days = Number(daysText), shock = Number(shockText), floor = parseUnits(floorText, 7);
  const problems: string[] = [];
  if (!validAddr(dText.trim()) && dText.trim() !== "") problems.push("Spender must be a Stellar address (G… or C…)");
  if (dText.trim() === address) problems.push("The spender must be a different wallet from yours. You cannot give a credit line to yourself.");
  if (lim === null || lim <= 0n) problems.push("Limit must be a USDC amount like 50");
  if (!Number.isInteger(days) || days < 1 || days > 90) problems.push("Valid for must be 1 to 90 days");
  if (!Number.isInteger(shock) || shock < 1 || shock > 90) problems.push("Price drop limit must be 1 to 90 percent");
  if (floor === null || floor < 1_1000000n) problems.push("Minimum health factor must be a number of at least 1.10");
  const canIssue = isSponsor && dText.trim() !== "" && problems.length === 0 && !tx.running;

  return (
    <div className="stack">
      <div className="lines-head">
        <div><h2>Your credit lines</h2><p className="muted" style={{ margin: "4px 0 0", fontSize: 14 }}>Collateral in your vault: <b className="num">{amt(vaultColl, 7)} XLM</b></p></div>
        <div className="actions" style={{ margin: 0 }}>
          <button className="btn btn-primary" disabled={!isSponsor || !hasColl} onClick={() => setPanel(panel === "new" ? null : "new")}>+ New credit line</button>
          <button className="btn btn-ghost" disabled={!isSponsor} onClick={() => setPanel(panel === "collateral" ? null : "collateral")}>Add or withdraw collateral</button>
        </div>
      </div>
      {!isSponsor && <div className="alert alert-warn" style={{ marginTop: 0 }}>This vault belongs to {short(vs.config.sponsor)}. You can look, but only its owner can change it.</div>}
      {panel === "collateral" && (
        <section className="card">
      <div className="card-head"><h2>Collateral</h2><span className="badge ok">{amt(vaultColl, 7)} XLM in vault</span></div>
      <p className="muted" style={{ fontSize: 13.5, marginTop: 0 }}>Collateral is the XLM that backs every credit line. Nobody can be given credit until some is added.</p>
      {!isSponsor && <div className="alert alert-warn">Only the owner wallet ({short(vs.config.sponsor)}) can add or withdraw collateral and manage lines. You can still read everything here.</div>}
      <AmountField label="XLM amount" unit="XLM" value={xlmText} onChange={(v) => { setXlmText(v); tx.reset(); }} max={balances ? `${amt(balances.xlm, 7)} XLM in wallet` : undefined} disabled={tx.running || !isSponsor} />
      <div className="row" style={{ gap: 8 }}>
        <button className="btn btn-accent" disabled={!isSponsor || !xlm || xlm <= 0n || tx.running} onClick={() => xlm && run(depositCall(vs.vault, xlm), "open", `Added ${amt(xlm, 7, 2)} XLM collateral to the shared vault`)}>Add XLM</button>
        <button className="btn" disabled={!isSponsor || !xlm || xlm <= 0n || tx.running} onClick={() => xlm && run(withdrawCall(vs.vault, xlm), "open", `Withdrew ${amt(xlm, 7, 2)} XLM collateral from the shared vault`)}>Withdraw XLM</button>
      </div>
    <div className="actions"><button className="btn btn-ghost btn-sm" onClick={() => setPanel(null)}>Close</button></div>
          <TxPanel tx={tx} done="Confirmed" />
        </section>
      )}
      {panel === "new" && (
        <div className="app-grid">
          <section className="card">
          <div className="card-head"><h2>New credit line</h2></div>
          <TextField label="Spender wallet" value={dText} onChange={(v) => { setDText(v); tx.reset(); }} placeholder="G… or C… address that will spend" mono disabled={tx.running || !isSponsor} />
          <div className="grid2s">
            <AmountField label="Spending limit" unit="USDC" value={limText} onChange={setLimText} disabled={tx.running || !isSponsor} hint="Total the spender can borrow through this line." />
            <AmountField label="Valid for" unit="days" value={daysText} onChange={setDaysText} disabled={tx.running || !isSponsor} />
            <AmountField label="Price drop to plan for" unit="%" value={shockText} onChange={setShockText} disabled={tx.running || !isSponsor} />
            <AmountField label="Lowest safe health factor" unit="HF" value={floorText} onChange={setFloorText} disabled={tx.running || !isSponsor} />
          </div>
          <label className="consent"><input type="checkbox" checked={reset} onChange={(e) => setReset(e.target.checked)} /><span>Start the used amount again from zero (for a spender who already has a line)</span></label>
          {problems.map((p) => <div key={p} className="alert alert-bad">{p}</div>)}
          <button className="btn btn-accent wide" disabled={!canIssue} onClick={async () => {
            if (!lim || floor === null) return;
            const d = dText.trim();
            const r = await run(grantCall(vs.vault, { delegate: d, limit: lim, expiryLedger: vs.ledger + days * LEDGERS_PER_DAY, shockBps: BigInt(shock * 100), minStressHf: floor, resetSpent: reset }), "open", `Issued a ${amt(lim, 7, 2)} USDC credit line to ${short(d)}`);
            if (r?.status === "confirmed") { setPanel(null); setList(await track(address, vs.vault, d)); }
          }}>{tx.running ? "Working…" : `Create line with ${walletName(address)}`}</button>
          <TxPanel tx={tx} done="Confirmed" />
          <button className="btn btn-ghost btn-sm" style={{ marginTop: 10 }} onClick={() => setPanel(null)}>Close</button>
        </section>
          <aside className="cards-col">
            <CreditCard holder={dText.trim() ? short(dText.trim()) : "SPENDER WALLET"} amount={lim !== null ? amt(lim, 7) : "0.00"} limit={lim !== null ? amt(lim, 7, 0) : "0"} usedPct={0} valid={`${Number.isInteger(days) ? days : 0} DAYS`} status="draft" />
            <p className="muted" style={{ fontSize: 13, textAlign: "center", margin: 0 }}>This is how the spender sees their line.</p>
          </aside>
        </div>
      )}
      {list.length === 0 ? (
        <div className="gate">
          <span className="lock-ico"><Icon name="credit" /></span>
          <h2>{hasColl ? "No credit lines yet" : "Add collateral to start"}</h2>
          <p>{hasColl ? "Create a line to give a wallet a spending limit. It shows up here as a card with how much is used and when it ends." : "A credit line needs collateral behind it. Add some XLM, then create your first line."}</p>
          <button className="btn btn-primary" disabled={!isSponsor} onClick={() => setPanel(hasColl ? "new" : "collateral")}>{hasColl ? "Create a credit line" : "Add collateral"}</button>
        </div>
      ) : list.map((d) => (
        <LineItem key={d + vs.ledger} vs={vs} delegate={d} address={address} balances={balances} refresh={refresh} history={activity.filter((a) => a.note.includes(short(d)))} canRevoke={isSponsor && !tx.running} onRevoke={() => run(revokeCall(vs.vault, d), "open", `Cancelled the credit line of ${short(d)}`)} />
      ))}
      {panel === null && <TxPanel tx={tx} done="Confirmed" />}
      <section className="card">
        <div className="card-head"><h2>Track another spender</h2></div>
        <p className="muted" style={{ fontSize: 13.5, marginTop: 0 }}>The vault cannot list its lines, so this page shows the lines saved for your wallet. Paste a spender wallet to see its line too.</p>
        <div className="row" style={{ gap: 8 }}>
          <input className="font-mono !text-[13px] track-in" placeholder="Spender wallet (G… or C…)" value={trackText} onChange={(e) => setTrackText(e.target.value)} />
          <button className="btn btn-sm" disabled={!validAddr(trackText.trim())} onClick={async () => { const d = trackText.trim(); setTrackText(""); setList(await track(address, vs.vault, d)); }}>Track</button>
        </div>
      </section>
      <Hero vs={vs} isSponsor={isSponsor} />
    </div>
  );
}

/** Repay the vault's debt (anyone can; the connected wallet signs). Lives inside a line card. */
function RepayPanel({ vs, address, balances, refresh }: { vs: VaultState; address: string; balances: { xlm: bigint; usdc: bigint } | null; refresh: () => Promise<void> }) {
  const [targetText, setTargetText] = useState("1.50"), [repayText, setRepayText] = useState("");
  const tx = useTx(address, async () => { setRepayText(""); await refresh(); });
  const target = parseUnits(targetText, 7);
  const spendable = balances?.usdc ?? 0n;
  const rq = target !== null && target > 1_0000100n ? quoteVaultRepay(vs, spendable, { targetHf: target }) : null;
  const debtLine = vs.risk.lines.find((l) => l.asset === vs.config.debt_asset);
  const repayAmt = repayText.trim() === "" ? 0n : parseUnits(repayText, 7);
  const fx = rq && repayAmt !== null && debtLine && target !== null ? repayEffect({ debt: debtLine.debt, decimals: debtLine.decimals, price: debtLine.price, lFactor: debtLine.lFactor, C: vs.risk.health.C, targetHf: target, spendable }, repayAmt) : null;
  const repayBad = repayAmt === null || (balances !== null && repayAmt > balances.usdc);

  const run = (c: Call, kind: "open" | "repay", note: string) => tx.run(c.contract, c.fn, c.args, kind, note, DELEGATE_ERRORS);
  return (
    <div className="inline-panel">

      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>Suggests how much of your wallet USDC to repay to reach a target health. Anyone can repay; you sign.</p>
      {!debtLine || debtLine.debt === 0n ? <div className="empty">The vault has no debt.</div> : (
        <>
          <AmountField label="Target health factor" unit="HF" value={targetText} onChange={(v) => { setTargetText(v); tx.reset(); }} />
          {rq && <div className={`suggest ${rq.reachesTarget ? "ok" : "warn"}`}>
            <div><b>Suggested: {amt(rq.repay, 7, 4)} USDC</b></div>
            <div className="muted" style={{ fontSize: 13 }}>{rq.needed === 0n ? "The vault already meets this target." : rq.reachesTarget ? `Brings health to ${hfText(rq.newHf)}.` : `Limited by your wallet. Reaches ${hfText(rq.newHf)}; ${amt(rq.gap, 7, 4)} USDC more would reach the target.`}</div>
            {rq.repay > 0n && <button type="button" className="chip" style={{ marginTop: 6 }} onClick={() => setRepayText(trim(rq.repay))}>Use suggestion</button>}
          </div>}
          <AmountField label="Amount to repay" unit="USDC" value={repayText} onChange={(v) => { setRepayText(v); tx.reset(); }} max={balances ? `${amt(balances.usdc, 7)} USDC in wallet` : undefined}
            onMax={() => balances && setRepayText(trim(balances.usdc < debtLine.debt ? balances.usdc : debtLine.debt))} disabled={tx.running} />
          {fx && <Row k="Health after" v={fx.cleared ? "No debt" : hfText(fx.newHf)} strong />}
          {repayBad && <div className="alert alert-bad">{repayAmt === null ? "Amount must be a number like 10" : `You only have ${amt(balances?.usdc ?? 0n, 7)} USDC in your wallet`}</div>}
          <button className="btn btn-accent wide" disabled={!repayAmt || repayAmt <= 0n || repayBad || tx.running} onClick={() => repayAmt && run(repayCall(vs.vault, address, repayAmt), "repay", `Repaid ${amt(repayAmt, 7, 4)} USDC of shared-vault debt`)}>Repay with {walletName(address)}</button>
          <p className="muted" style={{ fontSize: 12.5 }}>Blend refunds anything above what the vault owes straight to you.</p>
        </>
      )}
    
    </div>
  );
}

/** The activity saved for this wallet, newest first. */
function useActivity(address: string, tick: number): ActivityItem[] {
  const [items, setItems] = useState<ActivityItem[]>([]);
  useEffect(() => {
    let live = true;
    loadActivity(address).then((list) => live && setItems(list));
    return () => { live = false; };
  }, [address, tick]);
  return items;
}

/** On-chain events for one line (issued, spent, cancelled), shown as history items. */
function useLineHistory(vault: string, delegate: string, tick: number): ActivityItem[] {
  const [items, setItems] = useState<ActivityItem[]>([]);
  useEffect(() => {
    let live = true;
    lineEvents(delegate, [vault]).then((ev: LineEvent[]) => live && setItems(ev.map((e) => ({
      hash: e.hash, at: Date.parse(e.at) || 0, kind: e.kind === "spent" ? "pay" : "open",
      note: e.kind === "granted" ? `Credit line issued, limit ${amt(e.amount ?? 0n, 7)} USDC` : e.kind === "revoked" ? "Credit line cancelled" : `Spent ${amt(e.amount ?? 0n, 7, 4)} USDC to ${short(e.recipient ?? "")}`,
    })))).catch(() => {});
    return () => { live = false; };
  }, [vault, delegate, tick]);
  return items;
}
const mergeHist = (...lists: ActivityItem[][]): ActivityItem[] => { const m = new Map<string, ActivityItem>(); lists.flat().forEach((i) => { if (!m.has(i.hash)) m.set(i.hash, i); }); return [...m.values()].sort((a, b) => b.at - a.at); };

function HistoryList({ items, empty }: { items: ActivityItem[]; empty: string }) {
  if (items.length === 0) return <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>{empty}</p>;
  return (
    <ul className="hist">
      {items.slice(0, 6).map((a) => (
        <li key={a.hash}>
          <span>{a.note}</span>
          <span className="muted">{new Date(a.at).toLocaleString()} · <a href={`https://stellar.expert/explorer/testnet/tx/${a.hash}`} target="_blank" rel="noreferrer" style={{ textDecoration: "underline" }}>View transaction</a></span>
        </li>
      ))}
    </ul>
  );
}

function LineItem({ vs, delegate, address, balances, refresh, history, canRevoke, onRevoke }: { vs: VaultState; delegate: string; address: string; balances: { xlm: bigint; usdc: bigint } | null; refresh: () => Promise<void>; history: ActivityItem[]; canRevoke: boolean; onRevoke: () => void }) {
  const [line, setLine] = useState<VaultLine | null | undefined>(undefined);
  const [repay, setRepay] = useState(false), [copied, setCopied] = useState(false);
  const chain = useLineHistory(vs.vault, delegate, vs.ledger);
  useEffect(() => { let live = true; readLine(vs.vault, delegate).then((l) => live && setLine(l)).catch(() => live && setLine(null)); return () => { live = false; }; }, [vs.vault, delegate, vs.ledger]);
  const st = line === undefined ? null : lineStatus(line, vs.ledger);
  if (line === undefined) return <div className="line-item"><Skel h={200} r={26} /><div className="skel-box"><Skel h={16} w="60%" /><Skel h={16} /><Skel h={16} w="80%" /></div></div>;
  if (!line) return <section className="card"><div className="card-head"><h2>{short(delegate)}</h2><span className="badge">No line</span></div><p className="muted" style={{ margin: 0 }}>This wallet has no credit line on this vault.</p></section>;
  const left = remainingLimit(line);
  const usedPct = line.limit > 0n ? Number((line.spent * 100n) / line.limit) : 0;
  const days = Math.max(0, Math.round((line.expiry_ledger - vs.ledger) / LEDGERS_PER_DAY));
  return (
    <div className="line-item">
      <CreditCard holder={short(delegate)} amount={st === "active" ? amt(left, 7) : "0.00"} limit={amt(line.limit, 7, 0)} usedPct={usedPct} valid={st === "active" ? `${days} DAYS LEFT` : STATUS_TEXT[st ?? "none"].toUpperCase()} status={st === "active" ? "active" : st === "revoked" ? "revoked" : "expired"} />
      <div className="line-meta">
        <div className="kvrow"><span>Spender</span><b className="mono" title={delegate}>{short(delegate)}</b></div>
        <div className="kvrow"><span>Status</span><b>{st ? STATUS_TEXT[st] : "…"}</b></div>
        <div className="kvrow"><span>Limit</span><b className="num">{amt(line.limit, 7)} USDC</b></div>
        <div className="kvrow"><span>Used so far</span><b className="num">{amt(line.spent, 7)} USDC</b></div>
        <div className="kvrow"><span>Still available</span><b className="num">{amt(left, 7)} USDC</b></div>
        <div className="kvrow"><span>Ends</span><b className="num">{st === "active" ? `in ${days} days` : STATUS_TEXT[st ?? "none"]}</b></div>
        <div className="actions" style={{ marginTop: 10 }}>
          <button className="btn btn-sm" onClick={() => setRepay((r) => !r)}>{repay ? "Hide repay" : "Repay"}</button>
          <button className="btn btn-ghost btn-sm" onClick={() => { navigator.clipboard?.writeText(`${window.location.origin}/app/cards?${payLinkQuery({ vault: vs.vault })}`); setCopied(true); setTimeout(() => setCopied(false), 1600); }}>{copied ? "Link copied" : "Copy link for spender"}</button>
          {st === "active" && <button className="btn btn-ghost btn-sm" disabled={!canRevoke} onClick={onRevoke}>Cancel this line</button>}
        </div>
      </div>
      {repay && <div className="line-wide"><RepayPanel vs={vs} address={address} balances={balances} refresh={refresh} /></div>}
      <div className="line-wide">
        <div className="mini-l">History of this line</div>
        <HistoryList items={mergeHist(chain, history)} empty="No transactions on this line yet." />
      </div>
    </div>
  );
}

const spendKey = (a: string) => `switch:spendvaults:${a}`;
const known = (a: string) => getList(a, "vaults", spendKey(a));
const remember = async (a: string, vault: string) => {
  const list = await known(a);
  if (!list.includes(vault)) await putSaved(a, "vaults", JSON.stringify([vault, ...list].slice(0, 10)));
};

/** Shown when this wallet has no line in the vault on screen: find the vault of whoever gave you credit. */
function FindLine({ me, own, vault, found, onVault, onDemo }: { me: string; own: boolean; vault: string; found: string[] | null; onVault: (v: string) => void; onDemo?: () => void }) {
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), [msg, setMsg] = useState<string | null>(null);
  const [mine, setMine] = useState<string[]>([]);
  useEffect(() => { let live = true; setMine([]); if (own) known(me).then((l) => live && setMine(l)); return () => { live = false; }; }, [me, own]);
  const saved = [...new Set([...(found ?? []), ...mine])].filter((v) => v !== vault);
  async function find() {
    const x = text.trim();
    // A C-address is either a vault itself or a passkey wallet whose vault we have to work out.
    const v = StrKey.isValidEd25519PublicKey(x) ? vaultAddressFor(x)
      : StrKey.isValidContract(x) ? (await vaultIsPinned(x, deploy.delegate.wasmHash)) ? x : vaultAddressFor(x, await relayer().catch(() => undefined))
      : "";
    if (!v) { setMsg("Paste the wallet address (G…) of the person who gave you the credit line."); return; }
    setBusy(true); setMsg(null);
    try {
      const line = await readLine(v, me);
      if (!line) { setMsg("No credit line for this wallet was found there. Check the address with the issuer."); return; }
      if (own) await remember(me, v);
      onVault(v);
    } catch { setMsg("That wallet has no vault yet, or the address is wrong."); } finally { setBusy(false); }
  }
  return (
    <div className="empty-box" style={{ width: "100%" }}>
      <p><b>{found === null ? "Looking for credit lines issued to you…" : saved.length > 0 ? "We found credit lines issued to this wallet. Pick one:" : `No credit line has been issued to ${short(me)} yet.`}</b> {saved.length === 0 && "When someone issues you a line, it appears here by itself. You can also paste their wallet address below."}</p>
      <TextField label="Issuer's wallet address (optional)" value={text} onChange={setText} placeholder="Wallet that issued your line" mono disabled={busy} />
      {msg && <div className="alert alert-bad" style={{ margin: 0 }}>{msg}</div>}
      <div className="actions" style={{ marginTop: 0 }}>
        <button className="btn btn-primary btn-sm" disabled={!text.trim() || busy} onClick={find}>{busy ? "Looking…" : "Find my credit line"}</button>
        {onDemo && <button className="btn btn-ghost btn-sm" onClick={onDemo}>Look at the demo card</button>}
      </div>
      {saved.length > 0 && <div className="chips">{saved.map((v) => <button key={v} className="chip" onClick={() => onVault(v)}>Vault {v.slice(0, 5)}…{v.slice(-4)}</button>)}</div>}
      
    </div>
  );
}

function Delegate({ found, vs, address, me, setViewAs, onVault, refresh, link }: { vs: VaultState; address: string; me: string; setViewAs: (a: string | null) => void; onVault: (v: string) => void; found: string[] | null; refresh: () => Promise<void>; link: { to?: string; amount?: string; label?: string } }) {
  const [line, setLine] = useState<VaultLine | null | undefined>(undefined);
  const [to, setTo] = useState(link.to ?? ""), [amountText, setAmountText] = useState(link.amount ?? ""), [label, setLabel] = useState(link.label ?? "");
  const [repayText, setRepayText] = useState("");
  const [noTrust, setNoTrust] = useState(false);
  const [copied, setCopied] = useState(false);
  const [panel, setPanel] = useState(0);
  const activity = useActivity(address, vs.ledger);
  const chain = useLineHistory(vs.vault, me, vs.ledger);
  const own = me === address; // only the connected wallet can sign
  const tx = useTx(address, async () => { await refresh(); setAmountText(""); });
  useEffect(() => { setTo((t) => t || link.to || ""); setAmountText((t) => t || link.amount || ""); setLabel((t) => t || link.label || ""); }, [link]);
  useEffect(() => { let live = true; setLine(undefined); readLine(vs.vault, me).then((l) => live && setLine(l)).catch(() => live && setLine(null)); return () => { live = false; }; }, [vs.vault, me, vs.ledger]);

  // A G-address can only receive this USDC with a trustline (the delegate itself needs none: it never holds USDC).
  useEffect(() => {
    const t = to.trim(); setNoTrust(false);
    if (!StrKey.isValidEd25519PublicKey(t)) return;
    let live = true; hasUsdcTrustline(t).then((ok) => live && setNoTrust(!ok)).catch(() => {});
    return () => { live = false; };
  }, [to]);

  const amount = amountText.trim() === "" ? 0n : parseUnits(amountText, 7);
  const recipient = to.trim();
  useEffect(() => { if (line && own) remember(address, vs.vault); }, [line, own, address, vs.vault]);
  const status = lineStatus(line ?? null, vs.ledger);
  const cap = line ? vaultCapacity(vs, lineStress(line, vs.config)) : 0n;
  const spendable = effectiveLimit(line ?? null, vs.ledger, cap);
  const quote = useMemo(() => quoteDelegatedSpend(amount ?? 0n, vs, line ?? null, recipient), [amount, vs, line, recipient]);
  const problems: string[] = [];
  if (amount === null) problems.push("Amount must be a number like 12.5");
  if (recipient && !validAddr(recipient)) problems.push("Recipient must be a Stellar address (G… or C…)");
  if (recipient === me) problems.push("You cannot pay yourself");
  if (noTrust) problems.push(`This recipient cannot receive the USDC used by this vault yet. It needs a trustline to the Testnet USDC issued by ${USDC_CLASSIC.issuer.slice(0, 6)}…${USDC_CLASSIC.issuer.slice(-4)}.`);
  const blocks = (amount ?? 0n) > 0n || status !== "active" ? quote.blocks.filter((b) => b.code !== "amount") : [];
  const ready = own && !!line && quote.ok && problems.length === 0 && recipient !== "" && (amount ?? 0n) > 0n && !tx.running;

  async function pay() {
    if (!ready || amount === null || !line) return;
    const ledger = vs.ledger;
    const note = `Paid ${amt(amount, 7, 4)} USDC to ${short(recipient)} from a shared credit line${label ? ` (${label})` : ""}`;
    const c = spendCall(vs.vault, spendInput(address, recipient, quote, ledger));
    await tx.run(c.contract, c.fn, c.args, "pay", note, DELEGATE_ERRORS);
  }
  const href = typeof window === "undefined" ? "" : `${window.location.origin}/app/cards?${payLinkQuery({ vault: vs.vault, to: validAddr(recipient) ? recipient : undefined, amount: (amount ?? 0n) > 0n ? amountText.trim() : undefined, label: label.trim() || undefined })}`;

  const repayAmt = repayText.trim() === "" ? 0n : parseUnits(repayText, 7);
  async function selfRepay() {
    if (!repayAmt || !own) return;
    const c = repayCall(vs.vault, address, repayAmt);
    await tx.run(c.contract, c.fn, c.args, "repay", `Repaid ${amt(repayAmt, 7, 4)} USDC of shared-vault debt`, DELEGATE_ERRORS);
    setRepayText("");
  }

  return (
    <div className="stack">
      <section className="card">
          <div className="card-head"><h2>Your credit line</h2><span className={`badge ${status === "active" ? "ok" : ""}`}>{STATUS_TEXT[status]}</span></div>
          {!own && <div className="alert alert-warn">Read-only view of {short(me)}. Connect that wallet to pay from it.</div>}
          {line === undefined ? <div className="skel-box"><Skel h={210} r={26} /><Skel h={14} w="60%" /></div> : !line ? (
            <FindLine me={me} own={own} vault={vs.vault} found={found} onVault={onVault} onDemo={vs.vault === LIVE.vault ? () => setViewAs(LIVE.demoDelegate) : undefined} />
          ) : (
            <div className="cards-col">
              {found && found.length > 1 && <div className="chips">{found.map((v) => <button key={v} className={`chip ${v === vs.vault ? "on" : ""}`} onClick={() => onVault(v)}>Vault {v.slice(0, 5)}…{v.slice(-4)}</button>)}</div>}
              <CreditCard holder={short(me)} amount={status === "active" ? amt(spendable, 7) : "0.00"} limit={amt(line.limit, 7, 0)} usedPct={line.limit > 0n ? Number((line.spent * 100n) / line.limit) : 0} valid={status === "active" ? `${Math.max(0, Math.round((line.expiry_ledger - vs.ledger) / LEDGERS_PER_DAY))} DAYS LEFT` : STATUS_TEXT[status].toUpperCase()} status={status === "active" ? "active" : status === "revoked" ? "revoked" : "expired"} />
              <div className="stats two" style={{ width: "100%", margin: 0 }}>
                <Stat label="Spent so far" value={amt(line.spent, 7)} unit="USDC" />
                <Stat label="Still available" value={amt(remainingLimit(line), 7)} unit="USDC" />
              </div>
              {status === "active" && own && <a className="btn btn-accent wide" href={`/app/pay?method=card&vault=${vs.vault}`}>Pay with this card →</a>}
              {status !== "active" && <div className="alert alert-bad" style={{ width: "100%" }}>{status === "revoked" ? "The owner cancelled this line. You cannot spend from it." : "This line has expired."}</div>}
<div style={{ width: "100%" }}>
                <div className="mini-l">History</div>
                <HistoryList items={mergeHist(chain, activity.filter((a) => a.kind === "pay" || a.note.includes("shared-vault")))} empty="No transactions on this line yet." />
              </div>
              {!own && <button className="btn btn-ghost btn-sm" onClick={() => setViewAs(null)}>Back to my wallet</button>}
            </div>
          )}
        </section>
      {line && own && status === "active" && <Pills tabs={["Make a payment", "Repay what you used"]} tab={panel} onTab={setPanel} />}
      {line && own && status === "active" && panel === 0 && (
        <div className="app-grid">
          <section className="card">
            <div className="card-head"><h2>Make a payment</h2></div>
            <TextField label="Recipient" value={to} onChange={(v) => { setTo(v); tx.reset(); }} placeholder="G… or C… address" mono disabled={tx.running || !own} />
            <AmountField label="Amount" unit="USDC" value={amountText} onChange={(v) => { setAmountText(v); tx.reset(); }} disabled={tx.running || !own}
              hint={spendable > 0n && <span className="chips"><button type="button" className="chip" onClick={() => setAmountText(trim(spendable))}>Use all {amt(spendable, 7, 2)}</button></span>} />
            <TextField label="Label (optional)" value={label} onChange={(v) => setLabel(v.slice(0, 40))} placeholder="Coffee, rent, invoice 12" disabled={tx.running || !own} />
            {blocks.map((b) => <div key={b.code} className="alert alert-bad">{b.text}</div>)}
            {problems.map((p) => <div key={p} className="alert alert-bad">{p}</div>)}
            <button className="btn btn-accent wide" disabled={!ready} onClick={pay}>{tx.running ? "Working…" : (amount ?? 0n) === 0n ? "Enter an amount" : "Pay with my credit line"}</button>
            <p className="muted" style={{ fontSize: 12.5 }}>One signature from you; the owner signs nothing. You pay the small network fee in XLM, so this wallet needs a funded account.</p>
            <TxPanel tx={tx} done="Payment confirmed" />
            <div className="mini-l" style={{ marginTop: 12 }}>Payment link</div>
            <div className="row" style={{ gap: 8 }}>
              <input readOnly className="font-mono !text-[12px]" style={{ flex: 1 }} value={href} onFocus={(e) => e.target.select()} />
              <button className="btn btn-sm" onClick={() => { navigator.clipboard?.writeText(href); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? "Copied" : "Copy"}</button>
            </div>
            <p className="muted" style={{ fontSize: 12.5 }}>Anyone who opens this link sees the checkout prefilled. It never sends money by itself.</p>
          </section>
          <aside className="stack">
            <section className="card">
          <div className="card-head"><h2>What happens when you pay</h2></div>
          {!line ? <div className="empty">Needs a credit line.</div> : (
            <>
              <Row k="Recipient gets" v={`${amt(amount ?? 0n, 7, 4)} USDC`} strong />
              <Row k="Your collateral" v="None needed" />
              <Row k="Vault debt after" v={`${amt(quote.finalDebt, 7, 4)} USDC`} />
              <Row k="Vault health after" v={hfText(quote.hfAfter)} />
              <div className="mini-l" style={{ marginTop: 8 }}>Vault health after a {Number(lineStress(line, vs.config).shockBps) / 100}% price drop (floor {hfText(lineStress(line, vs.config).minHf)})</div>
              <HfBadge hf={quote.stressedAfter} />
              <Row k="Left on your line" v={`${amt(amount !== null && quote.remaining > (amount ?? 0n) ? quote.remaining - (amount ?? 0n) : 0n, 7, 4)} USDC`} />
              <p className="muted" style={{ fontSize: 12.5 }}>An estimate. The contract re-checks the line, prices, health and your signed debt cap when it runs, and reverts with nothing changed if any check fails.</p>
            </>
          )}
        </section>
          </aside>
        </div>
      )}
      {line && own && status === "active" && panel === 1 && (
        <section className="card">
            <div className="card-head"><h2>Repay what you used</h2></div>
            <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>If you hold USDC you can pay down the vault debt your spending created.</p>
            <AmountField label="Amount" unit="USDC" value={repayText} onChange={setRepayText} disabled={tx.running} />
            <button className="btn wide" disabled={!repayAmt || repayAmt <= 0n || tx.running} onClick={selfRepay}>Repay with {walletName(address)}</button>
          </section>
      )}
      <section className="card">
          <Details title="Advanced details">
            <p className="mono">Vault {vs.vault}</p>
            <p className="mono">Delegate {me}</p>
            <p className="mono">USDC {vs.config.debt_asset}</p>
            {line && <p className="muted" style={{ fontSize: 13 }}>Line: limit {fmt(line.limit, 7)}, used {fmt(line.spent, 7)}, expires ledger {line.expiry_ledger}, stress {Number(line.shock_bps) / 100}% to floor {hfText(line.min_stress_hf)}. The signed spend carries a debt cap (quoted debt + 0.1% + 0.0001 USDC) and expires after 120 ledgers.</p>}
          </Details>
        </section>
    </div>
  );
}
