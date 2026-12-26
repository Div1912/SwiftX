"use client";
import { useState } from "react";
import { Pills } from "../../lib/ui";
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
  ["npm run demo from a fresh account, router v4 checked against PriceGuard (Reflector, RedStone and Chainlink)", "8195db4185b3a1e3c5361af24a4b12c663991e3cc536716b7998c2e681ed9bec", "200 XLM and 5 USDC moved A2 to B2, HF after 2.55"],
  ["Automatic move: a keeper sent it for a passkey-style smart wallet with no owner signature, approved by the MoveGuard policy signer", "fd14fd8f37b60886d5e6f906582de25db5e28135f24a7d36bf01db0c7f57bdbc", "owner's rule: health on A below 5.0; a second try at once was refused (cooldown)"],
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
// V4 private cards (PrivateCreditVault CAJQSMKHQFC6LKUW6DEN34DFOIRQ5LJBJIENYOC5MRVMQAZFOYMWBCDN). Gasless spends went through /api/relay; signed with stellar-cli test keys
// where a signature is needed (scripts/v4-zk-proof.ts, scripts/v4-agent-x402-proof.ts).
const PRIVATE_OK: [string, string, string][] = [
  ["V4-P1: vault deployed on Pool B2, XLM deposited, card set committed", "33468de2b30ec38950564d0e4969bd6d73dad4d302deccc4e6a0d77d1d937460", "PrivateCreditVault, 1200 XLM"],
  ["V4-P2: gasless private spend, the card holder has no Stellar account", "35732ce35ecbb175c561824225fd5ce463f05033aba287104ff6542ff1fa3f6b", "5 USDC to the merchant"],
  ["V4-P3: chained spend on the state left by P2", "47e8bd3ff68b7cae7258cd65e654ad0c2190b081e3f03d012f1adb6269b41a04", "7 USDC, 12 of 100 used"],
  ["V4-P5: sponsor revokes a card", "019b111d94f87da89418c6baea6fabe135761c885d22c81b1ffb351d048b9d32", "one transaction"],
  ["V4 Repay: vault debt repaid to Blend", "ccaf213d74d04ce1ed5beaab2b583b5d503d4d378791e3aca60c5c6d352fadb1", "8 USDC, health factor 6.86 to 20.58"],
  ["V4-P6: agent pays an HTTP 402 endpoint through the MCP server", "2c85732de8dbce3970f6afed8f18fd69422112efbe205863b713c91f7c12b250", "2 USDC, the endpoint checked this tx and released the data"],
  ["V4-P6: the agent repays the job's borrow from its revenue", "3b06c4d90e21b42e4a7b5f3e0606ebb10cd85736828d316418159e51cb14ffc2", "2.000001 USDC, health factor 13.65 to 20.48"],
  ["V4-P6: leftover profit sent to the sponsor", "c6d8c1420aef7efe35c0e2f712d758e08ecb6a00aa0c803ad868d5d3c974ee45", "0.4 USDC"],
  ["Same loop with the proof built in the browser", "3719f0898bf1f879c056c41d7131596d69bbfc2471c2006e2907c24c8cbc2464", "2 USDC"],
];
const PRIVATE_FAILED: [string, string, string][] = [
  ["V4-P4: a replayed spend forced on chain", "ecfd33910b74318e3c3a48c4bb04c5ccd749382a1499cbf3c574acc337beb067", "Error #4 NullifierSpent"],
  ["V4-P4: a tampered amount forced on chain", "9ce2ccfabf1524fbae45c28837588abd10338e0dc819f621985315be70050a38", "Error #1 InvalidProof"],
  ["V4-P5: the revoked card's next spend", "b699c8056a1ea1029ca62a085807cb6f857bf505675fc0fe615a5e11ad07956a", "Error #2 StaleActiveRoot"],
];
// V6: getting the asset you need. Stellar's exchange, the Testnet reference anchor and Circle CCTP V2.
// Hashes starting with 0x are on Base Sepolia, the others on Stellar Testnet.
const FUND_OK: [string, string, string][] = [
  ["Swap XLM to Circle USDC on Stellar's exchange, trustline added in the same signature", "4c65eff142e696e3cf2088b6e0d14a7377d22ff26c4f3110cd213754d7d73841", "real offers, path payment"],
  ["Repay with XLM: swap into the loan's USDC", "af358f4c9eceb2da41ddf9149b52ba625a2d70fab5fb5b43125385f74597133c", "exactly 5 USDC bought"],
  ["Repay with XLM: repay the Blend loan", "1ee8b69da4553a436e875be05ed4b3f8d1b533216bb62d2a72e684c42cef27e0", "Pool A debt down"],
  ["Buy XLM through the anchor (SEP-10 sign-in, SEP-24 deposit)", "708f007200544f2d903c49d991c9b529b3f5a448471062e0042b013f9d6e890c", "1.8 XLM arrived; the anchor takes test money"],
  ["Bridge Stellar to Base Sepolia: burn on Stellar", "1f9b88cd34bd5c00d8fc9c1b7c25fc638f05623bd1d7b38d93d589bf62086827", "1 USDC, Circle CCTP V2"],
  ["Bridge Stellar to Base Sepolia: minted by Circle's forwarder", "0x4b4bfa34311906eada0e5fb9bd67500ede97caf58086c4c22b97ebd844a132e9", "no gas needed on Base"],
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

// V5: streaming salary (StreamingCreditVault CAKXTF3PEVCCHAGBKRYBH2BPGL7GYTMWN5IS2CAIC3BUAMBLWALXGZ6X), fiat payouts and business treasury
// (scripts/streaming-proof.ts, scripts/cashout-proof.ts, scripts/business-proof.ts). The fiat leg is always simulated.
const V5_OK: [string, string, string][] = [
  ["V5: salary vault gets XLM collateral", "e5745699521b1b4bd3ee3fb0a5c6523ff8b9dfa320ce0ee37fceab1fa567a668", "2000 XLM, the company keeps it earning until someone draws"],
  ["V5: sponsor starts a salary stream", "1292915f3a3abb3297bd2b97fc1aa76877cfa567c2ce9c73e7444f07ac9d5cf2", "40 USDC vesting ledger by ledger"],
  ["V5: employee draws earned salary", "9ff98368de6b5e2ae35ed05f07f35eb96dc5989b6130b8b6dfc8e27398e90ef7", "5 USDC borrowed from Blend at that moment, paid straight to the merchant"],
  ["V5: soft termination", "1ec31588a3a2712eb62f8ad76932b0f9c62d21389ad140747003fc6c2d1684d9", "earned amount stays drawable, vesting stops"],
  ["V5: sponsor repays the vault's Blend debt", "8dc7d40dd9d5659c255cd35aa070ebf179dfef2070baa0b0c0aa7ef5c54a64be", "debt cleared"],
  ["INR cash-out funded by a salary draw", "34af7271d928a5921ad04680a85ec618e170d6c4b5aa21e4692874fcc1a91163", "INR 500 = 5.3956019 USDC to the settlement wallet; bank leg simulated"],
  ["Local bank QR (VietQR sample) funded by a fresh Blend borrow", "a20a331744f835377c75ab37f34c3287e8d7e81a21d47f8247da128edccb8beb", "VND 250,000 = 9.607947 USDC; bank leg simulated"],
  ["Business: vendor invoice paid and recorded from the chain", "63c97da330685c06a9526305c9d1a2c5a56cfba4dff8fcd206a374aebf799fd3", "1.25 USDC, the same transaction cannot pay a second invoice"],
];
const V5_FAILED: [string, string, string][] = [
  ["Draw above what has been earned", "e4807dc03d273637add8511d7aa50351c6500afc48ce44f06b5faac209ac4b73", "Error #4 ExceedsVested"],
];
// What is real on Testnet and what stands in for a licensed partner.
const LIVE: [string, string, string][] = [
  ["Blend V2 borrow, repay and USDC transfer", "Live", "every hash on this page"],
  ["Reflector price checks and the 20% stressed health floor", "Live", "enforced by the vault contracts"],
  ["Zero-knowledge spend verification (V4)", "Live", "BLS12-381 Groth16 on Soroban; unaudited setup"],
  ["Passkey smart wallet (Passkey Kit)", "Live, experimental", "unaudited"],
  ["Swaps, anchor deposit and CCTP bridge", "Live", "Testnet exchange offers are thin, so its rate differs from the oracle; the anchor takes test money"],
  ["Local bank QR: reading the code and the rate", "Live", "Gaian sandbox parse and indicative rate when API keys are set, otherwise read in this app; Gaian's locked quote and orders are not used"],
  ["Local bank QR and INR payout: money reaching a bank", "Simulated", "status SETTLED_TESTNET_SANDBOX, SIM- reference, no fiat moves"],
  ["Exchange rate", "Live market rate", "Gaian indicative rate for bank QRs when keyed, else open.er-api.com; not a licensed FX quote"],
  ["Vendor and invoice details", "Encrypted in your browser", "the server stores ciphertext, a mask and a hash"],
];
const TOOLS: [string, string][] = [
  ["Reflector", "SEP-40 price feed behind the pools and every vault's oracle checks"],
  ["ZK on Soroban", "private card spends proven with Groth16 and verified with BLS12-381 host functions"],
  ["Passkey Kit", "sign in with Face ID or Windows Hello, fees paid for you"],
  ["Gaian v2", "server-side proxy for local bank QRs (PIX, VietQR, QRPh, PromptPay); sandbox settlement"],
];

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
              <td><a className="mono" href={hash.startsWith("0x") ? `https://sepolia.basescan.org/tx/${hash}` : X(hash)} target="_blank" rel="noreferrer">{hash.slice(0, 10)}…{hash.slice(-6)} ↗</a></td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** Shared Testnet proof tables used on both the public `/proof` page and the in-app `/app/proof` route. */
export function ProofContent() {
  const [tab, setTab] = useState(0);
  return (
    <>
      <Pills tabs={["Pay & business", "Private cards", "Shared credit", "Borrow & pay", "Loan moves", "Fund & bridge", "Live or simulated"]} tab={tab} onTab={setTab} />
      {tab === 0 && <div className="stack">
        <Table title="Streaming salary, fiat payouts and business treasury (V5)" rows={V5_OK} ok />
        <Table title="Streaming salary: a draw that reverted on chain" rows={V5_FAILED} />
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          V5 notes: the reference oracle is the same Reflector adapter the pool uses. A salary stream's storage lives about 29 days after it was last touched unless extended.
          Starting a new pay cycle early replaces the old one, and pay earned but not drawn is lost (the app asks first). Exchange rates by <a href="https://www.exchangerate-api.com" target="_blank" rel="noreferrer">Exchange Rate API</a>.
        </p>
      </div>}
      {tab === 1 && <div className="stack">
        <Table title="Private cards (V4): zero-knowledge spends and the agent loop" rows={PRIVATE_OK} ok />
        <Table title="Private cards (V4): spends that reverted on chain" rows={PRIVATE_FAILED} />
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          One confirmed spend on Testnet used <b>87.5M of the 400M CPU instruction limit (22%)</b> and <b>8.1 MB of 41.9 MB memory (19%)</b>; the network fee was 0.07 to 0.11 XLM.
          The verifier and circuit are unaudited, the trusted setup had one contributor, and the Testnet reference oracle is the same Reflector adapter the pool uses.
        </p>
      </div>}
      {tab === 2 && <div className="stack">
        <Table title="Shared Credit (V3): delegated credit lines that succeeded" rows={DELEGATE_OK} ok />
        <Table title="Shared Credit (V3): spends that reverted on chain" rows={DELEGATE_FAILED} />
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          V3 vault <span className="mono">{DELEGATE_VAULT}</span>. The live demo line is revoked after the last revert and 20 of 50 USDC is used. The vault is one shared position: the sponsor carries the liquidation risk, the delegate pays the XLM network fee, and the Testnet reference oracle is the same Reflector adapter the pool uses.
        </p>
      </div>}
      {tab === 3 && <div className="stack">
        <Table title="Pay, borrow and repay (CreditPayRouter) that succeeded" rows={CREDIT_OK} ok />
        <Table title="Payments that reverted on chain and rolled everything back" rows={CREDIT_FAILED} />
      </div>}
      {tab === 4 && <div className="stack">
        <Table title="Migrations that succeeded" rows={SUCCESS} ok />
        <Table title="Migrations that reverted on chain (as they should)" rows={FAILED} />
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
      </div>}
      {tab === 5 && <div className="stack">
        <Table title="Swap, buy and bridge (V6)" rows={FUND_OK} ok />
      </div>}
      {tab === 6 && <div className="stack">
        <section className="card">
          <div className="card-head"><h2>Ecosystem tools: Reflector + ZK on Soroban + Passkey Kit + Gaian v2</h2></div>
          <table className="cmp"><tbody>{TOOLS.map(([tool, use]) => <tr key={tool}><td><b>{tool}</b></td><td className="muted">{use}</td></tr>)}</tbody></table>
        </section>
        <section className="card">
          <div className="card-head"><h2>Live on Testnet, or simulated</h2></div>
          <table className="cmp">
            <thead><tr><th>Part</th><th>Status</th></tr></thead>
            <tbody>{LIVE.map(([part, status, note]) => <tr key={part}><td>{part}</td><td><span className={`badge ${status === "Simulated" ? "" : "ok"}`}>{status}</span> <span className="muted">{note}</span></td></tr>)}</tbody>
          </table>
        </section>
      </div>}
    </>
  );
}
