"use client";
// Auditor view of a business statement. No login: the path lists the transactions, the URL fragment holds the keys of
// the disclosed invoices. Everything is read and checked here, in the auditor's browser.
import { useEffect, useState } from "react";
import deploy from "../../../../cli/testnet.json";
import { openWithContentKey, sha256Hex } from "../../../../../sdk/memo";
import { borrowApr, toApy, type RateConfig, type RateData } from "../../../../../sdk/rates";
import { addr, read, server } from "../../../../../sdk/positions";
import { fetchTx } from "../../../../../sdk/private";
import { cfoLeg, cfoQuickBooksCsv, cfoTallyCsv, noteOfInvoice, readDisclosure, type CfoNote, type InvoiceMeta } from "../../../../../sdk/statements";
import { CfoTable, cfoLines, type CfoView } from "../../../lib/CfoTable";
import { download, textPdf } from "../../../lib/pdf";

export function CfoAudit({ token }: { token: string }) {
  const [state, setState] = useState<{ error?: string; view?: CfoView; until?: number; vault?: string }>({});
  useEffect(() => {
    let live = true;
    (async () => {
      const link = readDisclosure(token, window.location.hash);
      if (!link) return setState({ error: "This link is incomplete or damaged. The part after # holds the keys; copy the whole link." });
      const { d, keys } = link;
      if (d.exp * 1000 < Date.now()) return setState({ error: "This link has expired. Ask the sponsor for a new one." });
      const tx = d.tx.filter((h) => /^[0-9a-f]{64}$/.test(h)).slice(0, 50), s = server();
      const [legs, reserve, stored] = await Promise.all([
        Promise.all(tx.map((h) => cfoLeg(h, (x) => fetchTx(s, x), deploy.assets.USDC, [deploy.pools.A, deploy.pools.B]))),
        read<{ config: RateConfig; data: RateData }>(deploy.pools.B, "get_reserve", addr(deploy.assets.USDC)),
        fetch(`/api/business/invoices?hashes=${tx.join(",")}`).then((r) => (r.ok ? r.json() : null)).then((j) => (j?.items ?? []) as { tx_hash: string; encrypted_invoice: string }[], () => []),
      ]);
      const notes: Record<string, CfoNote> = {};
      for (const i of stored) if (keys[i.tx_hash]) {
        const bytes = new TextEncoder().encode(i.encrypted_invoice);
        const m = (await openWithContentKey(bytes, keys[i.tx_hash]).catch(() => null)) as unknown as InvoiceMeta | null;
        if (!m) continue;
        const onChain = legs.find((l) => l.hash === i.tx_hash)?.memoHash;
        const proof = !onChain ? "" : onChain === (await sha256Hex(bytes)) ? "invoice hash matches the chain" : "INVOICE HASH DOES NOT MATCH THE CHAIN";
        notes[i.tx_hash] = { ...noteOfInvoice(m), reference: [noteOfInvoice(m).reference, proof].filter(Boolean).join(" · ") };
      }
      for (const l of legs) if (l.fn === "draw") notes[l.hash] ??= { description: "Salary draw", category: "Payroll", reference: "" };
      legs.sort((a, b) => a.ledger - b.ledger);
      if (live) setState({ until: d.exp, vault: d.vault, view: { legs, notes, apy: toApy(borrowApr(reserve.value.config, reserve.value.data)) } });
    })().catch((e) => live && setState({ error: (e as Error).message }));
    return () => { live = false; };
  }, [token]);

  const v = state.view;
  return (
    <main className="wrap statement" style={{ display: "grid", gap: 20, padding: "24px 24px 48px" }}>
      <div>
        <h1 style={{ margin: "0 0 6px" }}>SWITCH business statement</h1>
        <p className="muted" style={{ margin: 0 }}>Read-only disclosure on Stellar Testnet. Unaudited software; this is not an accounting or legal attestation.</p>
      </div>
      {state.error && <p role="alert">{state.error}</p>}
      {!state.error && !v && <p className="muted">Checking each transaction on Testnet…</p>}
      {v && (
        <>
          <p className="muted" style={{ margin: 0 }}>Vault <span className="mono">{state.vault}</span> · this page stops opening after {new Date((state.until ?? 0) * 1000).toLocaleString()}.</p>
          <div className="row no-print" style={{ gap: 8, flexWrap: "wrap" }}>
            <button className="btn btn-primary btn-sm" onClick={() => download("switch-statement.pdf", textPdf("SWITCH business statement (Stellar Testnet)", cfoLines(v)))}>Download PDF</button>
            <button className="btn btn-sm" onClick={() => download("switch-quickbooks.csv", cfoQuickBooksCsv(v.legs, v.notes), "text/csv")}>QuickBooks CSV</button>
            <button className="btn btn-sm" onClick={() => download("switch-tally.csv", cfoTallyCsv(v.legs, v.notes), "text/csv")}>Tally CSV</button>
          </div>
          <CfoTable view={v} />
        </>
      )}
    </main>
  );
}
