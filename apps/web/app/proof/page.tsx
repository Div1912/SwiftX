import Link from "next/link";

const X = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`;

// Every row is a real Stellar Testnet transaction. Failures were sent on purpose with one intent field changed,
// so the router's own check reverts on chain (scripts/proof-failures.ts). Nothing moves in a reverted tx.
const SUCCESS: [string, string, string][] = [
  ["First atomic migration A → B (router v1, mock-oracle pools)", "5aacecb926155dc7cbe73d884574e18e730c6c023cda754642386901e2d3156b", "debt + collateral moved in one tx"],
  ["Intent v2 guards (expiry, min HF, max debt, reconciliation)", "005f24b4002098286af6b09b6de19e1d77337fa5d8868fb578d520bf3318bb9a", "1000 XLM, 300 USDC"],
  ["Reflector-priced pools A2 → B2 (router v3)", "83948cbb5f7d9fe93c4d4631bf25c896c6a259e53108d4000205811b315e7f04", "8000 XLM, 300 USDC"],
  ["Fee-sponsored (fee-bump via /api/sponsor)", "aa97849201ee3e052926d7a692ec88f415dd0676d9a5326e5d2b78b0910a65f3", "fee payer is the sponsor, not the borrower"],
  ["Freighter in the browser (A2 → B2, router v3), fee paid by the borrower", "bded7be07ff5140a27ff6420bf5afca1e509e5108b8dfbada867f0946d9135a9", "repaid 100.1006131 USDC, moved 3000 XLM, HF after 2.00"],
  ["Passkey smart wallet (Testnet Experimental, Unaudited Passkey Kit)", "d825e7e804f8fc4bc66e8e36e210e2d607836da1308169a73920b620cd0354f0", "C-address with its own position"],
];
// V2 credit flows. The first row was signed in the browser with Freighter; the others with a stellar-cli test key (scripts/credit-proof.ts).
const DELEGATE_VAULT = "CDN4J6JAIT4MYBMBGFAJNXRHDIBTMTXPQBFSAJY6DIEJNVL6MBU354KE";
const CREDIT_OK: [string, string, string][] = [
  ["Freighter in the browser: mixed payment on Pool A2 from the /app/pay screen, fee paid by the borrower", "585d7d583895e6691f942b8de69df095e6b42516edff7593964335e3caf05859", "5.0994472 USDC wallet cash + 1.9005528 borrowed = 7 to the recipient"],
  ["Mixed payment on Pool B2: wallet cash + borrow, one transaction", "ebebb71f2bc4fb26dcccc33c441402a7cb4f962113c28680fbf997bdd08eb7fd", "20 USDC cash + 20 borrowed = 40 to the recipient, router balance 0"],
  ["Payment on Pool A2 from a credit-opened position", "1a13c486fac2cdb419c54f8cf2100895413dcf98eddf1c998bcdde054986762c", "6.68 cash + 23.32 borrowed = 30"],
  ["Cashflow Shield repay (standard Blend Repay)", "87839eecc2c03536adc2b6d0463c3a93893e3f3b5bb1f19b7c0691210496f631", "target HF 12.00 reached exactly"],
  ["SwitchRouter migration of that credit-opened position (A2 → B2)", "22f0164522887407dc2d75f50c59180e8bfd876af04ff2a56e4c06806d5d02a2", "frozen router, unchanged"],
];
const CREDIT_FAILED: [string, string, string][] = [
  ["Payment rejected after the borrow and transfer ran: debt cap", "12e097d2b9e0c7aa8a4f3a7051b9a09675d7b10f2bdc02bfbd1bd2f3e6ac2bfa", "Error #6 DebtTooHigh, balances and debt unchanged"],
  ["Payment rejected the same way: stress limit", "8f1e539c5aaf047dd90ed91bb1b2fee7c1aa4d8ec089980769a5028b4530027d", "Error #5 StressHf, balances and debt unchanged"],
];
// V3 delegated credit lines (DelegatedCreditVault on Pool B2, vault CDN4J6JAIT4MYBMBGFAJNXRHDIBTMTXPQBFSAJY6DIEJNVL6MBU354KE). Signed with a stellar-cli test key (scripts/delegate-proof.ts).
const DELEGATE_OK: [string, string, string][] = [
  ["Vault deployed on Pool B2 (sponsor owns the Blend position through the vault)", "cf2ad540233bb68167973a66537d82d41ef8559779fa6d16fbd93958ec1f5431", "218-line contract, no admin, no upgrade"],
  ["P1: sponsor deposits XLM collateral into the vault", "63528fb1864d47c8bd1bb5e3720c4f5b152d6e3a44d01e6f159081cde571ca6a", "2000 XLM"],
  ["P1: sponsor grants a capped USDC line", "0ac64669255800dd2b6a98d7bc1f9d80c6788496096c2421144ac6db3525a9bb", "50 USDC, 20% stress, HF floor 1.30"],
  ["P2: delegate with 0 collateral, 0 USDC and no USDC trustline pays a merchant", "a2063adddc634cad64b3a6dfce499bdd509bf9869aa7be82b0aa9ead74638560", "20 USDC, one signature (the delegate's), sponsor signed nothing, merchant +20, vault idle USDC 0"],
  ["P3: sponsor revokes the line", "9da92d848932fa0281ac5d34755e37bb3f2c36c7012bea8ad14b8da94c4b9b36", "effective on the next ledger"],
  ["P4: sponsor repays vault debt (Cashflow Shield)", "8d48930a55eab390093b5ba4f7efea896d3db12bbee7fe26541a21538201836c", "15 USDC repaid, vault HF 6.61 to 26.43"],
];
const DELEGATE_FAILED: [string, string, string][] = [
  ["Spend above the remaining limit of the line", "cbb136af5814bb9230311bbff975f80ae014443e75abf53c4de895797c52f27e", "Error #4 LimitExceeded, collateral, merchant, vault USDC and used amount unchanged"],
  ["A spend that was valid until the sponsor revoked the line", "731ea1ded8a7de1cb6f5afd43dd0a971aa81aa2a896130bb56fdb50f7ada1fe1", "Error #2 LineRevoked, same checks"],
];
const FAILED: [string, string, string][] = [
  ["Destination health factor below the user's minimum", "e095bd5a54d4e6a255ebae6e2ce6d47178fb3c1c02b7364a0059a89557a43e4a", "Error #7 HfTooLow"],
  ["New destination debt above the user's maximum", "9d2a7d5f70239791577f3263c24c08250dbfb505a138c1c57841cb942844b5ef", "Error #8 DestDebtTooHigh"],
  ["Intent past its expiry ledger", "777ed68373d68264cce42240e2250a9c25e6b9d1630835097d92083cea7371e2", "Error #6 Expired"],
];
// Controlled Testnet Simulation (scripts/oracle-anomaly.ts): mock oracle prices only. Live Reflector was NOT manipulated
// and NO migration was executed in this test. Oracle update transactions from the recorded run:
const ORACLE_TXS: [string, string, string, string][] = [
  ["baseline", "USDC", "1.00", "b6b8d360677089df97dc2dde25b266a046f325809dbd5d28b70c1012f08c2673"],
  ["baseline", "XLM", "1.00", "314e8bf687072d35056b71e12838c4ba9ddb9f68d560eade87066110beee22c3"],
  ["baseline", "USDC", "1.00", "d477f7b7b561cdcc9bc49880028c1436ac70d8247b6883bc219834878fcd054c"],
  ["baseline", "XLM", "1.00", "d1c64ad8b7a0f413d1112f9f1d38b77517a799b607287b562ff8593a9b6c3eca"],
  ["anomaly", "XLM", "0.55", "b8a484caecb3885250ac3ec98dc9f432b0112d116d88da5a139bb2973877e71e"],
  ["restore", "XLM", "1.00", "d85c1e759052b9c6cc1885f1d3d54571b7fb0e074e85036ee4e099121efb8c8d"],
];
const ANOMALY_STEPS: [string, string, string, string][] = [
  ["Baseline (pool and independent oracle both XLM 1.00)", "OK", "1.875", "not triggered"],
  ["Anomaly (pool oracle XLM 0.55, independent oracle 1.00)", "ALERT: XLM price 4500 bps off the independent oracle; health factor 1.031", "1.031", "triggered: HF below trigger 1.25, PoolGuard alerts"],
  ["Restored (pool oracle XLM 1.00)", "OK", "1.875", "not triggered"],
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
        <Table title="Pay, borrow and repay (CreditPayRouter) that succeeded" rows={CREDIT_OK} ok />
        <Table title="Payments that reverted on chain and rolled everything back" rows={CREDIT_FAILED} />
        <Table title="Shared Credit (V3): delegated credit lines that succeeded" rows={DELEGATE_OK} ok />
        <Table title="Shared Credit (V3): spends that reverted on chain" rows={DELEGATE_FAILED} />
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          V3 vault <span className="mono">{DELEGATE_VAULT}</span>. The live demo line is revoked after the last revert and 20 of 50 USDC is used. The vault is one shared position: the sponsor carries the liquidation risk, the delegate pays the XLM network fee, and the Testnet reference oracle is the same Reflector adapter the pool uses.
        </p>
        <section className="card">
          <div className="card-head"><h2>Controlled Testnet Simulation: oracle anomaly and rescue policy</h2></div>
          <p className="muted" style={{ margin: "0 0 10px" }}>
            Mock oracles only, on the first (mock-oracle) Pool A. Live Reflector was not manipulated and no emergency migration was executed.
            Reproduce with <span className="mono">npm run sim:anomaly</span>.
          </p>
          <table className="cmp">
            <thead><tr><th>State</th><th>PoolGuard</th><th>Health factor</th><th>Rescue policy</th></tr></thead>
            <tbody>{ANOMALY_STEPS.map(([a, b, c, d]) => <tr key={a}><td>{a}</td><td>{b}</td><td>{c}</td><td className="muted">{d}</td></tr>)}</tbody>
          </table>
          <table className="cmp" style={{ marginTop: 14 }}>
            <thead><tr><th>Oracle update</th><th>Asset</th><th>Price</th><th>Transaction</th></tr></thead>
            <tbody>{ORACLE_TXS.map(([step, asset, price, hash]) => (
              <tr key={hash}><td>{step}</td><td>{asset}</td><td>{price}</td>
                <td><a className="mono" href={X(hash)} target="_blank" rel="noreferrer">{hash.slice(0, 10)}…{hash.slice(-6)} ↗</a></td></tr>
            ))}</tbody>
          </table>
        </section>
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
