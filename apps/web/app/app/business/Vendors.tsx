"use client";
// Payables tab: approved vendors and invoice-to-pay. Details are encrypted in this browser with the sponsor's view key; the
// server keeps ciphertext, a mask and a hash. The Policy Critic checks every invoice before money can move.
import { useCallback, useEffect, useState } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import deploy from "../../../../cli/testnet.json";
import { encryptMemo, fromB64, openMemo, sha256Hex, toB64, type MemoFields, type ViewKey } from "../../../../../sdk/memo";
import { parseUnits } from "../../../../../sdk/positions";
import type { InvoiceMeta } from "../../../../../sdk/statements";
import { parseEmv } from "../../../lib/emvco";
import { GAIAN_NOTICE, INR_NOTICE, beneficiaryMask, beneficiaryProblem, type Beneficiary } from "../../../lib/payout";
import { short } from "../../../lib/wallet";
import { AmountField, Row, TxPanel, amt } from "../../../lib/ui";
import { Checkout, type Quote } from "../pay/fiat";
import { Icon } from "../../../lib/icons";
import { useSources } from "../pay/sources";
import { bizApi, unlockView, why, type Business } from "./model";

export interface Vendor { id: string; vendor_name: string; rail_type: Rail; destination_hash: string; destination_mask: string; encrypted_details: string; max_per_tx_usdc: number; category: string }
export interface Invoice { id: string; vendor_id: string; invoice_no: string; amount_usdc: number; rail_type: Rail; status: "PENDING" | "PAID" | "REJECTED"; memo_hash: string | null; encrypted_invoice: string; tx_hash: string | null; created_at: string }
type Rail = "STELLAR" | "GAIAN_QR" | "INR_UPI" | "INR_BANK";
const RAILS: { id: Rail; label: string }[] = [{ id: "STELLAR", label: "Stellar wallet" }, { id: "INR_UPI", label: "UPI" }, { id: "INR_BANK", label: "Bank (IMPS)" }, { id: "GAIAN_QR", label: "Local bank QR" }];
const CATEGORIES = ["Infrastructure", "Payroll", "Contractor", "Travel", "Vendor"];
const utf8 = (s: string) => new TextEncoder().encode(s);
export const stroopsOf = (v: number) => parseUnits(v.toFixed(7), 7)!;

/** Encrypt any record to the sponsor's view key; the envelope text is what gets stored (and hashed). */
async function seal(view: ViewKey, vault: string, value: object): Promise<string> {
  const s = await encryptMemo(view.publicKey, vault, value as unknown as MemoFields);
  return new TextDecoder().decode(s.envelope);
}
export const unseal = <T,>(view: ViewKey, text: string) => openMemo(utf8(text), view).then((v) => v as unknown as T);

export function Payables({ address, biz, view, onView, onChange }: { address: string; biz: Business; view: ViewKey | null; onView: (v: ViewKey) => void; onChange: () => void }) {
  const vault = biz.recordsVault;
  const [panel, setPanel] = useState<"invoice" | "vendor" | null>(null);
  const [list, setList] = useState(0);
  const [vendors, setVendors] = useState<Vendor[] | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [metas, setMetas] = useState<Record<string, InvoiceMeta>>({});
  const [err, setErr] = useState<string | null>(null);
  const [paying, setPaying] = useState<Invoice | null>(null);

  const load = useCallback(async () => {
    if (!vault) return;
    setErr(null);
    try {
      const q = `wallet=${address}&vault=${vault}`;
      const [v, i] = await Promise.all([
        bizApi<{ items: Vendor[] }>(address, `/api/business/vendors?${q}`),
        bizApi<{ items: Invoice[] }>(address, `/api/business/invoices?${q}`),
      ]);
      setVendors(v.items); setInvoices(i.items);
    } catch (e) { setErr(why(e)); setVendors([]); }
  }, [address, vault]);
  useEffect(() => { if (view) void load(); }, [view, load]);
  useEffect(() => {
    if (!view) return;
    let live = true;
    Promise.all(invoices.map(async (i) => [i.id, await unseal<InvoiceMeta>(view, i.encrypted_invoice).catch(() => null)] as const))
      .then((all) => live && setMetas(Object.fromEntries(all.filter((x): x is [string, InvoiceMeta] => !!x[1]))));
    return () => { live = false; };
  }, [view, invoices]);

  if (!vault) return (
    <div className="gate">
      <span className="lock-ico"><Icon name="business" /></span>
      <h2>Payables need your own vault</h2>
      <p>Vendors and invoices belong to the owner of a business vault. Create your salary vault on the Salaries tab, or a card vault on Credit lines.</p>
    </div>
  );
  if (!view) return (
    <div className="gate">
      <span className="lock-ico"><Icon name="proof" /></span>
      <h2>Open your vendor book</h2>
      <p>Vendor details and invoices are encrypted with a key made from your wallet's signature. The key stays in this tab; the server only holds ciphertext.</p>
      <button className="btn btn-primary" onClick={async () => { try { setErr(null); onView(await unlockView(address, vault)); } catch (e) { setErr(why(e)); } }}>Sign to open</button>
      {err && <div className="alert alert-bad">{err}</div>}
    </div>
  );
  const vendorOf = (i: Invoice) => vendors?.find((v) => v.id === i.vendor_id);
  if (paying && vendorOf(paying)) return (
    <div className="stack">
      <div><button className="btn btn-ghost btn-sm" onClick={() => setPaying(null)}>← Back to invoices</button></div>
      <PayInvoice key={paying.id} address={address} vault={vault} view={view} invoice={paying} vendor={vendorOf(paying)!} meta={metas[paying.id]} onDone={() => { setPaying(null); void load(); onChange(); }} />
    </div>
  );
  const waiting = invoices.filter((i) => i.status === "PENDING").length, paid = invoices.filter((i) => i.status === "PAID").length;
  return (
    <div className="stack">
      <div className="lines-head">
        <div><h2>Payables</h2><p className="muted" style={{ margin: "4px 0 0", fontSize: 14 }}>{waiting} waiting to be paid · {paid} paid</p></div>
        <div className="actions" style={{ margin: 0 }}>
          <button className="btn btn-primary" disabled={!vendors?.length} onClick={() => setPanel(panel === "invoice" ? null : "invoice")}>+ New invoice</button>
          <button className="btn btn-ghost" onClick={() => setPanel(panel === "vendor" ? null : "vendor")}>+ Approve vendor</button>
        </div>
      </div>
      {err && <div className="alert alert-bad">{err}</div>}
      {panel === "vendor" && <AddVendor address={address} vault={vault} view={view} onClose={() => setPanel(null)} onSaved={() => { setPanel(null); void load(); }} />}
      {panel === "invoice" && !!vendors?.length && <AddInvoice address={address} vault={vault} view={view} vendors={vendors} onClose={() => setPanel(null)} onSaved={load} />}
      <div className="seg" style={{ justifySelf: "start" }}>
        {[`Invoices (${invoices.length})`, `Vendors (${vendors?.length ?? 0})`].map((label, i) => <button key={i} className={list === i ? "on" : ""} aria-pressed={list === i} onClick={() => setList(i)}>{label}</button>)}
      </div>
      <section className="card line-meta">
        {!vendors ? <div className="empty">Reading your records…</div> : list === 1 ? (
          !vendors.length ? <div className="empty">No vendors yet. Approve one to start adding invoices.</div> : vendors.map((v) => (
            <div key={v.id} className="kvrow">
              <span><b>{v.vendor_name}</b><br /><span className="muted">{v.category} · {RAILS.find((r) => r.id === v.rail_type)?.label} · {v.destination_mask}</span></span>
              <b className="num">up to {v.max_per_tx_usdc} USDC <button className="btn btn-ghost btn-sm" onClick={async () => { try { await bizApi(address, "/api/business/vendors", "DELETE", { wallet: address, vault, id: v.id }); await load(); } catch (e) { setErr(why(e)); } }}>Remove</button></b>
            </div>
          ))
        ) : !invoices.length ? <div className="empty">No invoices yet.</div> : invoices.map((i) => (
          <div key={i.id} className="kvrow">
            <span><b>{vendorOf(i)?.vendor_name ?? "Removed vendor"}</b><br /><span className="muted">{i.invoice_no} · {metas[i.id]?.fiatRail ? `${metas[i.id].fiatRail!.currency} ${metas[i.id].fiatRail!.fiatAmount}` : `${i.amount_usdc} USDC`}</span></span>
            <b>
              <span className={`badge ${i.status === "PAID" ? "ok" : i.status === "REJECTED" ? "bad" : ""}`}>{i.status === "REJECTED" ? "Rejected by policy" : i.status === "PAID" ? "Paid" : "Waiting"}</span>{" "}
              {i.status === "PENDING" && vendorOf(i) && <button className="btn btn-sm" onClick={() => setPaying(i)}>Pay</button>}
              {i.tx_hash && <a href={`https://stellar.expert/explorer/testnet/tx/${i.tx_hash}`} target="_blank" rel="noreferrer">tx ↗</a>}
            </b>
          </div>
        ))}
      </section>
    </div>
  );
}

function AddVendor({ address, vault, view, onSaved, onClose }: { address: string; vault: string; view: ViewKey; onSaved: () => void; onClose: () => void }) {
  const [name, setName] = useState(""), [rail, setRail] = useState<Rail>("STELLAR"), [dest, setDest] = useState(""), [ifsc, setIfsc] = useState(""), [holder, setHolder] = useState("");
  const [cap, setCap] = useState("100"), [category, setCategory] = useState(CATEGORIES[0]);
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);

  /** The clear destination (encrypted and hashed), its mask, or why it is not acceptable. */
  function destination(): { plain: string; mask: string; details: object } | string {
    const d = dest.trim();
    if (rail === "STELLAR") return StrKey.isValidEd25519PublicKey(d) || StrKey.isValidContract(d) ? { plain: d, mask: short(d), details: { address: d } } : "Enter a Stellar address (G… or C…).";
    if (rail === "GAIAN_QR") {
      const q = parseEmv(d);
      return typeof q === "string" ? q : { plain: d, mask: `${q.accountName} · ${q.accountMasked}`, details: { qrPayload: d, currency: q.currency } };
    }
    const b: Beneficiary = rail === "INR_UPI" ? { method: "UPI", upiId: d } : { method: "BANK", account: d, ifsc: ifsc.trim().toUpperCase(), holderName: holder.trim() };
    return beneficiaryProblem(b) ?? { plain: rail === "INR_UPI" ? d.toLowerCase() : `${d}|${ifsc.trim().toUpperCase()}`, mask: beneficiaryMask(b), details: b };
  }
  const checked = destination();

  async function save() {
    if (typeof checked === "string") return;
    setBusy(true); setErr(null);
    try {
      await bizApi(address, "/api/business/vendors", "POST", {
        wallet: address, vault, name: name.trim(), rail, category, maxPerTx: cap.trim(), destinationMask: checked.mask,
        destinationHash: await sha256Hex(utf8(checked.plain)), encryptedDetails: await seal(view, vault, checked.details),
      });
      setName(""); setDest(""); setIfsc(""); setHolder(""); onSaved();
    } catch (e) { setErr(why(e)); } finally { setBusy(false); }
  }
  const field = (label: string, value: string, set: (v: string) => void, ph = "") => (
    <label className="field"><span className="field-l">{label}</span><span className="field-in"><input value={value} placeholder={ph} autoComplete="off" onChange={(e) => set(e.target.value)} /></span></label>
  );
  return (
    <section className="card">
      <div className="card-head"><h2>Approve a vendor</h2><button className="btn btn-ghost btn-sm" onClick={onClose}>Close</button></div>
      {field("Vendor name", name, setName)}
      <div className="chips" style={{ margin: "8px 0" }}>{RAILS.map((r) => <button key={r.id} className={`chip${rail === r.id ? " on" : ""}`} aria-pressed={rail === r.id} onClick={() => { setRail(r.id); setDest(""); }}>{rail === r.id ? "✓ " : ""}{r.label}</button>)}</div>
      {rail === "STELLAR" ? field("Stellar address", dest, setDest, "G… or C…") : rail === "INR_UPI" ? field("UPI ID", dest, setDest, "name@bank")
        : rail === "GAIAN_QR" ? field("QR text", dest, setDest, "000201…") : <>{field("Account number", dest, setDest)}{field("IFSC", ifsc, setIfsc)}{field("Account holder", holder, setHolder)}</>}
      <AmountField label="Highest amount per invoice" unit="USDC" value={cap} onChange={setCap} />
      <label className="field"><span className="field-l">Category</span><span className="field-in"><select value={category} onChange={(e) => setCategory(e.target.value)}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></span></label>
      {dest && typeof checked === "string" && <div className="alert alert-bad">{checked}</div>}
      {err && <div className="alert alert-bad">{err}</div>}
      <button className="btn btn-accent wide" disabled={busy || !name.trim() || typeof checked === "string" || !parseUnits(cap, 7)} onClick={save}>Approve vendor</button>
    </section>
  );
}

function AddInvoice({ address, vault, view, vendors, onSaved, onClose }: { address: string; vault: string; view: ViewKey; vendors: Vendor[]; onSaved: () => void; onClose: () => void }) {
  const [vendorId, setVendor] = useState(""), [no, setNo] = useState(""), [amount, setAmount] = useState(""), [taxId, setTaxId] = useState("");
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const vendor = vendors.find((v) => v.id === vendorId) ?? vendors[0];
  const [currency, setCurrency] = useState("USDC");
  useEffect(() => {
    let live = true;
    if (vendor.rail_type === "STELLAR") setCurrency("USDC");
    else if (vendor.rail_type !== "GAIAN_QR") setCurrency("INR");
    else unseal<{ currency: string }>(view, vendor.encrypted_details).then((d) => live && setCurrency(d.currency), () => live && setCurrency("USDC"));
    return () => { live = false; };
  }, [vendor, view]);

  async function save() {
    setBusy(true); setMsg(null);
    try {
      const meta: InvoiceMeta = {
        version: 2, type: vendor.rail_type === "STELLAR" ? "VENDOR_INVOICE" : vendor.rail_type === "GAIAN_QR" ? "GAIAN_QR" : "INR_CASHOUT",
        merchantName: vendor.vendor_name, category: vendor.category, invoiceNumber: no.trim(), gstinOrTaxId: taxId.trim(),
        ...(currency === "USDC" ? {} : { fiatRail: { currency, fiatAmount: amount.trim(), beneficiaryMasked: vendor.destination_mask } }),
        timestamp: Math.floor(Date.now() / 1000),
      };
      const r = await bizApi<{ approved: boolean; reasons: string[] }>(address, "/api/business/invoices", "POST", {
        wallet: address, vault, vendorId: vendor.id, invoiceNo: no.trim(), amount: amount.trim(), currency, encryptedInvoice: await seal(view, vault, meta),
      });
      setMsg(r.approved ? { tone: "ok", text: "Policy Critic approved. It is waiting for payment." } : { tone: "bad", text: `Policy Critic rejected it: ${r.reasons.join("; ")}` });
      setNo(""); setAmount(""); onSaved();
    } catch (e) { setMsg({ tone: "bad", text: why(e) }); } finally { setBusy(false); }
  }
  return (
    <section className="card">
      <div className="card-head"><h2>New invoice</h2><button className="btn btn-ghost btn-sm" onClick={onClose}>Close</button></div>
      <label className="field"><span className="field-l">Vendor</span><span className="field-in"><select value={vendor.id} onChange={(e) => setVendor(e.target.value)}>{vendors.map((v) => <option key={v.id} value={v.id}>{v.vendor_name}</option>)}</select></span></label>
      <label className="field"><span className="field-l">Invoice number</span><span className="field-in"><input value={no} maxLength={64} placeholder="INV-2026-0412" onChange={(e) => setNo(e.target.value)} /></span></label>
      <AmountField label="Amount" unit={currency} value={amount} onChange={setAmount} hint={`This vendor's cap is ${vendor.max_per_tx_usdc} USDC.`} />
      <label className="field"><span className="field-l">GSTIN or tax ID (optional)</span><span className="field-in"><input value={taxId} maxLength={32} onChange={(e) => setTaxId(e.target.value)} /></span></label>
      {msg && <div className={`alert alert-${msg.tone}`}>{msg.text}</div>}
      <button className="btn btn-accent wide" disabled={busy || !no.trim() || !parseUnits(amount, 7)} onClick={save}>Check and add</button>
    </section>
  );
}

function PayInvoice(p: { address: string; vault: string; view: ViewKey; invoice: Invoice; vendor: Vendor; meta?: InvoiceMeta; onDone: () => void }) {
  const [details, setDetails] = useState<Record<string, string> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { let live = true; unseal<Record<string, string>>(p.view, p.vendor.encrypted_details).then((d) => live && setDetails(d), () => live && setErr("This key cannot open the vendor's details.")); return () => { live = false; }; }, [p.view, p.vendor]);
  const markPaid = async (txHash: string, destination?: string) => {
    try { await bizApi(p.address, "/api/business/invoices", "PATCH", { wallet: p.address, vault: p.vault, id: p.invoice.id, txHash, destination }); p.onDone(); }
    catch (e) { setErr(`Paid on chain (${txHash}), but not recorded: ${why(e)}`); }
  };
  if (!details) return <section className="card"><div className="empty">{err ?? "Opening the vendor's details…"}</div></section>;
  return (
    <>
      {err && <div className="alert alert-bad">{err}</div>}
      {p.vendor.rail_type === "STELLAR"
        ? <PayStellar {...p} to={details.address} markPaid={markPaid} />
        : <PayFiat {...p} details={details} markPaid={markPaid} />}
    </>
  );
}

function PayStellar({ invoice, vendor, to, markPaid }: { invoice: Invoice; vendor: Vendor; to: string; markPaid: (h: string, d?: string) => Promise<void> }) {
  const amount = stroopsOf(invoice.amount_usdc);
  const src = useSources(to, amount);
  const capOk = amount <= stroopsOf(vendor.max_per_tx_usdc);
  async function pay() {
    const done = await src.execute({ note: `Paid invoice ${invoice.invoice_no} to ${vendor.vendor_name}`, merchant: vendor.vendor_name, category: vendor.category, invoiceId: invoice.invoice_no, envelope: invoice.encrypted_invoice });
    if (done) await markPaid(done.hash, to);
  }
  return (
    <div className="app-grid">
      <section className="card">
        <div className="card-head"><h2>Pay {invoice.invoice_no}</h2></div>
        <Row k="To" v={`${vendor.vendor_name} · ${vendor.destination_mask}`} /><Row k="Amount" v={`${amt(amount, 7, 4)} USDC`} strong />
        <Row k="Policy Critic" v={capOk ? "Approved vendor, under cap" : "Above this vendor's cap"} />
        {src.picker}{src.messages}
        <button className="btn btn-accent wide" disabled={!src.ready || !capOk} onClick={pay}>{src.buttonText}</button>
        <TxPanel tx={src.tx} done="Payment confirmed" />
      </section>
      <aside className="stack">{src.summary}</aside>
    </div>
  );
}

function PayFiat({ address, invoice, vendor, meta, details, markPaid, onDone }: { address: string; invoice: Invoice; vendor: Vendor; meta?: InvoiceMeta; details: Record<string, string>; markPaid: (h: string) => Promise<void>; onDone: () => void }) {
  const [quote, setQuote] = useState<Quote | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const gaian = vendor.rail_type === "GAIAN_QR";
  const fiat = meta?.fiatRail;
  const over = !!quote && BigInt(quote.usdcAmount) > stroopsOf(vendor.max_per_tx_usdc);
  async function getQuote() {
    if (!fiat) return;
    setErr(null);
    try {
      const body = gaian ? { qrPayload: details.qrPayload, fiatAmount: fiat.fiatAmount, currency: fiat.currency, payerAddress: address }
        : { beneficiary: details, inrAmount: fiat.fiatAmount, payerAddress: address };
      setQuote(await bizApi<Quote>(address, gaian ? "/api/gaian/quote" : "/api/cashout/quote", "POST", body));
    } catch (e) { setErr(why(e)); }
  }
  const form = (
    <>
      <div className="card-head"><h2>Pay {invoice.invoice_no}</h2></div>
      <Row k="To" v={`${vendor.vendor_name} · ${vendor.destination_mask}`} />
      <Row k="Amount" v={fiat ? `${fiat.currency} ${fiat.fiatAmount}` : "Open your vendor book first"} strong />
      {over && <div className="alert alert-bad">Policy Critic: at this rate the payment is above the vendor's cap of {vendor.max_per_tx_usdc} USDC.</div>}
      {err && <div className="alert alert-bad">{err}</div>}
      <button className={quote ? "btn btn-ghost btn-sm" : "btn btn-primary wide"} onClick={getQuote} disabled={!fiat}>{quote ? "Refresh quote" : "Get quote"}</button>
    </>
  );
  return <Checkout quote={over ? null : quote} endpoint={gaian ? "/api/gaian/order" : "/api/cashout/confirm"} beneficiary={gaian ? details.qrPayload : JSON.stringify(details)} merchant={vendor.vendor_name}
    category={vendor.category} notice={gaian ? GAIAN_NOTICE : INR_NOTICE} onReset={onDone} form={form} onSettled={(r) => r.tx_hash && void markPaid(r.tx_hash)} />;
}
