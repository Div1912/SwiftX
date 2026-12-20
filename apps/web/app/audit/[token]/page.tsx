"use client";
// Auditor disclosure: no login. The path names which transactions are disclosed; the memo keys sit in the URL fragment,
// which browsers never send to a server. Every hash and memo is checked here, in the auditor's browser, against Testnet.
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { server } from "../../../../../sdk/positions";
import { vaultIsPinned } from "../../../../../sdk/delegate";
import { fetchTx } from "../../../../../sdk/private";
import { readDisclosure, repayLeg, spendLeg, totalsOf, type RepayRecord, type SpendRecord, type Statement } from "../../../../../sdk/statements";
import { StatementTable, downloadCsv, money } from "../../../lib/StatementTable";
import { CfoAudit } from "./CfoAudit";
import deploy from "../../../../cli/testnet.json";

export default function Audit() {
  const { token } = useParams<{ token: string }>();
  // A business statement link names a business vault; a private card link names the V4 vault.
  const [business, setBusiness] = useState(false);
  useEffect(() => {
    const l = readDisclosure(String(token), window.location.hash);
    if (!l || l.d.vault === deploy.private.vault) return setBusiness(false);
    vaultIsPinned(l.d.vault, deploy.private.wasmHash).then((card) => setBusiness(!card));
  }, [token]);
  return business ? <CfoAudit token={String(token)} /> : <CardAudit />;
}

function CardAudit() {
  const { token } = useParams<{ token: string }>();
  const [state, setState] = useState<{ error?: string; statement?: Statement; until?: number }>({});

  useEffect(() => {
    let live = true;
    (async () => {
      const link = readDisclosure(String(token), window.location.hash);
      if (!link) return setState({ error: "This link is incomplete or damaged. The part after # holds the keys; copy the whole link." });
      const { d, keys } = link;
      if (d.exp * 1000 < Date.now()) return setState({ error: "This link has expired. Ask the sponsor for a new one." });
      const res = await fetch(`/api/v4/records?vault=${d.vault}`);
      if (!res.ok) throw new Error("could not load the encrypted records");
      const records = (await res.json()) as { vaultId: string; spends: SpendRecord[]; repayments: RepayRecord[] };
      if (records.vaultId !== d.vault) return setState({ error: "This link is for a different vault." });
      const get = (h: string) => fetchTx(server(), h);
      const spends = await Promise.all(Object.keys(keys).filter((h) => d.tx.includes(h)).map((h) => spendLeg(records.spends.find((s) => s.hash === h) ?? { hash: h }, d.vault, keys[h], get, null)));
      const repayments = await Promise.all(records.repayments.filter((r) => d.tx.includes(r.hash)).map((r) => repayLeg(r, d.vault, get)));
      spends.sort((a, b) => a.ledger - b.ledger);
      if (live) setState({ until: d.exp, statement: { vaultId: d.vault, spends, repayments, totals: totalsOf(spends, repayments, 0n, -1) } });
    })().catch((e) => live && setState({ error: (e as Error).message }));
    return () => { live = false; };
  }, [token]);

  const s = state.statement;
  return (
    <main className="wrap statement" style={{ display: "grid", gap: 20, padding: "24px 24px 48px" }}>
      <div>
        <h1 style={{ margin: "0 0 6px" }}>SWITCH credit statement</h1>
        <p className="muted" style={{ margin: 0 }}>Read-only disclosure on Stellar Testnet. Unaudited software; this is not an accounting or legal attestation.</p>
      </div>
      {state.error && <p role="alert">{state.error}</p>}
      {!state.error && !s && <p className="muted">Checking each transaction and memo on Testnet…</p>}
      {s && (
        <>
          <section className="card">
            <p style={{ margin: 0 }}>Vault <span className="mono">{s.vaultId}</span></p>
            <p style={{ margin: "6px 0 0" }}>Disclosed spends: <b className="num">{money(s.totals.spent)}</b> · disclosed repayments: <b className="num">{money(s.totals.repaid)}</b></p>
            <p className="muted" style={{ margin: "6px 0 0" }}>Only the transactions chosen by the sponsor are shown. This page stops opening after {new Date((state.until ?? 0) * 1000).toLocaleString()}; anyone who already copied the keys can still read these memos.</p>
          </section>
          <div className="row no-print">
            <button className="btn btn-primary btn-sm" onClick={() => window.print()}>Print or save as PDF</button>
            <button className="btn btn-ghost btn-sm" onClick={() => downloadCsv(s, "switch-statement.csv")}>QuickBooks CSV</button>
          </div>
          <StatementTable s={s} />
        </>
      )}
    </main>
  );
}
