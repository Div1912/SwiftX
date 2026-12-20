"use client";
// The 4-leg CFO statement, shared by the business screen and the no-login auditor link.
import { fmt } from "../../../sdk/positions";
import { cfoTotals, interestEstimate, type CfoLeg, type CfoNote } from "../../../sdk/statements";

const tx = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`;
export const usd = (v: bigint) => `${fmt(v, 7).replace(/(\.\d\d\d*?)0+$/, "$1")} USDC`;
const when = (t: number) => (t ? new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ") : "unknown");
const Hash = ({ h }: { h: string }) => <a className="mono" href={tx(h)} target="_blank" rel="noreferrer">{h.slice(0, 8)}…{h.slice(-6)}</a>;
const party = (a: string) => (a ? `${a.slice(0, 5)}…${a.slice(-4)}` : "");

export interface CfoView { legs: CfoLeg[]; notes: Record<string, CfoNote>; /** today's borrow APY, 7 decimals */ apy: bigint }

/** The same rows as plain text, for the PDF. */
export function cfoLines({ legs, notes, apy }: CfoView): string[] {
  const t = cfoTotals(legs), now = Date.now() / 1000;
  const row = (l: CfoLeg, extra = "") => [`${when(l.at)}  ${usd(l.amount)}  ${notes[l.hash]?.description ?? l.fn}${extra}`, `   ${notes[l.hash]?.reference ?? ""} ${l.counterparty ? `to ${party(l.counterparty)}` : ""}`, `   tx ${l.hash}`];
  return [
    `Paid ${usd(t.paid)} | Borrowed ${usd(t.borrowed)} | Repaid ${usd(t.repaid)} | Moved between pools ${usd(t.refinanced)}`,
    `${t.verified} of ${t.total} transactions verified on Stellar Testnet`, "",
    "1. SPEND, PAYOUT AND SALARY DRAW", ...legs.filter((l) => l.kind === "payment").flatMap((l) => row(l)), "",
    "2. BLEND BORROW AND INTEREST (interest estimated at today's APY)", ...legs.filter((l) => l.borrowed > 0n).flatMap((l) => [`${when(l.at)}  borrowed ${usd(l.borrowed)}  interest about ${usd(interestEstimate(l, apy, now))}`]), "",
    "3. REPAYMENTS AND REFINANCING", ...legs.filter((l) => l.kind === "repayment" || l.kind === "refinance").flatMap((l) => row(l, l.kind === "refinance" ? " (refinance)" : "")), "",
    "4. ON-CHAIN PROOF", ...legs.flatMap((l) => [`${l.verified ? "verified " : "NOT VERIFIED "}ledger ${l.ledger} ${l.fn} ${l.hash}`]), "",
    "Testnet, unaudited software. Not an accounting or legal attestation.",
  ];
}

export function CfoTable({ view }: { view: CfoView }) {
  const { legs, notes, apy } = view, t = cfoTotals(legs), now = Date.now() / 1000;
  const table = (title: string, rows: CfoLeg[], cols: [string, (l: CfoLeg) => React.ReactNode][]) => (
    <section className="card">
      <div className="card-head"><h2>{title}</h2></div>
      {!rows.length ? <p className="muted">Nothing here.</p> : (
        <table className="cmp">
          <thead><tr>{cols.map(([h]) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{rows.map((l) => <tr key={l.hash}>{cols.map(([h, f]) => <td key={h}>{f(l)}</td>)}</tr>)}</tbody>
        </table>
      )}
    </section>
  );
  const whenCol: [string, (l: CfoLeg) => React.ReactNode] = ["When (UTC)", (l) => <>{when(l.at)}<br /><Hash h={l.hash} /></>];
  const what: [string, (l: CfoLeg) => React.ReactNode] = ["What", (l) => { const n = notes[l.hash]; return <><b>{n?.description ?? (l.kind === "payment" ? "USDC payment" : l.fn)}</b><br /><span className="muted">{[n?.category, n?.reference].filter(Boolean).join(" · ")}</span><br /><span className="mono muted">{party(l.counterparty)}</span></>; }];
  const amount: [string, (l: CfoLeg) => React.ReactNode] = ["Amount", (l) => <span className="num">{usd(l.amount)}</span>];
  return (
    <>
      <section className="card">
        <p style={{ margin: 0 }}>Paid <b className="num">{usd(t.paid)}</b> · borrowed <b className="num">{usd(t.borrowed)}</b> · repaid <b className="num">{usd(t.repaid)}</b>{t.refinanced > 0n && <> · refinanced <b className="num">{usd(t.refinanced)}</b></>}</p>
        <p className="muted" style={{ margin: "6px 0 0" }}>{t.verified} of {t.total} transactions verified on Stellar Testnet.</p>
      </section>
      {table("1. Spend, payout and salary draw", legs.filter((l) => l.kind === "payment"), [whenCol, what, amount])}
      {table("2. Blend borrow and interest", legs.filter((l) => l.borrowed > 0n), [whenCol, ["Borrowed", (l) => <span className="num">{usd(l.borrowed)}</span>], ["Interest so far (estimate at today's APY)", (l) => <span className="num">{usd(interestEstimate(l, apy, now))}</span>]])}
      {table("3. Repayments and refinancing", legs.filter((l) => l.kind === "repayment" || l.kind === "refinance"), [whenCol, what, amount, ["Type", (l) => (l.kind === "refinance" ? "Moved between pools" : "Repayment")]])}
      {table("4. On-chain proof", legs, [["Transaction", (l) => <Hash h={l.hash} />], ["Call", (l) => <span className="mono">{l.fn || "unknown"}</span>], ["Ledger", (l) => l.ledger || "-"], ["Check", (l) => <span className={`badge ${l.verified ? "ok" : "bad"}`}>{l.verified ? `verified (${l.via})` : l.problem ?? "not verified"}</span>]])}
    </>
  );
}
