"use client";
// The four ways to fund a payment, shared by every destination tab:
// V2 my wallet and credit, V3 shared card, V4 gasless private card, V5 streaming salary.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { nativeToScVal } from "@stellar/stellar-sdk";
import deploy from "../../../../cli/testnet.json";
import { CREDIT_EXPIRY_LEDGERS, DEFAULT_STRESS, creditPayToScVal, quotePay, readMarket, readRisk, type CreditPayIntent, type Market, type Risk } from "../../../../../sdk/credit";
import { poolCapText } from "../../../../../sdk/blend";
import {
  DELEGATE_ERRORS, effectiveLimit, findVaultsFor, lineStatus, lineStress, quoteDelegatedSpend, readLine, readVaultState, spendCall, spendInput, vaultCapacity, vaultIsPinned,
  type VaultLine, type VaultState,
} from "../../../../../sdk/delegate";
import { STREAM_ERRORS, drawCall, drawInput, readStreamConfig, readStreamQuote, type StreamQuote } from "../../../../../sdk/streaming";
import { NET, addr, server } from "../../../../../sdk/positions";
import { CREDIT_ERRORS } from "../../../../../sdk/tx";
import type { CardFile } from "../../../../../sdk/card";
import { POOLS, POOL_B, USDC, XLM, addActivity, poolLabel, useApp } from "../../../lib/app-context";
import { short, walletName } from "../../../lib/wallet";
import { getList, getSaved, openCard } from "../../../lib/saved";
import { CARD_KEY, localCard, persistCard } from "../../../lib/zk-card";
import { HfBadge, Row, amt, hfText, useTx } from "../../../lib/ui";
import type { SourceRail } from "../../../lib/payout";

const ROUTERS = deploy.credit.routers as Record<string, string>;
const letter = (pool: string) => (pool === deploy.pools.A ? "A" : "B");

interface SharedCard { vault: string; vs: VaultState; line: VaultLine; sponsor: string; spendable: bigint }
interface Stream { vault: string; q: StreamQuote; sponsor: string; pool: string; minHf: bigint; shockBps: bigint; spendable: bigint }
interface VaultView { risk: Risk; market: Market }

/** Every active DelegatedCreditVault line issued to this wallet: on-chain events, remembered vaults and an optional ?vault= link. */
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
      const extra = [...(await getList(address, "vaults", `switch:spendvaults:${address}`)), ...(wanted ? [wanted] : [])].filter((v) => !found.includes(v));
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

/** Salary streams for this wallet: the pinned demo vault, vaults that registered this employee, and a ?stream= link. */
function useStreams(address: string, wanted: string | null, tick: number) {
  const [streams, setStreams] = useState<Stream[]>([]);
  useEffect(() => {
    if (!address) return;
    let live = true;
    (async () => {
      const saved = await fetch(`/api/business/streams?employee=${address}`).then((r) => (r.ok ? r.json() : null)).then((j) => (j?.items ?? []).map((x: { vault_id: string }) => x.vault_id), () => []);
      const out: Stream[] = [];
      await Promise.all([...new Set<string>([deploy.streaming.vault, ...saved, ...(wanted ? [wanted] : [])])].map(async (vault) => {
        try {
          const [q, c] = await Promise.all([readStreamQuote(vault, address), readStreamConfig(vault)]);
          if (!q.line.active) return;
          const spendable = q.availableNow < q.vaultSafeCapacity ? q.availableNow : q.vaultSafeCapacity;
          out.push({ vault, q, sponsor: c.sponsor, pool: c.pool, minHf: c.vault_min_stress_hf, shockBps: c.shock_bps, spendable });
        } catch { /* no stream for this wallet on that vault */ }
      }));
      if (live) setStreams(out.sort((a, b) => (b.spendable > a.spendable ? 1 : -1)));
    })();
    return () => { live = false; };
  }, [address, wanted, tick]);
  return streams;
}

/** Position and prices of a credit vault, for the health estimate of a vault-funded payment. */
function useVaultView(vault: string | null, pool: string, tick: number) {
  const [view, setView] = useState<VaultView | null>(null);
  useEffect(() => {
    let live = true;
    setView(null);
    if (vault) Promise.all([readRisk(pool, vault), readMarket(pool, XLM, USDC)]).then(([risk, market]) => live && setView({ risk, market })).catch(() => {});
    return () => { live = false; };
  }, [vault, pool, tick]);
  return view;
}

export interface PayMeta { note: string; merchant: string; category: string; invoiceId: string; /** ciphertext whose SHA-256 a salary draw commits on chain */ envelope?: string }
export interface Paid { hash: string; rail: SourceRail; /** the hash committed on chain, when the source commits one */ memoHash?: string }

export function useSources(recipient: string, amount: bigint | null, after?: () => void) {
  const { address, risk, balances, load } = useApp();
  const [pool, setPool] = useState<string>(POOL_B);
  const [useCash, setUseCash] = useState(true);
  const [method, setMethod] = useState("wallet"); // "wallet" | "card:C…" | "zk" | "stream:C…"
  const [touched, setTouched] = useState(false);
  const [wanted, setWanted] = useState<{ vault: string | null; stream: string | null; card: boolean }>({ vault: null, stream: null, card: false });
  const [tick, setTick] = useState(0);
  const [market, setMarket] = useState<Market | null>(null);
  const [mErr, setMErr] = useState<string | null>(null);
  const tx = useTx(address, async () => { await load(); setTick((t) => t + 1); after?.(); });
  const { cards, loading: cardsLoading } = useSharedCards(address, wanted.vault, tick);
  const streams = useStreams(address, wanted.stream, tick);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setWanted({ vault: q.get("vault"), stream: q.get("stream"), card: q.get("method") === "card" });
  }, []);
  useEffect(() => {
    let live = true;
    setMarket(null); setMErr(null);
    readMarket(pool, XLM, USDC).then((m) => live && setMarket(m)).catch((e) => live && setMErr((e as Error).message.split("\n")[0]));
    return () => { live = false; };
  }, [pool, tick]);

  // Selection: a link wins, then a wallet with no funds of its own gets the card or stream it has, otherwise the wallet.
  const hasOwnFunds = !!balances && (balances.usdc > 0n || [risk.a, risk.b].some((r) => r?.lines.some((l) => l.collateral > 0n)));
  useEffect(() => {
    if (touched || cardsLoading) return;
    const byLink = wanted.vault ? cards.find((c) => c.vault === wanted.vault) : undefined;
    if (cards.length && (byLink || wanted.card)) setMethod(`card:${(byLink ?? cards[0]).vault}`);
    else if (wanted.stream && streams.some((s) => s.vault === wanted.stream)) setMethod(`stream:${wanted.stream}`);
    else if (balances && !hasOwnFunds) setMethod(cards.length ? `card:${cards[0].vault}` : streams.length ? `stream:${streams[0].vault}` : "wallet");
  }, [cards, cardsLoading, streams, wanted, touched, balances, hasOwnFunds]);

  const card = cards.find((c) => method === `card:${c.vault}`) ?? null;
  const stream = streams.find((s) => method === `stream:${s.vault}`) ?? null;
  const isZk = method === "zk";
  const pay = amount ?? 0n;

  // ---------- V4 private card ----------
  const [zk, setZk] = useState<CardFile | null>(null);
  const [sealed, setSealed] = useState("");
  const [zkRoom, setZkRoom] = useState<{ spendable: bigint; status: string } | null>(null);
  const [zkLog, setZkLog] = useState<string | null>(null);
  const [zkBusy, setZkBusy] = useState(false), [zkErr, setZkErr] = useState<string | null>(null);
  useEffect(() => {
    if (!address) return;
    const local = localCard();
    setZk(local); setSealed("");
    if (!local) getSaved(address, "card", CARD_KEY).then((s) => setSealed(s ?? ""));
  }, [address]);
  const agentEnv = useCallback((c: CardFile, payee: string, max: bigint) => {
    let current = c;
    return {
      vaultId: deploy.private.vault, pool: deploy.pools.B, debtAsset: USDC, networkPassphrase: NET.passphrase, server: server(),
      relayUrl: "/api/relay", artifacts: { wasm: "/zk/private_spend.wasm", zkey: "/zk/private_spend.zkey" },
      policy: { allowedMerchants: [payee], maxSingleTx: max, burstMax: 3, burstWindowSec: 600, minMarginBps: 0 },
      loadCard: async () => current,
      saveCard: async (next: CardFile) => { current = next; setZk(next); await persistCard(address, next).catch(() => {}); },
      log: setZkLog,
    };
  }, [address]);
  useEffect(() => {
    let live = true;
    setZkRoom(null);
    if (isZk && zk) import("../../../../../sdk/agent").then(({ checkBudget }) => checkBudget(agentEnv(zk, "", 0n)))
      .then((b) => live && setZkRoom({ spendable: b.effectiveSpendable, status: b.cardStatus })).catch((e) => live && setZkErr((e as Error).message.split("\n")[0]));
    return () => { live = false; };
  }, [isZk, zk?.state?.spent, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const openSaved = async () => {
    try { setZk(JSON.parse(await openCard(address, sealed)) as CardFile); }
    catch (e) { setZkErr((e as Error).message.split("\n")[0] || "That saved card could not be opened with this wallet."); }
  };

  // ---------- quotes ----------
  const rk = pool === deploy.pools.A ? risk.a : risk.b;
  const quote = useMemo(() => (market && rk && balances && amount !== null ? quotePay(amount, balances.usdc, rk.lines, market, DEFAULT_STRESS, useCash) : null), [market, rk, balances, amount, useCash]);
  const cardQuote = useMemo(() => (card ? quoteDelegatedSpend(pay, card.vs, card.line, recipient) : null), [card, pay, recipient]);
  const vaultView = useVaultView(isZk ? deploy.private.vault : stream?.vault ?? null, isZk ? deploy.pools.B : stream?.pool ?? POOL_B, tick);
  const stressAfter = vaultView && pay > 0n ? quotePay(pay, 0n, vaultView.risk.lines, vaultView.market,
    stream ? { shockBps: stream.shockBps, minHf: stream.minHf } : DEFAULT_STRESS, false).stressedAfter : null;

  const problems: string[] = [];
  if (method === "wallet" && quote && !quote.ok && pay > 0n) {
    if (quote.reasons.some((r) => r.startsWith("needs"))) problems.push(`You would borrow ${amt(quote.split.borrow, 7, 4)} USDC but the safe limit is ${amt(quote.eligible, 7, 4)} USDC`);
    problems.push(...quote.reasons.filter((r) => !r.startsWith("needs")));
  }
  if (card && cardQuote && pay > 0n) problems.push(...cardQuote.blocks.filter((b) => b.code !== "amount").map((b) => b.text));
  if (isZk && zkRoom && zkRoom.status !== "active") problems.push(`This private card is ${zkRoom.status}.`);
  else if (isZk && zkRoom && pay > zkRoom.spendable) problems.push(`The private card can spend ${amt(zkRoom.spendable, 7, 4)} USDC now.`);
  if (stream && pay > stream.spendable) problems.push(pay > stream.q.availableNow
    ? `Only ${amt(stream.q.availableNow, 7, 4)} USDC of your salary has been earned and not drawn yet.`
    : "The sponsor's vault cannot safely lend that much right now.");

  const fundsOk = method === "wallet" ? !!quote?.ok : card ? !!cardQuote?.ok : isZk ? zkRoom?.status === "active" && pay <= zkRoom.spendable : !!stream && pay <= stream.spendable;
  const running = tx.running || zkBusy;
  const ready = fundsOk && problems.length === 0 && recipient !== "" && pay > 0n && !running;
  const credit = method === "wallet" && quote?.split.route === "credit";
  const buttonText = running ? "Working…" : card ? "Pay with shared card" : isZk ? "Prove and pay (no XLM)" : stream ? "Draw from my salary and pay" : credit ? "Pay with cash + credit" : `Pay with ${walletName(address)}`;

  /** Sends the payment from the selected source. null when nothing was sent. */
  async function execute(meta: PayMeta): Promise<Paid | null> {
    if (!ready) return null;
    const done = (r: { status: string; hash: string } | null | undefined, rail: SourceRail, memoHash?: string): Paid | null => (r?.status === "confirmed" ? { hash: r.hash, rail, memoHash } : null);
    if (card && cardQuote) { // the sponsor's vault lends, this wallet signs once and needs no collateral
      const ledger = (await server().getLatestLedger()).sequence;
      const c = spendCall(card.vault, spendInput(address, recipient, cardQuote, ledger));
      return done(await tx.run(c.contract, c.fn, c.args, "pay", meta.note, DELEGATE_ERRORS), "V3_CARD");
    }
    if (stream) {
      const input = await drawInput(stream.vault, address, recipient, pay, meta.envelope ?? meta.note);
      const c = drawCall(stream.vault, input);
      return done(await tx.run(c.contract, c.fn, c.args, "pay", meta.note, STREAM_ERRORS), "V5_STREAM", Buffer.from(input.memoHash).toString("hex"));
    }
    if (isZk && zk) {
      setZkBusy(true); setZkErr(null); tx.reset();
      try {
        setZkLog("Loading the prover (about 13 MB the first time)…");
        const { zkPay } = await import("../../../../../sdk/agent");
        const r = await zkPay(agentEnv(zk, recipient, BigInt(zk.limit)), { recipient, amount: pay, expectedRevenue: pay * 2n, merchantName: meta.merchant, category: meta.category, invoiceId: meta.invoiceId });
        if (!r.ok) { setZkErr(`Stopped at ${r.stage}: ${r.error}`); setZkLog(null); return null; }
        addActivity(address, { hash: r.transaction, kind: "pay", at: Date.now(), note: meta.note });
        setZkLog("Paid and verified on chain."); setTick((t) => t + 1); await load(); after?.();
        return { hash: r.transaction, rail: "V4_ZK", memoHash: r.memoHash };
      } catch (e) { setZkErr((e as Error).message.split("\n")[0]); setZkLog(null); return null; } finally { setZkBusy(false); }
    }
    if (!quote) return null;
    if (!credit) return done(await tx.run(USDC, "transfer", [addr(address), addr(recipient), nativeToScVal(pay, { type: "i128" })], "pay", meta.note), "V2_CREDIT"); // cash: a normal transfer
    const ledger = (await server().getLatestLedger()).sequence;
    const intent: CreditPayIntent = {
      borrower: address, recipient, pool, debt_asset: USDC, payment_amount: pay, cash_amount: quote.split.cash, borrow_amount: quote.split.borrow,
      max_final_debt: quote.finalDebt + quote.finalDebt / 1000n + 1000n, shock_bps: DEFAULT_STRESS.shockBps, min_stress_hf: DEFAULT_STRESS.minHf, expiry_ledger: ledger + CREDIT_EXPIRY_LEDGERS,
    };
    return done(await tx.run(ROUTERS[letter(pool)], "borrow_and_pay", [creditPayToScVal(intent)], "pay", meta.note, CREDIT_ERRORS), "V2_CREDIT");
  }

  const pick = (m: string) => { setMethod(m); setTouched(true); setZkErr(null); setZkLog(null); tx.reset(); };
  const badge = (text: string) => <span style={{ background: "linear-gradient(135deg,#7a67f0,#5a46d6)", color: "#fff", borderRadius: 10, padding: "6px 9px", fontSize: 11.5, fontWeight: 600, whiteSpace: "nowrap" }}>{text}</span>;
  const tile = (id: string, tag: string, title: string, sub: string) => (
    <button key={id} type="button" className={`pay-tile${method === id ? " on" : ""}`} onClick={() => pick(id)} disabled={running}>
      {badge(tag)}<span style={{ flex: 1 }}><b>{title}</b><span className="muted" style={{ display: "block", fontSize: 12.5 }}>{sub}</span></span>
    </button>
  );
  const note = (children: ReactNode) => <p className="muted" style={{ fontSize: 12.5, margin: 0 }}>{children}</p>;

  const picker = (
    <>
      <div className="card-head" style={{ marginTop: 14 }}><h2>Pay using</h2></div>
      <div style={{ display: "grid", gap: 8, marginBottom: 12 }}>
        {tile("wallet", "V2", "My wallet & credit", balances ? `${amt(balances.usdc, 7)} USDC cash${quote ? ` · safe borrow room ${amt(quote.eligible, 7)} USDC` : ""}` : "Reading wallet…")}
        {cards.map((c) => tile(`card:${c.vault}`, "V3", `Shared card from ${short(c.sponsor)}`, `Spendable now ${amt(c.spendable, 7)} USDC · no collateral needed`))}
        {!cards.length && note(cardsLoading ? "V3 · Looking for shared cards issued to this wallet…" : "V3 · No shared card yet. A sponsor can issue one from Credit lines.")}
        {zk ? tile("zk", "V4", `Gasless ZK card “${zk.nickname}”`, `${amt(BigInt(zk.limit) - BigInt(zk.state?.spent ?? "0"), 7)} USDC left on the card · private, no XLM`)
          : sealed ? <button type="button" className="pay-tile" onClick={openSaved}>{badge("V4")}<span style={{ flex: 1 }}><b>Gasless ZK card</b><span className="muted" style={{ display: "block", fontSize: 12.5 }}>Open your saved card with your wallet</span></span></button>
          : note(<>V4 · No private card here. Add one on <Link href="/app/private">Private cards</Link>.</>)}
        {streams.map((s) => tile(`stream:${s.vault}`, "V5", `Salary stream from ${short(s.sponsor)}`, `Earned and unspent ${amt(s.q.availableNow, 7)} USDC`))}
        {!streams.length && note("V5 · No salary stream for this wallet yet.")}
      </div>
      {method === "wallet" && (
        <>
          <div className="seg">{POOLS.map((p) => <button key={p.id} type="button" className={pool === p.id ? "on" : ""} onClick={() => { setPool(p.id); tx.reset(); }} disabled={running}>{p.label}</button>)}</div>
          <label className="consent"><input type="checkbox" checked={useCash} onChange={(e) => setUseCash(e.target.checked)} /><span>Use my wallet cash first</span></label>
        </>
      )}
    </>
  );

  const messages = (
    <>
      {method === "wallet" && mErr && <div className="alert alert-bad">{mErr}</div>}
      {credit && quote?.cappedByPool && <div className="alert alert-warn">{poolCapText(poolLabel(pool), poolLabel(POOLS.find((p) => p.id !== pool)!.id))}</div>}
      {zkErr && isZk && <div className="alert alert-bad">{zkErr}</div>}
      {zkLog && isZk && <div className="alert alert-warn">{zkLog}</div>}
      {problems.map((p) => <div key={p} className="alert alert-bad">{p}</div>)}
    </>
  );

  const stress = card ? lineStress(card.line, card.vs.config) : stream ? { shockBps: stream.shockBps, minHf: stream.minHf } : DEFAULT_STRESS;
  const summary = (
    <section className="card">
      <div className="card-head"><h2>{card ? "Shared card (V3)" : isZk ? "Private ZK card (V4)" : stream ? "Salary stream (V5)" : `Quote · ${poolLabel(pool)}`}</h2></div>
      <Row k="Recipient gets" v={`${amt(pay, 7, 4)} USDC`} strong />
      {method === "wallet" && (!quote ? <div className="empty">{mErr ? "Could not read the pool." : "Reading live prices…"}</div> : (
        <>
          <Row k="From your wallet" v={`${amt(quote.split.cash, 7, 4)} USDC`} />
          <Row k="Borrowed" v={`${amt(quote.split.borrow, 7, 4)} USDC`} />
          {credit && <><Row k="Total debt after" v={`${amt(quote.finalDebt, 7, 4)} USDC`} /><Row k="Safe borrow limit" v={`${amt(quote.eligible, 7, 4)} USDC`} /></>}
        </>
      ))}
      {card && cardQuote && <><Row k="Your collateral" v="None needed" /><Row k="Spendable now" v={`${amt(card.spendable, 7, 4)} USDC`} /></>}
      {isZk && <><Row k="Your XLM needed" v="None" /><Row k="Spendable now" v={zkRoom ? `${amt(zkRoom.spendable, 7, 4)} USDC` : "Reading…"} /></>}
      {stream && <><Row k="Earned so far" v={`${amt(stream.q.vestedNow, 7, 4)} USDC`} /><Row k="Already drawn" v={`${amt(stream.q.line.drawn, 7, 4)} USDC`} /><Row k="Available now" v={`${amt(stream.q.availableNow, 7, 4)} USDC`} /></>}
      {(credit || card || (pay > 0n && (isZk || stream))) && (
        <>
          <div className="mini-l mt-3">{method === "wallet" ? "Your" : "Sponsor vault"} health after a {Number(stress.shockBps) / 100}% price drop (floor {hfText(stress.minHf)})</div>
          <HfBadge hf={method === "wallet" ? quote?.stressedAfter ?? null : card ? cardQuote?.stressedAfter ?? null : stressAfter} />
        </>
      )}
      <p className="muted" style={{ fontSize: 12.5 }}>An estimate. The contract re-checks limits, prices and health when you sign, and reverts with nothing changed if any check fails.</p>
    </section>
  );

  return { picker, messages, summary, ready, running, tx, zkLog, buttonText, execute, method };
}
