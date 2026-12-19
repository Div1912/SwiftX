"use client";
// The 3-leg credit statement, shared by the sponsor view and the auditor link.
import { fmt } from "../../../sdk/positions";
import { statementCsv, type Statement } from "../../../sdk/statements";

const tx = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`;
export const money = (v: bigint) => `${fmt(v, 7).replace(/(\.\d\d\d*?)0+$/, "$1")} USDC`;
const day = (t: number) => (t ? new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ") : "unknown");
const hf = (v: bigint | null) => (v === null ? "—" : (Number(v / 100000n) / 100).toFixed(2));
const apy = (v: bigint | null) => (v === null ? "—" : `${(Number(v / 1000n) / 100).toFixed(2)}%`);
const Hash = ({ h }: { h: string }) => <a className="mono" href={tx(h)} target="_blank" rel="noreferrer">{h.slice(0, 8)}…{h.slice(-6)}</a>;

export function downloadCsv(s: Statement, name: string) {
  const url = URL.createObjectURL(new Blob([statementCsv(s)], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}

export function StatementTable({ s }: { s: Statement }) {
  return (
    <>
      <section className="card">
        <div className="card-head"><h2>Leg 1 and 2: private spends and the Blend borrow behind them</h2></div>
        {s.spends.length === 0 ? <p className="muted">No spends.</p> : (
          <table className="cmp">
            <thead><tr><th>When (UTC)</th><th>Vendor and invoice</th><th>Amount</th><th>Borrow after</th><th>Checks</th></tr></thead>
            <tbody>{s.spends.map((l) => (
              <tr key={l.hash}>
                <td>{day(l.at)}<br /><Hash h={l.hash} /></td>
                <td>{l.memo ? <><b>{l.memo.merchantName}</b> <span className="muted">{l.memo.category}</span><br />{l.memo.invoiceId} · card {l.memo.cardNickname}<br /><span className="muted">{l.memo.notes}</span></> : <span className="muted">{l.problem ?? "memo locked"}</span>}<br /><span className="mono muted">to {l.recipient.slice(0, 6)}…{l.recipient.slice(-4)}</span></td>
                <td className="num">{money(l.amount)}{l.interestSince !== null && <><br /><span className="muted">interest so far {money(l.interestSince)}</span></>}</td>
                <td>APY {apy(l.borrowApy)}<br />stressed HF {hf(l.stressedHf)}<br />{l.newDebt !== null && <span className="muted">debt {money(l.newDebt)}</span>}</td>
                <td>
                  <span className={`badge ${l.verified ? "ok" : ""}`}>{l.verified ? "on chain" : "not verified"}</span>{" "}
                  <span className={`badge ${l.memoVerified ? "ok" : ""}`}>{l.memoVerified ? "memo_hash matches" : "no memo"}</span>
                </td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>
      <section className="card">
        <div className="card-head"><h2>Leg 3: repayments</h2></div>
        {s.repayments.length === 0 ? <p className="muted">No repayments.</p> : (
          <table className="cmp">
            <thead><tr><th>When (UTC)</th><th>Paid by</th><th>Amount</th><th>Check</th></tr></thead>
            <tbody>{s.repayments.map((r) => (
              <tr key={r.hash}>
                <td>{day(r.at)}<br /><Hash h={r.hash} /></td>
                <td className="mono">{r.payer.slice(0, 6)}…{r.payer.slice(-4)}</td>
                <td className="num">{money(r.amount)}</td>
                <td><span className={`badge ${r.verified ? "ok" : ""}`}>{r.verified ? "on chain" : "not verified"}</span></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>
    </>
  );
}
