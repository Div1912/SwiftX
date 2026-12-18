"use client";
import { useEffect, useMemo, useState } from "react";
import { StrKey, nativeToScVal } from "@stellar/stellar-sdk";
import deploy from "../../../../cli/testnet.json";
import { CREDIT_EXPIRY_LEDGERS, DEFAULT_STRESS, USDC_CLASSIC, creditPayToScVal, hasUsdcTrustline, quotePay, readMarket, type CreditPayIntent, type Market } from "../../../../../sdk/credit";
import {
  DELEGATE_ERRORS, effectiveLimit, findVaultsFor, lineStatus, lineStress, parsePayLink, quoteDelegatedSpend, readLine, readVaultState, spendCall, spendInput, vaultCapacity, vaultIsPinned,
  type VaultLine, type VaultState,
} from "../../../../../sdk/delegate";
import { addr, parseUnits, server } from "../../../../../sdk/positions";
import { CREDIT_ERRORS } from "../../../../../sdk/tx";
import { POOLS, POOL_B, USDC, XLM, poolLabel, useApp } from "../../../lib/app-context";
import { short } from "../../../lib/wallet";
import type { ScanResult } from "../../../lib/qr";
import { AmountField, Details, HfBadge, PageHead, Row, TxPanel, amt, hfText, useTx } from "../../../lib/ui";
import { ReceiveModal, ScanModal } from "./QrModals";

const ROUTERS = deploy.credit.routers as Record<string, string>;
const letter = (pool: string) => (pool === deploy.pools.A ? "A" : "B");
const validAddr = (a: string) => StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a);
const CONTACTS = [
  { name: "Demo merchant", addr: deploy.delegate.vaults.B.demoMerchant },
  { name: "Demo sponsor wallet", addr: deploy.delegate.vaults.B.sponsor },
];
const knownVaults = (a: string): string[] => { try { const v = JSON.parse(localStorage.getItem(`switch:spendvaults:${a}`) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };

interface SharedCard { vault: string; vs: VaultState; line: VaultLine; sponsor: string; spendable: bigint }

/** Every active DelegatedCreditVault line issued to this wallet: found from on-chain events, remembered vaults and an optional ?vault= link. */
function useSharedCards(address: string, wanted: string | null, tick: number) {
  const [cards, setCards] = useState<SharedCard[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!address) return;
    let live = true;
    setLoading(true);
    (async () => {
      const wasm = deploy.delegate.wasmHash;
      const found = await findVaultsFor(address, wasm).catch(() => [] as string[]);
      const extra = [...knownVaults(address), ...(wanted ? [wanted] : [])].filter((v) => !found.includes(v));
      const pinned = (await Promise.all(extra.map((v) => vaultIsPinned(v, wasm).then((ok) => (ok ? v : null), () => null)))).filter((v): v is string => !!v);
      const out: SharedCard[] = [];
      await Promise.all([...new Set([...found, ...pinned])].map(async (vault) => {
        try {
          const [vs, line] = await Promise.all([readVaultState(vault), readLine(vault, address)]);
          if (!line || lineStatus(line, vs.ledger) !== "active") return;
          out.push({ vault, vs, line, sponsor: vs.config.sponsor, spendable: effectiveLimit(line, vs.ledger, vaultCapacity(vs, lineStress(line, vs.config))) });
        } catch { /* one unreadable vault must not hide the others */ }
      }));
      if (live) setCards(out.sort((a, b) => (b.spendable > a.spendable ? 1 : -1)));
    })().finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [address, wanted, tick]);
  return { cards, loading };
}

type Trust = "none" | "checking" | "ok" | "missing" | "contract";

export default function Pay() {
  const { address, risk, balances, load } = useApp();
  const [pool, setPool] = useState<string>(POOL_B);
  const [recipient, setRecipient] = useState("");
  const [label, setLabel] = useState("");
  const [amountText, setAmountText] = useState("");
  const [useCash, setUseCash] = useState(true);
  const [market, setMarket] = useState<Market | null>(null);
  const [mErr, setMErr] = useState<string | null>(null);
  const [scan, setScan] = useState(false), [recv, setRecv] = useState(false), [scanNote, setScanNote] = useState<string | null>(null);
  const [method, setMethod] = useState<string>("wallet"); // "wallet" or a shared-card vault address
  const [touched, setTouched] = useState(false);
  const [wanted, setWanted] = useState<{ vault: string | null; card: boolean }>({ vault: null, card: false });
  const [tick, setTick] = useState(0);
  const tx = useTx(address, async () => { await load(); setAmountText(""); setTick((t) => t + 1); });
  const { cards, loading: cardsLoading } = useSharedCards(address, wanted.vault, tick);

  // Links and QR codes only prefill the form; they never send anything.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const p = parsePayLink(window.location.search);
    if (p.to) setRecipient(p.to);
    if (p.amount) setAmountText(p.amount);
    if (p.label) setLabel(p.label);
    setWanted({ vault: p.vault ?? null, card: q.get("method") === "card" });
  }, []);

  useEffect(() => {
    let live = true;
    setMarket(null); setMErr(null);
    readMarket(pool, XLM, USDC).then((m) => live && setMarket(m)).catch((e) => live && setMErr((e as Error).message.split("\n")[0]));
    return () => { live = false; };
  }, [pool]);

  // A G-address can only receive USDC with a trustline: check it before the user signs anything (contracts need none).
  const [trust, setTrust] = useState<Trust>("none");
  useEffect(() => {
    const to = recipient.trim();
    if (StrKey.isValidContract(to)) { setTrust("contract"); return; }
    if (!StrKey.isValidEd25519PublicKey(to)) { setTrust("none"); return; }
    let live = true;
    setTrust("checking");
    hasUsdcTrustline(to).then((ok) => live && setTrust(ok ? "ok" : "missing")).catch(() => live && setTrust("none"));
    return () => { live = false; };
  }, [recipient]);
  const noTrust = trust === "missing";

  // Method selection: a link wins, then a zero-funds wallet with a card gets the card, otherwise the wallet.
  const hasOwnFunds = !!balances && (balances.usdc > 0n || [risk.a, risk.b].some((r) => r?.lines.some((l) => l.collateral > 0n)));
  useEffect(() => {
    if (touched || cardsLoading || cards.length === 0) return;
    const byLink = wanted.vault ? cards.find((c) => c.vault === wanted.vault) : undefined;
    if (byLink || wanted.card) setMethod((byLink ?? cards[0]).vault);
    else if (balances && !hasOwnFunds) setMethod(cards[0].vault);
  }, [cards, cardsLoading, wanted, touched, balances, hasOwnFunds]);
  const card = method === "wallet" ? null : cards.find((c) => c.vault === method) ?? null;
  const onCard = method !== "wallet";

  const rk = pool === deploy.pools.A ? risk.a : risk.b;
  const payment = amountText.trim() === "" ? 0n : parseUnits(amountText, 7);
  const quote = useMemo(() => (market && rk && balances && payment !== null ? quotePay(payment, balances.usdc, rk.lines, market, DEFAULT_STRESS, useCash) : null), [market, rk, balances, payment, useCash]);
  const cardQuote = useMemo(() => (card ? quoteDelegatedSpend(payment ?? 0n, card.vs, card.line, recipient.trim()) : null), [card, payment, recipient]);

  const problems: string[] = [];
  if (payment === null) problems.push("Amount must be a number like 40");
  if (recipient && !validAddr(recipient.trim())) problems.push("Recipient must be a Stellar address (G… or C…)");
  if (recipient.trim() === address) problems.push("You cannot pay yourself");
  if (noTrust) problems.push(`This recipient cannot receive the USDC used by these pools yet. It needs a trustline to the Testnet USDC issued by ${USDC_CLASSIC.issuer.slice(0, 6)}…${USDC_CLASSIC.issuer.slice(-4)}. A USDC from another issuer is a different token. In Freighter: Add token, then paste USDC:${USDC_CLASSIC.issuer}`);
  if (!onCard && quote && !quote.ok && (payment ?? 0n) > 0n) {
    if (quote.reasons.some((r) => r.startsWith("needs"))) problems.push(`You would borrow ${amt(quote.split.borrow, 7, 4)} USDC but the safe limit is ${amt(quote.eligible, 7, 4)} USDC`);
    problems.push(...quote.reasons.filter((r) => !r.startsWith("needs")));
  }
  if (onCard && cardQuote && (payment ?? 0n) > 0n) problems.push(...cardQuote.blocks.filter((b) => b.code !== "amount").map((b) => b.text));
  const fundsOk = onCard ? !!cardQuote?.ok : !!quote?.ok;
  const ready = fundsOk && problems.length === 0 && recipient.trim() !== "" && (payment ?? 0n) > 0n && !tx.running;
  const credit = !onCard && quote?.split.route === "credit";

  async function submit() {
    if (!ready || payment === null) return;
    const to = recipient.trim();
    const who = label ? `${label} (${short(to)})` : short(to);
    if (onCard && card && cardQuote) { // shared card: the sponsor's vault lends, this wallet signs once and needs no collateral
      const ledger = (await server().getLatestLedger()).sequence;
      const c = spendCall(card.vault, spendInput(address, to, cardQuote, ledger));
      await tx.run(c.contract, c.fn, c.args, "pay", `Paid ${amt(payment, 7, 4)} USDC to ${who} from a shared credit line`, DELEGATE_ERRORS);
      return;
    }
    if (!quote) return;
    const note = `Paid ${amt(payment, 7, 4)} USDC to ${to.slice(0, 5)}…${to.slice(-4)}${credit ? ` (borrowed ${amt(quote.split.borrow, 7, 4)} on ${poolLabel(pool)})` : ""}`;
    if (!credit) { // enough cash: a normal wallet transfer, no lending involved
      await tx.run(USDC, "transfer", [addr(address), addr(to), nativeToScVal(payment, { type: "i128" })], "pay", note);
      return;
    }
    const ledger = (await server().getLatestLedger()).sequence;
    const intent: CreditPayIntent = {
      borrower: address, recipient: to, pool, debt_asset: USDC, payment_amount: payment, cash_amount: quote.split.cash, borrow_amount: quote.split.borrow,
      max_final_debt: quote.finalDebt + quote.finalDebt / 1000n + 1000n, shock_bps: DEFAULT_STRESS.shockBps, min_stress_hf: DEFAULT_STRESS.minHf, expiry_ledger: ledger + CREDIT_EXPIRY_LEDGERS,
    };
    await tx.run(ROUTERS[letter(pool)], "borrow_and_pay", [creditPayToScVal(intent)], "pay", note, CREDIT_ERRORS);
  }

  function applyScan(r: ScanResult) {
    setScan(false); tx.reset();
    setRecipient(r.to); setLabel(r.label ?? ""); setScanNote(r.note ?? null);
    if (r.amount) setAmountText(r.amount);
    const v = r.vault && cards.find((c) => c.vault === r.vault);
    if (v) { setMethod(v.vault); setTouched(true); }
  }
  const pick = (m: string) => { setMethod(m); setTouched(true); tx.reset(); };
  const to = recipient.trim();
  const toValid = validAddr(to);
  const trustText: Record<Trust, string> = { none: "", checking: "Checking USDC readiness…", ok: "Ready to receive USDC", missing: "Needs a USDC trustline", contract: "Contract wallet, ready for USDC" };
  const trustTone = trust === "ok" || trust === "contract" ? "ok" : trust === "missing" ? "bad" : "";

  const tile = (on: boolean): React.CSSProperties => ({
    display: "flex", alignItems: "center", gap: 12, width: "100%", textAlign: "left", padding: "12px 14px", borderRadius: 18, cursor: "pointer", font: "inherit", color: "inherit",
    background: on ? "rgba(109,90,230,.10)" : "rgba(255,255,255,.55)", border: on ? "2px solid #6d5ae6" : "2px solid transparent", boxShadow: "0 1px 0 rgba(255,255,255,.7) inset",
  });
  const badge: React.CSSProperties = { background: "linear-gradient(135deg,#7a67f0,#5a46d6)", color: "#fff", borderRadius: 10, padding: "6px 9px", fontSize: 11.5, fontWeight: 600, whiteSpace: "nowrap" };

  return (
    <>
      <PageHead title="Pay" sub="Scan a QR or paste an address, pick how you pay, sign once."
        right={<button className="btn btn-sm" onClick={() => setRecv(true)}>Receive / My QR</button>} />
      <div className="app-grid">
        <section className="card">
          <div className="card-head"><h2>Paying to</h2></div>
          {toValid ? (
            <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", borderRadius: 18, background: "rgba(255,255,255,.6)", marginBottom: 10 }}>
              <span aria-hidden style={{ width: 40, height: 40, borderRadius: 14, display: "grid", placeItems: "center", background: "#14121c", color: "#fff", fontWeight: 700 }}>{(label || "R").slice(0, 1).toUpperCase()}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>{label || "Recipient"}</div>
                <div className="mono" style={{ fontSize: 12.5 }}>{short(to)}</div>
              </div>
              {trust !== "none" && <span className={`badge ${trustTone}`}>{trustText[trust]}</span>}
              <button className="btn btn-ghost btn-sm" onClick={() => { setRecipient(""); setLabel(""); tx.reset(); }} disabled={tx.running}>Change</button>
            </div>
          ) : (
            <button className="btn btn-primary wide" onClick={() => setScan(true)} disabled={tx.running}>Scan QR</button>
          )}
          {!toValid && (
            <div className="chips" style={{ margin: "10px 0" }}>
              {CONTACTS.map((c) => <button key={c.addr} className="chip" onClick={() => { setRecipient(c.addr); setLabel(c.name); tx.reset(); }}>{c.name}</button>)}
            </div>
          )}
          <label className="field">
            <span className="field-l">Recipient address</span>
            <span className="field-in"><input className="font-mono !text-[14px]" placeholder="G… or C… address" value={recipient} onChange={(e) => { setRecipient(e.target.value); setLabel(""); tx.reset(); }} disabled={tx.running} /></span>
          </label>

          <div className="card-head" style={{ marginTop: 14 }}><h2>Pay using</h2></div>
          <div style={{ display: "grid", gap: 8, marginBottom: 12 }}>
            <button type="button" style={tile(!onCard)} onClick={() => pick("wallet")} disabled={tx.running}>
              <span style={{ ...badge, background: "#14121c" }}>Wallet</span>
              <span style={{ flex: 1 }}>
                <b>My wallet &amp; credit</b>
                <span className="muted" style={{ display: "block", fontSize: 12.5 }}>
                  {balances ? `${amt(balances.usdc, 7)} USDC cash` : "Reading wallet…"}{quote ? ` · safe borrow room ${amt(quote.eligible, 7)} USDC` : ""}
                </span>
              </span>
            </button>
            {cards.map((c) => (
              <button key={c.vault} type="button" style={tile(method === c.vault)} onClick={() => pick(c.vault)} disabled={tx.running}>
                <span style={badge}>Shared card</span>
                <span style={{ flex: 1 }}>
                  <b>From {short(c.sponsor)}</b>
                  <span className="muted" style={{ display: "block", fontSize: 12.5 }}>Spendable now {amt(c.spendable, 7)} USDC · no collateral needed</span>
                </span>
              </button>
            ))}
            {cardsLoading && <p className="muted" style={{ fontSize: 12.5, margin: 0 }}>Looking for shared cards issued to this wallet…</p>}
            {!cardsLoading && cards.length === 0 && <p className="muted" style={{ fontSize: 12.5, margin: 0 }}>No shared card yet. Someone can issue one to this wallet from the Credit lines page.</p>}
          </div>

          {!onCard && (
            <div className="seg">
              {POOLS.map((p) => <button key={p.id} className={pool === p.id ? "on" : ""} onClick={() => { setPool(p.id); tx.reset(); }} disabled={tx.running}>{p.label}</button>)}
            </div>
          )}
          <AmountField label="Amount to pay" unit="USDC" value={amountText} onChange={(v) => { setAmountText(v); tx.reset(); }}
            max={onCard ? (card ? `${amt(card.spendable, 7)} USDC spendable on this card` : undefined) : balances ? `${amt(balances.usdc, 7)} USDC in wallet` : undefined} disabled={tx.running}
            hint={onCard ? undefined : <label className="consent !my-0"><input type="checkbox" checked={useCash} onChange={(e) => setUseCash(e.target.checked)} /><span>Use my wallet cash first</span></label>} />
          {!onCard && mErr && <div className="alert alert-bad">{mErr}</div>}
          {scanNote && <div className="alert alert-warn">{scanNote}</div>}
          {problems.map((p) => <div key={p} className="alert alert-bad">{p}</div>)}
          <button className="btn btn-accent wide" onClick={submit} disabled={!ready}>
            {tx.running ? "Working…" : (payment ?? 0n) === 0n ? "Enter an amount" : onCard ? "Pay with shared card" : credit ? "Pay with cash + credit" : "Pay with Freighter"}
          </button>
          <TxPanel tx={tx} done="Payment confirmed" />
        </section>

        <aside className="stack">
          {onCard && card && cardQuote ? (
            <section className="card">
              <div className="card-head"><h2>Shared card · from {short(card.sponsor)}</h2></div>
              <Row k="Recipient gets" v={`${amt(payment ?? 0n, 7, 4)} USDC`} strong />
              <Row k="Your collateral" v="None needed" />
              <Row k="Spendable now" v={`${amt(card.spendable, 7, 4)} USDC`} />
              <Row k="Left on your line after" v={`${amt(cardQuote.remaining > (payment ?? 0n) ? cardQuote.remaining - (payment ?? 0n) : 0n, 7, 4)} USDC`} />
              <div className="mini-l mt-3">Sponsor vault health after a {Number(lineStress(card.line, card.vs.config).shockBps) / 100}% price drop (floor {hfText(lineStress(card.line, card.vs.config).minHf)})</div>
              <HfBadge hf={cardQuote.stressedAfter} />
              <p className="muted" style={{ fontSize: 12.5 }}>An estimate. The contract re-checks your line, prices, the vault's health and your signed debt cap, and reverts with nothing changed if any check fails. You pay only the small network fee in XLM.</p>
              <Details title="Advanced details">
                <p className="mono">Vault {card.vault}</p>
                <p className="mono">Pool {card.vs.config.pool}</p>
              </Details>
            </section>
          ) : (
            <section className="card">
              <div className="card-head"><h2>Quote · {poolLabel(pool)}</h2></div>
              {!quote ? <div className="empty">{mErr ? "Could not read the pool." : "Reading live prices…"}</div> : (
                <>
                  <Row k="Recipient gets" v={`${amt(payment ?? 0n, 7, 4)} USDC`} strong />
                  <Row k="From your wallet" v={`${amt(quote.split.cash, 7, 4)} USDC`} />
                  <Row k="Borrowed" v={`${amt(quote.split.borrow, 7, 4)} USDC`} />
                  {credit ? (
                    <>
                      <div className="mini-l mt-3">Health after a {Number(DEFAULT_STRESS.shockBps) / 100}% price drop (minimum {hfText(DEFAULT_STRESS.minHf)})</div>
                      <HfBadge hf={quote.stressedAfter} />
                      <Row k="Health after" v={hfText(quote.hfAfter)} />
                      <Row k="Total debt after" v={`${amt(quote.finalDebt, 7, 4)} USDC`} />
                      <Row k="Safe borrow limit" v={`${amt(quote.eligible, 7, 4)} USDC`} />
                    </>
                  ) : (payment ?? 0n) > 0n && <p className="muted mt-3 text-sm">Your wallet covers this. It is sent as a normal transfer, with no borrowing.</p>}
                  <Details title="Advanced details">
                    {credit && <p className="mono">Router {ROUTERS[letter(pool)]}</p>}
                    <p className="mono">Pool {pool}</p>
                    <p className="muted text-[13px]">{credit ? "One transaction, one signature: Blend Borrow to your wallet, then your wallet pays the recipient. The router never holds funds and needs no approval. The contract re-checks fresh prices, your debt cap and the price-drop limit, and reverts everything if any fails." : "A plain USDC transfer from your wallet."}</p>
                  </Details>
                </>
              )}
            </section>
          )}
        </aside>
      </div>
      {scan && <ScanModal onResult={applyScan} onClose={() => setScan(false)} />}
      {recv && address && <ReceiveModal address={address} onClose={() => setRecv(false)} />}
    </>
  );
}
