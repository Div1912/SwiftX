"use client";
// The two fiat destinations: a local bank QR (Gaian rail) and INR to UPI or a bank account. Both pay USDC to the
// Testnet settlement wallet; the server checks that payment on chain and returns a receipt. No fiat moves on Testnet.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import deploy from "../../../../cli/testnet.json";
import { encryptMemo, sha256Hex, toB64 } from "../../../../../sdk/memo";
import { SAMPLE_QRS, parseEmv, type LocalQr } from "../../../lib/emvco";
import { GAIAN_NOTICE, INR_MAX, INR_MIN, INR_NOTICE, beneficiaryProblem, toMinor, type Beneficiary } from "../../../lib/payout";
import { download, textPdf } from "../../../lib/pdf";
import { useApp } from "../../../lib/app-context";
import { AmountField, Row, TxPanel, amt } from "../../../lib/ui";
import { useSources, type Paid } from "./sources";

export interface Quote { quoteId: string; usdcAmount: string; fxRate: string; anchorAddress: string; expiresAt: string; destinationMask: string; rateSource?: string }
export interface Receipt {
  quote_id: string; rail_type: string; fiat_currency: string; fiat_amount: string; fx_rate: string; usdc_amount: string; destination_mask: string;
  source_rail: string | null; tx_hash: string | null; status: string; payout_ref: string | null; created_at: string;
}
const explorer = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`;

async function api<T>(path: string, body: object): Promise<T> {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? "The server refused the request.");
  return j;
}

export function receiptPdf(r: Receipt) {
  download(`switch-receipt-${r.payout_ref}.pdf`, textPdf("SWITCH payout receipt (Stellar Testnet)", [
    `Reference:        ${r.payout_ref}`, `Status:           ${r.status}`, `Date:             ${new Date(r.created_at).toISOString()}`,
    `Paid to:          ${r.destination_mask}`, `Fiat amount:      ${r.fiat_currency} ${r.fiat_amount}`, `Rate:             1 USDC = ${r.fiat_currency} ${r.fx_rate}`,
    `USDC paid:        ${r.usdc_amount}`, `Funded by:        ${r.source_rail}`, `Transaction:      ${r.tx_hash}`, `Explorer:         ${explorer(r.tx_hash ?? "")}`, "",
    r.rail_type === "GAIAN_QR" ? GAIAN_NOTICE : INR_NOTICE,
  ]));
}

const usdcStroops = (q: Quote | null) => (q ? BigInt(q.usdcAmount) : 0n);

/** Quote countdown, funding source, payment and receipt: the same for both fiat rails. */
export function Checkout({ quote, endpoint, beneficiary, merchant, category, notice, onReset, form, onSettled }: {
  quote: Quote | null; endpoint: string; beneficiary: string; merchant: string; category: string; notice: string; onReset: () => void; form: ReactNode;
  onSettled?: (r: Receipt) => void;
}) {
  const { address } = useApp();
  const [left, setLeft] = useState(0);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [paid, setPaid] = useState<{ paid: Paid; claim: object } | null>(null); // sent on chain, waiting to be claimed
  const [err, setErr] = useState<string | null>(null), [claiming, setClaiming] = useState(false);
  const [history, setHistory] = useState<Receipt[]>([]);
  const src = useSources(quote?.anchorAddress ?? "", quote ? usdcStroops(quote) : 0n);

  const loadHistory = useCallback(() => { if (address) fetch(`/api/cashout/confirm?payer=${address}`).then((r) => (r.ok ? r.json() : null)).then((j) => setHistory(j?.items ?? []), () => {}); }, [address]);
  useEffect(loadHistory, [loadHistory]);
  useEffect(() => {
    setReceipt(null); setPaid(null); setErr(null);
    if (!quote) return;
    const tick = () => setLeft(Math.max(0, Math.round((Date.parse(quote.expiresAt) - Date.now()) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [quote]);

  async function claim(p: { paid: Paid; claim: object }) {
    setClaiming(true); setErr(null);
    try { const r = await api<Receipt>(endpoint, p.claim); setReceipt(r); setPaid(null); loadHistory(); onSettled?.(r); }
    catch (e) { setErr((e as Error).message); }
    finally { setClaiming(false); }
  }
  async function pay() {
    if (!quote || !src.ready || left < 20) return;
    setErr(null);
    // The destination is encrypted to the payout partner's key in this browser; only ciphertext and its hash leave it.
    const sealed = await encryptMemo(deploy.cashout.viewPublicKey, quote.quoteId, { merchantName: merchant, category, invoiceId: quote.quoteId, cardNickname: src.method.split(":")[0], notes: beneficiary, timestamp: new Date().toISOString() });
    const envelope = new TextDecoder().decode(sealed.envelope);
    const done = await src.execute({ note: `Paid ${amt(BigInt(quote.usdcAmount), 7, 4)} USDC for ${quote.destinationMask}`, merchant, category, invoiceId: quote.quoteId, envelope });
    if (!done) return;
    const p = { paid: done, claim: { quoteId: quote.quoteId, txHash: done.hash, memoHash: done.memoHash ?? (await sha256Hex(sealed.envelope)), encryptedBeneficiary: toB64(sealed.envelope) } };
    setPaid(p);
    await claim(p);
  }

  const settled = receipt?.quote_id === quote?.quoteId ? receipt : null;
  return (
    <div className="app-grid">
      <section className="card">
        {form}
        {quote && !settled && (
          <>
            <div className="card-head" style={{ marginTop: 14 }}><h2>Locked quote</h2><span className={`badge ${left < 20 ? "bad" : "ok"}`}>{left > 0 ? `${left}s left` : "Expired"}</span></div>
            <Row k="To" v={quote.destinationMask} />
            <Row k="You pay" v={`${amt(BigInt(quote.usdcAmount), 7, 7)} USDC`} strong />
            <Row k="Rate" v={`1 USDC = ${quote.fxRate}`} />
            {!paid && src.picker}
            {!paid && src.messages}
            {!paid && <button className="btn btn-accent wide" onClick={pay} disabled={!src.ready || left < 20}>{left < 20 ? "Quote expired: get a new one" : src.buttonText}</button>}
            <TxPanel tx={src.tx} done="Payment confirmed" />
          </>
        )}
        {claiming && <div className="alert alert-warn">Checking the payment on chain…</div>}
        {err && <div className="alert alert-bad">{err}{paid && <> Your payment is on chain (<a href={explorer(paid.paid.hash)} target="_blank" rel="noreferrer">view</a>). <button className="btn btn-ghost btn-sm" onClick={() => claim(paid)}>Check again</button></>}</div>}
        {settled && (
          <div className="alert alert-ok">
            <b>Settled (Testnet sandbox)</b>
            <Row k="Reference" v={settled.payout_ref} />
            <Row k="Paid to" v={settled.destination_mask} />
            <Row k="Amount" v={`${settled.fiat_currency} ${settled.fiat_amount}`} />
            <Row k="USDC" v={settled.usdc_amount} />
            <a href={explorer(settled.tx_hash ?? "")} target="_blank" rel="noreferrer">View on Stellar Expert ↗</a>
            <div className="chips" style={{ marginTop: 8 }}>
              <button className="btn btn-sm" onClick={() => receiptPdf(settled)}>Download receipt (PDF)</button>
              <button className="btn btn-ghost btn-sm" onClick={onReset}>New payment</button>
            </div>
          </div>
        )}
        <p className="muted" style={{ fontSize: 12.5 }}>{notice} {quote?.rateSource === "gaian" ? "Indicative rate from the Gaian sandbox." : <><a href="https://www.exchangerate-api.com" target="_blank" rel="noreferrer">Rates by Exchange Rate API</a>.</>}</p>
      </section>
      <aside className="stack">
        {quote && !settled && src.summary}
        <section className="card">
          <div className="card-head"><h2>Your payouts</h2></div>
          {!history.length && <div className="empty">No settled payouts yet.</div>}
          {history.slice(0, 8).map((r) => (
            <div key={r.quote_id} className="kvrow">
              <span>{r.destination_mask}<br /><span className="muted" style={{ fontSize: 12 }}>{r.payout_ref}</span></span>
              <b className="num">{r.fiat_currency} {r.fiat_amount}<br /><button className="btn btn-ghost btn-sm" onClick={() => receiptPdf(r)}>PDF</button></b>
            </div>
          ))}
        </section>
      </aside>
    </div>
  );
}

export function BankQrTab({ payload, setPayload, onScan }: { payload: string; setPayload: (p: string) => void; onScan: () => void }) {
  const { address } = useApp();
  const [info, setInfo] = useState<(LocalQr & { mode: string }) | null>(null);
  const [fiat, setFiat] = useState(""), [quote, setQuote] = useState<Quote | null>(null);
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => {
    setInfo(null); setQuote(null); setErr(null); setFiat("");
    if (!payload.trim()) return;
    const local = parseEmv(payload);
    if (typeof local === "string") { setErr(local); return; }
    let live = true;
    api<LocalQr & { mode: string }>("/api/gaian/parse-qr", { qrPayload: payload }).then((q) => { if (live) { setInfo(q); setFiat(q.fixedAmount ?? ""); } }, (e) => live && setErr((e as Error).message));
    return () => { live = false; };
  }, [payload]);

  async function getQuote() {
    if (!info) return;
    setBusy(true); setErr(null);
    try { setQuote(await api<Quote>("/api/gaian/quote", { qrPayload: payload, fiatAmount: fiat, currency: info.currency, payerAddress: address })); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  }

  const form = (
    <>
      <div className="card-head"><h2>Local bank QR</h2>{info && <span className="badge">{info.mode === "LIVE" ? "Gaian live parse" : "Sandbox"}</span>}</div>
      <button className="btn btn-primary wide" onClick={onScan}>Scan or upload QR</button>
      <div className="chips" style={{ margin: "10px 0" }}>{SAMPLE_QRS.map((s) => <button key={s.label} className="chip" onClick={() => setPayload(s.payload)}>{s.label}</button>)}</div>
      <label className="field"><span className="field-l">Or paste the QR text</span><span className="field-in"><input value={payload} placeholder="000201…" onChange={(e) => setPayload(e.target.value.trim())} /></span></label>
      {info && (
        <>
          <Row k="Merchant" v={info.accountName} strong />
          <Row k="Network" v={`${info.network} · ${info.currency}`} />
          <Row k="Bank" v={info.bankName} />
          <Row k="Account" v={info.accountMasked} />
          <AmountField label={info.fixedAmount ? "Amount (set by the QR)" : "Amount to pay"} unit={info.currency} value={fiat} onChange={(v) => { setFiat(v); setQuote(null); }} disabled={!!info.fixedAmount || busy} />
          {!quote && <button className="btn btn-primary wide" onClick={getQuote} disabled={busy || toMinor(fiat) === null}>{busy ? "Quoting…" : "Get quote"}</button>}
          {quote && <button className="btn btn-ghost btn-sm" onClick={getQuote} disabled={busy}>Refresh quote</button>}
        </>
      )}
      {err && <div className="alert alert-bad">{err}</div>}
    </>
  );
  return <Checkout quote={quote} endpoint="/api/gaian/order" beneficiary={payload} merchant={info?.accountName ?? "Bank QR"} category="Bank QR" notice={GAIAN_NOTICE} onReset={() => setPayload("")} form={form} />;
}

export function CashOutTab() {
  const { address } = useApp();
  const [method, setMethod] = useState<"UPI" | "BANK">("UPI");
  const [upiId, setUpiId] = useState(""), [account, setAccount] = useState(""), [ifsc, setIfsc] = useState(""), [holderName, setHolder] = useState("");
  const [inr, setInr] = useState(""), [quote, setQuote] = useState<Quote | null>(null);
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const who: Beneficiary = method === "UPI" ? { method, upiId: upiId.trim() } : { method, account: account.trim(), ifsc: ifsc.trim().toUpperCase(), holderName: holderName.trim() };
  const problem = beneficiaryProblem(who), minor = toMinor(inr);
  const amountOk = minor !== null && minor >= INR_MIN && minor <= INR_MAX;
  const typed = method === "UPI" ? upiId : account + ifsc + holderName;

  async function getQuote() {
    setBusy(true); setErr(null);
    try { setQuote(await api<Quote>("/api/cashout/quote", { beneficiary: who, inrAmount: inr, payerAddress: address })); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  }
  const change = (set: (v: string) => void) => (v: string) => { set(v); setQuote(null); setErr(null); };
  const input = (label: string, value: string, set: (v: string) => void, placeholder: string) => (
    <label className="field"><span className="field-l">{label}</span><span className="field-in"><input value={value} placeholder={placeholder} autoComplete="off" onChange={(e) => change(set)(e.target.value)} /></span></label>
  );

  const form = (
    <>
      <div className="card-head"><h2>Cash out to INR</h2><span className="badge">Sandbox payout</span></div>
      <div className="seg">
        <button type="button" className={method === "UPI" ? "on" : ""} onClick={() => { setMethod("UPI"); setQuote(null); }}>UPI</button>
        <button type="button" className={method === "BANK" ? "on" : ""} onClick={() => { setMethod("BANK"); setQuote(null); }}>Bank (IMPS)</button>
      </div>
      {method === "UPI" ? input("UPI ID", upiId, setUpiId, "name@bank") : (
        <>
          {input("Account number", account, setAccount, "9 to 18 digits")}
          {input("IFSC", ifsc, setIfsc, "HDFC0001234")}
          {input("Account holder", holderName, setHolder, "Name as in the bank")}
        </>
      )}
      <AmountField label="Amount" unit="INR" value={inr} onChange={change(setInr)} hint="₹100 to ₹2,00,000" />
      {typed && problem && <div className="alert alert-bad">{problem}</div>}
      {inr && !amountOk && <div className="alert alert-bad">Amount must be between ₹100 and ₹2,00,000.</div>}
      {!quote && <button className="btn btn-primary wide" onClick={getQuote} disabled={busy || !!problem || !amountOk}>{busy ? "Quoting…" : "Get quote"}</button>}
      {quote && <button className="btn btn-ghost btn-sm" onClick={getQuote} disabled={busy}>Refresh quote</button>}
      {err && <div className="alert alert-bad">{err}</div>}
    </>
  );
  return <Checkout quote={quote} endpoint="/api/cashout/confirm" beneficiary={JSON.stringify(who)} merchant={method === "UPI" ? "UPI payout" : "Bank payout"} category="INR cash-out" notice={INR_NOTICE} onReset={() => { setQuote(null); setInr(""); }} form={form} />;
}
