"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import deploy from "../../../../cli/testnet.json";
import { DEFAULT_STRESS, hasUsdcTrustline, repayEffect, USDC_CLASSIC } from "../../../../../sdk/credit";
import {
  DELEGATE_ERRORS, LINE_DEFAULT_LEDGERS, depositCall, effectiveLimit, grantCall, lineStatus, lineStress, parsePayLink, payLinkQuery, quoteDelegatedSpend,
  quoteVaultRepay, readLine, readVaultState, remainingLimit, repayCall, revokeCall, spendCall, spendInput, vaultCapacity, withdrawCall,
  type Call, type VaultLine, type VaultState,
} from "../../../../../sdk/delegate";
import { fmt, parseUnits } from "../../../../../sdk/positions";
import { poolLabel, useApp } from "../../../lib/app-context";
import { short } from "../../../lib/wallet";
import { AmountField, Details, HfBadge, PageHead, Pills, Row, Skel, Stat, TxPanel, amt, hfText, useTx } from "../../../lib/ui";

const LIVE = deploy.delegate.vaults.B; // the deployed Pool B2 sponsor vault, so anyone can inspect live Testnet state
const LEDGERS_PER_DAY = 17_280;
const trim = (v: bigint) => fmt(v, 7).replace(/0+$/, "").replace(/\.$/, "");
const validAddr = (a: string) => StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a);
const tracked = (vault: string): string[] => { try { const v = JSON.parse(localStorage.getItem(`switch:lines:${vault}`) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
const track = (vault: string, d: string) => localStorage.setItem(`switch:lines:${vault}`, JSON.stringify([d, ...tracked(vault).filter((x) => x !== d)].slice(0, 20)));

function TextField({ label, value, onChange, placeholder, mono, disabled }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; mono?: boolean; disabled?: boolean }) {
  return (
    <label className="field">
      <span className="field-l">{label}</span>
      <span className="field-in"><input className={mono ? "font-mono !text-[14px]" : ""} placeholder={placeholder} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} /></span>
    </label>
  );
}

const STATUS_TEXT = { none: "No line", revoked: "Revoked", expired: "Expired", active: "Active" } as const;

export default function Cards() {
  const { address, balances, load } = useApp();
  const [vaultId, setVaultId] = useState<string>(LIVE.vault);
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
    if (p.vault) setVaultId(p.vault);
    if (p.to || p.amount || p.label) { setLink({ to: p.to, amount: p.amount, label: p.label }); setView("delegate"); }
  }, []);

  useEffect(() => {
    let live = true;
    setVs(null); setErr(null);
    readVaultState(vaultId).then((s) => live && setVs(s)).catch((e) => live && setErr(`Could not read this vault: ${(e as Error).message.split("\n")[0]}`));
    return () => { live = false; };
  }, [vaultId, tick]);

  const refresh = useCallback(async () => { setTick((t) => t + 1); await load(); }, [load]);
  const isSponsor = !!vs && vs.config.sponsor === address;
  const [tab, setTab] = useState<number | null>(null);
  const shown = tab ?? (view === "delegate" ? 2 : view === "sponsor" ? 1 : isSponsor ? 1 : 0);
  const me = viewAs ?? address;
  useEffect(() => { if (view === "delegate") setTab(2); }, [view]);

  return (
    <>
      <PageHead title="Credit lines" sub="Share your borrowing power with a wallet you trust. They can spend up to a limit you set, and you stay in control." />
      <Pills tabs={["How it works", "I share credit", "I spend shared credit"]} tab={shown} onTab={setTab} />
      {err && <div className="alert alert-bad">{err}</div>}
      {!vs && !err && (
        <section className="card"><div className="skel-box"><Skel h={18} w="35%" /><div className="stats"><Skel h={74} r={20} /><Skel h={74} r={20} /><Skel h={74} r={20} /></div><Skel h={14} w="70%" /></div></section>
      )}
      {vs && shown === 0 && (
        <>
          <div className="how3">
            <div><b>1</b><span>Owner locks collateral</span><p>The owner puts XLM into a shared vault. It backs a pool of USDC they can lend out.</p></div>
            <div><b>2</b><span>Owner sets a limit</span><p>They pick a wallet, a USDC limit and an expiry. They can cancel the line at any time.</p></div>
            <div><b>3</b><span>Spender pays</span><p>The spender pays someone in USDC with one signature. They hold no collateral and never risk the owner&apos;s funds above the limit.</p></div>
          </div>
          <div className="actions" style={{ marginTop: 0 }}>
            <button className="btn btn-primary" onClick={() => setTab(1)}>I want to share credit</button>
            <button className="btn btn-ghost" onClick={() => setTab(2)}>I was given a credit line</button>
          </div>
          <Hero vs={vs} isSponsor={isSponsor} />
          <section className="card">
            <div className="card-head"><h2>Look at another vault</h2></div>
            <TextField label="Vault contract (C…)" value={vaultInput} onChange={setVaultInput} placeholder={LIVE.vault} mono />
            <div className="row" style={{ gap: 8 }}>
              <button className="btn btn-sm" disabled={!StrKey.isValidContract(vaultInput.trim())} onClick={() => { setViewAs(null); setVaultId(vaultInput.trim()); }}>Load vault</button>
              {vaultId !== LIVE.vault && <button className="btn btn-ghost btn-sm" onClick={() => { setViewAs(null); setVaultId(LIVE.vault); }}>Back to the live Pool B2 vault</button>}
            </div>
          </section>
        </>
      )}
      {vs && shown === 1 && (
        <>
          <p className="role-note">You are the owner. You add collateral, issue lines and can cancel them.</p>
          <Sponsor vs={vs} isSponsor={isSponsor} address={address} refresh={refresh} balances={balances} />
        </>
      )}
      {vs && shown === 2 && (
        <>
          <p className="role-note">You are the spender. You pay with the limit an owner gave you. You need no collateral of your own.</p>
          <Delegate vs={vs} address={address} me={me} setViewAs={setViewAs} refresh={refresh} link={link} />
        </>
      )}
    </>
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
  const [targetText, setTargetText] = useState("1.50"), [repayText, setRepayText] = useState("");
  const [list, setList] = useState<string[]>([]);
  const tx = useTx(address, async () => { await refresh(); });
  useEffect(() => { setList([...new Set([...tracked(vs.vault), ...(vs.vault === LIVE.vault ? [LIVE.demoDelegate] : [])])]); }, [vs.vault, vs.ledger]);

  const run = (c: Call, kind: "open" | "repay", note: string) => tx.run(c.contract, c.fn, c.args, kind, note, DELEGATE_ERRORS);
  const xlm = xlmText.trim() === "" ? 0n : parseUnits(xlmText, 7);
  const lim = parseUnits(limText, 7), days = Number(daysText), shock = Number(shockText), floor = parseUnits(floorText, 7);
  const problems: string[] = [];
  if (!validAddr(dText.trim()) && dText.trim() !== "") problems.push("Spender must be a Stellar address (G… or C…)");
  if (lim === null || lim <= 0n) problems.push("Limit must be a USDC amount like 50");
  if (!Number.isInteger(days) || days < 1 || days > 90) problems.push("Valid for must be 1 to 90 days");
  if (!Number.isInteger(shock) || shock < 1 || shock > 90) problems.push("Price drop limit must be 1 to 90 percent");
  if (floor === null || floor < 1_1000000n) problems.push("Minimum health factor must be a number of at least 1.10");
  const canIssue = isSponsor && dText.trim() !== "" && problems.length === 0 && !tx.running;

  // Smart repay on the vault's debt: bounded by the connected wallet's live USDC (the vault can be repaid by anyone).
  const target = parseUnits(targetText, 7);
  const spendable = balances?.usdc ?? 0n;
  const rq = target !== null && target > 1_0000100n ? quoteVaultRepay(vs, spendable, { targetHf: target }) : null;
  const debtLine = vs.risk.lines.find((l) => l.asset === vs.config.debt_asset);
  const repayAmt = repayText.trim() === "" ? 0n : parseUnits(repayText, 7);
  const fx = rq && repayAmt !== null && debtLine && target !== null ? repayEffect({ debt: debtLine.debt, decimals: debtLine.decimals, price: debtLine.price, lFactor: debtLine.lFactor, C: vs.risk.health.C, targetHf: target, spendable }, repayAmt) : null;
  const repayBad = repayAmt === null || (balances !== null && repayAmt > balances.usdc);

  return (
    <div className="app-grid">
      <div className="stack">
        <section className="card">
          <div className="card-head"><h2>Collateral</h2></div>
          {!isSponsor && <div className="alert alert-warn">Only the owner wallet ({short(vs.config.sponsor)}) can add or withdraw collateral and manage lines. You can still read everything here.</div>}
          <AmountField label="XLM amount" unit="XLM" value={xlmText} onChange={(v) => { setXlmText(v); tx.reset(); }} max={balances ? `${amt(balances.xlm, 7)} XLM in wallet` : undefined} disabled={tx.running || !isSponsor} />
          <div className="row" style={{ gap: 8 }}>
            <button className="btn btn-accent" disabled={!isSponsor || !xlm || xlm <= 0n || tx.running} onClick={() => xlm && run(depositCall(vs.vault, xlm), "open", `Added ${amt(xlm, 7, 2)} XLM collateral to the shared vault`)}>Add XLM</button>
            <button className="btn" disabled={!isSponsor || !xlm || xlm <= 0n || tx.running} onClick={() => xlm && run(withdrawCall(vs.vault, xlm), "open", `Withdrew ${amt(xlm, 7, 2)} XLM collateral from the shared vault`)}>Withdraw XLM</button>
          </div>
        </section>

        <section className="card">
          <div className="card-head"><h2>Issue a credit line</h2></div>
          <TextField label="Spender wallet" value={dText} onChange={(v) => { setDText(v); tx.reset(); }} placeholder="G… or C… address that will spend" mono disabled={tx.running || !isSponsor} />
          <div className="grid2s">
            <AmountField label="Spending limit" unit="USDC" value={limText} onChange={setLimText} disabled={tx.running || !isSponsor} hint="Total the spender can borrow through this line." />
            <AmountField label="Valid for" unit="days" value={daysText} onChange={setDaysText} disabled={tx.running || !isSponsor} />
            <AmountField label="Stress price drop" unit="%" value={shockText} onChange={setShockText} disabled={tx.running || !isSponsor} />
            <AmountField label="Safety floor after drop" unit="HF" value={floorText} onChange={setFloorText} disabled={tx.running || !isSponsor} />
          </div>
          <label className="consent"><input type="checkbox" checked={reset} onChange={(e) => setReset(e.target.checked)} /><span>Reset the used amount to zero (for an existing spender)</span></label>
          {problems.map((p) => <div key={p} className="alert alert-bad">{p}</div>)}
          <button className="btn btn-accent wide" disabled={!canIssue} onClick={async () => {
            if (!lim || floor === null) return;
            const d = dText.trim();
            await run(grantCall(vs.vault, { delegate: d, limit: lim, expiryLedger: vs.ledger + days * LEDGERS_PER_DAY, shockBps: BigInt(shock * 100), minStressHf: floor, resetSpent: reset }), "open", `Issued a ${amt(lim, 7, 2)} USDC credit line to ${short(d)}`);
            track(vs.vault, d); setList(tracked(vs.vault));
          }}>{tx.running ? "Working…" : "Issue line with Freighter"}</button>
          <TxPanel tx={tx} done="Confirmed" />
        </section>

        <section className="card">
          <div className="card-head"><h2>Active lines</h2></div>
          <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>The vault has no list function, so this table follows lines you issued in this browser plus any wallet you add below.</p>
          {list.length === 0 ? <div className="empty">No lines tracked yet.</div> : (
            <table className="ba">
              <thead><tr><th>Delegate</th><th>Status</th><th>Used / limit</th><th>Expires</th><th /></tr></thead>
              <tbody>{list.map((d) => <LineRow key={d + vs.ledger} vs={vs} delegate={d} canRevoke={isSponsor && !tx.running} onRevoke={() => run(revokeCall(vs.vault, d), "open", `Revoked the credit line of ${short(d)}`)} />)}</tbody>
            </table>
          )}
          <div className="row" style={{ gap: 8, marginTop: 10 }}>
            <input className="font-mono !text-[13px]" style={{ flex: 1 }} placeholder="Track a spender wallet (G… or C…)" value={trackText} onChange={(e) => setTrackText(e.target.value)} />
            <button className="btn btn-sm" disabled={!validAddr(trackText.trim())} onClick={() => { track(vs.vault, trackText.trim()); setList(tracked(vs.vault)); setTrackText(""); }}>Track</button>
          </div>
        </section>
      </div>

      <aside className="stack">
        <section className="card">
          <div className="card-head"><h2>Repay the shared vault</h2></div>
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
              <button className="btn btn-accent wide" disabled={!repayAmt || repayAmt <= 0n || repayBad || tx.running} onClick={() => repayAmt && run(repayCall(vs.vault, address, repayAmt), "repay", `Repaid ${amt(repayAmt, 7, 4)} USDC of shared-vault debt`)}>Repay with Freighter</button>
              <p className="muted" style={{ fontSize: 12.5 }}>Blend refunds anything above what the vault owes straight to you.</p>
            </>
          )}
        </section>
      </aside>
    </div>
  );
}

function LineRow({ vs, delegate, canRevoke, onRevoke }: { vs: VaultState; delegate: string; canRevoke: boolean; onRevoke: () => void }) {
  const [line, setLine] = useState<VaultLine | null | undefined>(undefined);
  useEffect(() => { let live = true; readLine(vs.vault, delegate).then((l) => live && setLine(l)).catch(() => live && setLine(null)); return () => { live = false; }; }, [vs.vault, delegate, vs.ledger]);
  const st = line === undefined ? null : lineStatus(line, vs.ledger);
  return (
    <tr>
      <td className="mono" title={delegate}>{short(delegate)}</td>
      <td>{st === null ? "…" : STATUS_TEXT[st]}</td>
      <td className="num">{line ? `${amt(line.spent, 7)} / ${amt(line.limit, 7)}` : "–"}</td>
      <td className="num">{line ? `${Math.max(0, Math.round((line.expiry_ledger - vs.ledger) / LEDGERS_PER_DAY))} d` : "–"}</td>
      <td>{st === "active" && <button className="btn btn-sm" disabled={!canRevoke} onClick={onRevoke}>Revoke</button>}</td>
    </tr>
  );
}

function Delegate({ vs, address, me, setViewAs, refresh, link }: { vs: VaultState; address: string; me: string; setViewAs: (a: string | null) => void; refresh: () => Promise<void>; link: { to?: string; amount?: string; label?: string } }) {
  const [line, setLine] = useState<VaultLine | null | undefined>(undefined);
  const [to, setTo] = useState(link.to ?? ""), [amountText, setAmountText] = useState(link.amount ?? ""), [label, setLabel] = useState(link.label ?? "");
  const [repayText, setRepayText] = useState("");
  const [noTrust, setNoTrust] = useState(false);
  const [copied, setCopied] = useState(false);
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
    <div className="app-grid">
      <div className="stack">
        <section className="card">
          <div className="card-head"><h2>Your credit line</h2><span className={`badge ${status === "active" ? "ok" : ""}`}>{STATUS_TEXT[status]}</span></div>
          {!own && <div className="alert alert-warn">Read-only view of {short(me)}. Connect that wallet to pay from it.</div>}
          {line === undefined ? <div className="empty">Reading your line…</div> : !line ? (
            <div className="empty-box">
              <p>This wallet ({short(me)}) has no credit line on this vault. An owner issues one from the "I share credit" tab.</p>
              {vs.vault === LIVE.vault && <button className="btn btn-sm" onClick={() => setViewAs(LIVE.demoDelegate)}>Look at the live demo spender card</button>}
            </div>
          ) : (
            <>
              <div className="mini-l">You can spend now</div>
              <div className="stat" style={{ marginBottom: 10 }}><div className="v num" style={{ fontSize: 36 }}>{amt(spendable, 7, 2)} <span className="u">USDC</span></div>
                <div className="sub">of {amt(line.limit, 7)} limit · {amt(line.spent, 7)} used · {amt(remainingLimit(line), 7)} left · expires ledger {line.expiry_ledger}</div></div>
              {status !== "active" && <div className="alert alert-bad">{status === "revoked" ? "The owner revoked this line. You cannot spend from it." : "This line has expired."}</div>}
              {!own && <button className="btn btn-ghost btn-sm" onClick={() => setViewAs(null)}>Back to my wallet</button>}
            </>
          )}
        </section>

        {line && (
          <section className="card">
            <div className="card-head"><h2>Pay</h2></div>
            <TextField label="Recipient" value={to} onChange={(v) => { setTo(v); tx.reset(); }} placeholder="G… or C… address" mono disabled={tx.running || !own} />
            <AmountField label="Amount" unit="USDC" value={amountText} onChange={(v) => { setAmountText(v); tx.reset(); }} disabled={tx.running || !own}
              hint={spendable > 0n && <span className="chips"><button type="button" className="chip" onClick={() => setAmountText(trim(spendable))}>Use all {amt(spendable, 7, 2)}</button></span>} />
            <TextField label="Label (optional)" value={label} onChange={(v) => setLabel(v.slice(0, 40))} placeholder="Coffee, rent, invoice 12" disabled={tx.running || !own} />
            {blocks.map((b) => <div key={b.code} className="alert alert-bad">{b.text}</div>)}
            {problems.map((p) => <div key={p} className="alert alert-bad">{p}</div>)}
            <button className="btn btn-accent wide" disabled={!ready} onClick={pay}>{tx.running ? "Working…" : (amount ?? 0n) === 0n ? "Enter an amount" : "Pay with credit line"}</button>
            <p className="muted" style={{ fontSize: 12.5 }}>One signature from you; the owner signs nothing. You pay the small network fee in XLM, so this wallet needs a funded account.</p>
            <TxPanel tx={tx} done="Payment confirmed" />
            <div className="mini-l" style={{ marginTop: 12 }}>Pay link</div>
            <div className="row" style={{ gap: 8 }}>
              <input readOnly className="font-mono !text-[12px]" style={{ flex: 1 }} value={href} onFocus={(e) => e.target.select()} />
              <button className="btn btn-sm" onClick={() => { navigator.clipboard?.writeText(href); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? "Copied" : "Copy"}</button>
            </div>
            <p className="muted" style={{ fontSize: 12.5 }}>Anyone who opens this link sees the checkout prefilled. It never sends money by itself.</p>
          </section>
        )}
      </div>

      <aside className="stack">
        <section className="card">
          <div className="card-head"><h2>Quote</h2></div>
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
        {line && own && (
          <section className="card">
            <div className="card-head"><h2>Repay the vault (optional)</h2></div>
            <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>If you hold USDC you can pay down the vault debt your spending created.</p>
            <AmountField label="Amount" unit="USDC" value={repayText} onChange={setRepayText} disabled={tx.running} />
            <button className="btn wide" disabled={!repayAmt || repayAmt <= 0n || tx.running} onClick={selfRepay}>Repay with Freighter</button>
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
      </aside>
    </div>
  );
}

