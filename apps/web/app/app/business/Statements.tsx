"use client";
// Statement tab: the 4-leg CFO statement. Transaction hashes come from the vaults' recent events, this wallet's invoices,
// payouts and activity; every figure is then decoded from the transaction itself.
import { useEffect, useState } from "react";
import deploy from "../../../../cli/testnet.json";
import { contentKeyOf, type ViewKey } from "../../../../../sdk/memo";
import { borrowApr, toApy, type RateConfig, type RateData } from "../../../../../sdk/rates";
import { addr, read, server } from "../../../../../sdk/positions";
import { fetchTx } from "../../../../../sdk/private";
import { vaultTxHashes } from "../../../../../sdk/streaming";
import { cfoLeg, cfoQuickBooksCsv, cfoTallyCsv, disclosurePath, noteOfInvoice, type CfoNote, type InvoiceMeta } from "../../../../../sdk/statements";
import { USDC, loadActivity } from "../../../lib/app-context";
import { CfoTable, cfoLines, type CfoView } from "../../../lib/CfoTable";
import { download, textPdf } from "../../../lib/pdf";
import type { Receipt } from "../pay/fiat";
import { bizApi, unlockView, why, type Business } from "./model";
import { unseal, type Invoice } from "./Vendors";

const MAX = 50;
// The demo business's recorded proofs, so the read-only view shows real transactions even after the RPC window passes.
const demoHashes = [...Object.entries(deploy.streaming.proofs).filter(([k]) => !k.includes("Revert")).map(([, v]) => v), deploy.delegate.vaults.B.proofs.spend, deploy.delegate.vaults.B.proofs.repay, deploy.private.proofs.spend1, deploy.private.proofs.spend2, deploy.private.proofs.repay];

export function Statements({ address, biz, view, onView, tick }: { address: string; biz: Business; view: ViewKey | null; onView: (v: ViewKey) => void; tick: number }) {
  const [data, setData] = useState<CfoView | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [days, setDays] = useState(7), [link, setLink] = useState("");
  const key = biz.vaults.map((v) => v.vault).join();

  useEffect(() => {
    if (!address || biz.loading) return;
    let live = true;
    setData(null);
    (async () => {
      const get = <T,>(url: string) => fetch(url).then((r) => (r.ok ? (r.json() as Promise<T>) : null)).catch(() => null);
      const inv = biz.recordsVault ? await bizApi<{ items: Invoice[] }>(address, `/api/business/invoices?wallet=${address}&vault=${biz.recordsVault}`).then((r) => r.items, () => []) : [];
      const [events, orders, mine] = await Promise.all([
        vaultTxHashes(biz.vaults.map((v) => v.vault)).catch(() => []),
        Promise.all([`payer=${address}`, ...biz.vaults.map((v) => `vault=${v.vault}`)].map((q) => get<{ items: Receipt[] }>(`/api/cashout/confirm?${q}`))).then((all) => all.flatMap((a) => a?.items ?? [])),
        biz.owner ? loadActivity(address) : Promise.resolve([]),
      ]);
      const hashes = [...new Set([...inv.map((i) => i.tx_hash), ...orders.map((o) => o.tx_hash), ...events, ...mine.map((m) => m.hash), ...(biz.owner ? [] : demoHashes)].filter((h): h is string => !!h))].slice(0, MAX);
      const s = server();
      const [legs, reserve] = await Promise.all([
        Promise.all(hashes.map((h) => cfoLeg(h, (x) => fetchTx(s, x), USDC, [deploy.pools.A, deploy.pools.B]))),
        read<{ config: RateConfig; data: RateData }>(deploy.pools.B, "get_reserve", addr(USDC)),
      ]);
      const notes: Record<string, CfoNote> = {};
      for (const o of orders) if (o.tx_hash) notes[o.tx_hash] = { description: `${o.fiat_currency} ${o.fiat_amount} to ${o.destination_mask}`, category: o.rail_type === "GAIAN_QR" ? "Bank QR" : "INR payout", reference: `${o.payout_ref ?? ""} @ ${o.fx_rate}` };
      for (const m of mine) notes[m.hash] ??= { description: m.note, category: "", reference: "" };
      for (const p of Object.values(legs)) if (p.fn === "draw") notes[p.hash] ??= { description: "Salary draw", category: "Payroll", reference: "" };
      legs.sort((a, b) => a.ledger - b.ledger);
      if (live) { setInvoices(inv); setData({ legs: legs.filter((l) => l.kind !== "other" || !l.verified), notes, apy: toApy(borrowApr(reserve.value.config, reserve.value.data)) }); }
    })().catch((e) => live && setErr(why(e)));
    return () => { live = false; };
  }, [address, key, biz.loading, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Once the vendor book is open (here or on Payables), name each paid invoice in the statement.
  useEffect(() => {
    if (!view || !invoices.length) return;
    let live = true;
    (async () => {
      const found: [string, CfoNote][] = [];
      for (const i of invoices) if (i.tx_hash) {
        const m = await unseal<InvoiceMeta>(view, i.encrypted_invoice).catch(() => null);
        if (m) found.push([i.tx_hash, noteOfInvoice(m)]);
      }
      if (live) setData((d) => d && { ...d, notes: { ...d.notes, ...Object.fromEntries(found.map(([h, n]) => [h, { ...n, reference: [...new Set([n.reference, d.notes[h]?.reference].filter(Boolean))].join(" · ") }])) } });
    })();
    return () => { live = false; };
  }, [view, invoices]);
  async function unlock() {
    if (!biz.recordsVault) return;
    setErr(null);
    try { onView(await unlockView(address, biz.recordsVault)); } catch (e) { setErr(why(e)); }
  }
  async function makeLink() {
    if (!data) return;
    // The link carries the key of each disclosed invoice only, after the #, which browsers never send to a server.
    const keys: Record<string, string> = {};
    if (view) for (const i of invoices) if (i.tx_hash) keys[i.tx_hash] = await contentKeyOf(new TextEncoder().encode(i.encrypted_invoice), view);
    const url = window.location.origin + disclosurePath({ v: 1, vault: biz.vaults[0].vault, exp: Math.floor(Date.now() / 1000) + days * 86_400, tx: data.legs.map((l) => l.hash) }, keys);
    setLink(url);
    navigator.clipboard?.writeText(url).catch(() => {});
  }

  return (
    <div className="stack statement">
      <div className="lines-head">
        <div><h2>Statement</h2><p className="muted" style={{ margin: "4px 0 0", fontSize: 14 }}>Every figure is read from the transaction itself.{!biz.owner ? " Demo company: recorded Testnet proofs." : ""}</p></div>
      </div>
      {err && <div className="alert alert-bad">{err}</div>}
      {!data && !err && <section className="card"><div className="empty">Reading and checking each transaction on Testnet…</div></section>}
      {data && (
        <>
          <div className="grid2s no-print">
            <section className="card">
              <div className="card-head"><h2>Export</h2></div>
              <div className="chips">
                <button className="btn btn-primary btn-sm" onClick={() => download("switch-statement.pdf", textPdf("SWITCH CFO statement (Stellar Testnet)", cfoLines(data)))}>Download PDF</button>
                <button className="btn btn-sm" onClick={() => download("switch-quickbooks.csv", cfoQuickBooksCsv(data.legs, data.notes), "text/csv")}>QuickBooks CSV</button>
                <button className="btn btn-sm" onClick={() => download("switch-tally.csv", cfoTallyCsv(data.legs, data.notes), "text/csv")}>Tally CSV</button>
                {biz.recordsVault && !view && <button className="btn btn-ghost btn-sm" onClick={unlock}>Add invoice details (sign)</button>}
              </div>
            </section>
            <section className="card">
              <div className="card-head"><h2>Share with your auditor</h2></div>
              <div className="chips" style={{ alignItems: "center" }}>
                <label className="muted">Link works for <input type="number" min={1} max={90} value={days} onChange={(e) => setDays(Math.max(1, Math.min(90, Number(e.target.value) || 1)))} style={{ width: 64 }} /> days</label>
                <button className="btn btn-sm" disabled={!data.legs.length} onClick={makeLink}>Create link</button>
              </div>
              {link && (
                <div className="chips" style={{ marginTop: 10, alignItems: "center" }}>
                  <input className="mono" readOnly aria-label="Auditor link" value={link} onFocus={(e) => e.target.select()} style={{ flex: 1, minWidth: 0 }} />
                  <button className="btn btn-ghost btn-sm" onClick={() => navigator.clipboard?.writeText(link)}>Copy</button>
                  <a className="btn btn-ghost btn-sm" href={link} target="_blank" rel="noreferrer">Open</a>
                </div>
              )}
              <p className="muted" style={{ fontSize: 12.5, marginBottom: 0 }}>No login needed. It opens only the transactions listed here.</p>
            </section>
          </div>
          <CfoTable view={data} />
        </>
      )}
    </div>
  );
}
