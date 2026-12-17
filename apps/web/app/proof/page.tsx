import Link from "next/link";

const X = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`;

// Every row is a real Stellar Testnet transaction. Failures were sent on purpose with one intent field changed,
// so the router's own check reverts on chain (scripts/proof-failures.ts). Nothing moves in a reverted tx.
const SUCCESS: [string, string, string][] = [
  ["First atomic migration A → B (router v1, mock-oracle pools)", "5aacecb926155dc7cbe73d884574e18e730c6c023cda754642386901e2d3156b", "debt + collateral moved in one tx"],
  ["Intent v2 guards (expiry, min HF, max debt, reconciliation)", "005f24b4002098286af6b09b6de19e1d77337fa5d8868fb578d520bf3318bb9a", "1000 XLM, 300 USDC"],
  ["Reflector-priced pools A2 → B2 (router v3)", "83948cbb5f7d9fe93c4d4631bf25c896c6a259e53108d4000205811b315e7f04", "8000 XLM, 300 USDC"],
  ["Fee-sponsored (fee-bump via /api/sponsor)", "aa97849201ee3e052926d7a692ec88f415dd0676d9a5326e5d2b78b0910a65f3", "fee payer is the sponsor, not the borrower"],
  ["Passkey smart wallet (Testnet Experimental, Unaudited Passkey Kit)", "d825e7e804f8fc4bc66e8e36e210e2d607836da1308169a73920b620cd0354f0", "C-address with its own position"],
];
const FAILED: [string, string, string][] = [
  ["Destination health factor below the user's minimum", "e095bd5a54d4e6a255ebae6e2ce6d47178fb3c1c02b7364a0059a89557a43e4a", "Error #7 HfTooLow"],
  ["New destination debt above the user's maximum", "9d2a7d5f70239791577f3263c24c08250dbfb505a138c1c57841cb942844b5ef", "Error #8 DestDebtTooHigh"],
  ["Intent past its expiry ledger", "777ed68373d68264cce42240e2250a9c25e6b9d1630835097d92083cea7371e2", "Error #6 Expired"],
];
const REFUSED: [string, string][] = [
  ["Sponsor: contract that is not a pinned SwitchRouter", "HTTP 403, nothing sent"],
  ["Sponsor: classic payment instead of a contract call", "HTTP 403, nothing sent"],
  ["Sponsor: SwitchRouter function other than migrate", "HTTP 403, nothing sent"],
  ["Sponsor: transaction signed for another network", "HTTP 403, nothing sent"],
  ["Stale or missing destination oracle, B price off the reference oracle, unauthorized exec_op, low liquidity", "refused in simulation; covered by contract tests #2, #3, #4, #8"],
];

export default function Proof() {
  return (
    <>
      <header className="wrap topbar">
        <Link href="/" className="brand"><span className="brand-mark" />SWITCH</Link>
        <div className="row">
          <span className="badge">Testnet · unaudited</span>
          <Link href="/login" className="btn btn-primary btn-sm">Launch app</Link>
        </div>
      </header>
      <main className="wrap" style={{ display: "grid", gap: 20, padding: "24px 24px 48px" }}>
        <div>
          <h1 style={{ margin: "0 0 6px" }}>Testnet proof</h1>
          <p className="muted" style={{ margin: 0 }}>Real Stellar Testnet transactions, for what works and for what must fail. Open any hash on Stellar Expert.</p>
        </div>
        <Table title="Migrations that succeeded" rows={SUCCESS} ok />
        <Table title="Migrations that reverted on chain (as they should)" rows={FAILED} />
        <section className="card">
          <div className="card-head"><h2>Refused before anything was sent</h2></div>
          <table className="cmp"><tbody>{REFUSED.map(([what, how]) => <tr key={what}><td>{what}</td><td className="muted">{how}</td></tr>)}</tbody></table>
        </section>
      </main>
      <footer className="wrap footer">SWITCH is experimental software on Stellar Testnet. It is unaudited. Do not use real funds.</footer>
    </>
  );
}

function Table({ title, rows, ok }: { title: string; rows: [string, string, string][]; ok?: boolean }) {
  return (
    <section className="card">
      <div className="card-head"><h2>{title}</h2></div>
      <table className="cmp">
        <thead><tr><th>Scenario</th><th>Result</th><th>Transaction</th></tr></thead>
        <tbody>
          {rows.map(([what, hash, note]) => (
            <tr key={hash}>
              <td>{what}</td>
              <td><span className={`badge ${ok ? "ok" : ""}`}>{ok ? "Success" : "Reverted"}</span> <span className="muted">{note}</span></td>
              <td><a className="mono" href={X(hash)} target="_blank" rel="noreferrer">{hash.slice(0, 10)}…{hash.slice(-6)} ↗</a></td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
