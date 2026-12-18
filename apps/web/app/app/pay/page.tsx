"use client";
import { useEffect, useMemo, useState } from "react";
import { StrKey, nativeToScVal } from "@stellar/stellar-sdk";
import deploy from "../../../../cli/testnet.json";
import { CREDIT_EXPIRY_LEDGERS, DEFAULT_STRESS, USDC_CLASSIC, creditPayToScVal, hasUsdcTrustline, quotePay, readMarket, type CreditPayIntent, type Market } from "../../../../../sdk/credit";
import { addr, parseUnits, server } from "../../../../../sdk/positions";
import { CREDIT_ERRORS } from "../../../../../sdk/tx";
import { POOLS, POOL_B, USDC, XLM, poolLabel, useApp } from "../../../lib/app-context";
import { AmountField, Details, HfBadge, PageHead, Row, TxPanel, amt, hfText, useTx } from "../../../lib/ui";

const ROUTERS = deploy.credit.routers as Record<string, string>;
const letter = (pool: string) => (pool === deploy.pools.A ? "A" : "B");
const validAddr = (a: string) => StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a);

export default function Pay() {
  const { address, risk, balances, load } = useApp();
  const [pool, setPool] = useState<string>(POOL_B);
  const [recipient, setRecipient] = useState("");
  const [amountText, setAmountText] = useState("");
  const [useCash, setUseCash] = useState(true);
  const [market, setMarket] = useState<Market | null>(null);
  const [mErr, setMErr] = useState<string | null>(null);
  const tx = useTx(address, async () => { await load(); setAmountText(""); });

  useEffect(() => {
    let live = true;
    setMarket(null); setMErr(null);
    readMarket(pool, XLM, USDC).then((m) => live && setMarket(m)).catch((e) => live && setMErr((e as Error).message.split("\n")[0]));
    return () => { live = false; };
  }, [pool]);

  // A G-address can only receive USDC with a trustline: check it before the user signs anything (contracts need none).
  const [noTrust, setNoTrust] = useState(false);
  useEffect(() => {
    const to = recipient.trim();
    setNoTrust(false);
    if (!StrKey.isValidEd25519PublicKey(to)) return;
    let live = true;
    hasUsdcTrustline(to).then((ok) => live && setNoTrust(!ok)).catch(() => {});
    return () => { live = false; };
  }, [recipient]);

  const rk = pool === deploy.pools.A ? risk.a : risk.b;
  const payment = amountText.trim() === "" ? 0n : parseUnits(amountText, 7);
  const quote = useMemo(() => (market && rk && balances && payment !== null ? quotePay(payment, balances.usdc, rk.lines, market, DEFAULT_STRESS, useCash) : null), [market, rk, balances, payment, useCash]);

  const problems: string[] = [];
  if (payment === null) problems.push("Amount must be a number like 40");
  if (recipient && !validAddr(recipient.trim())) problems.push("Recipient must be a Stellar address (G… or C…)");
  if (recipient.trim() === address) problems.push("You cannot pay yourself");
  if (noTrust) problems.push(`This recipient cannot receive the USDC used by these pools yet. It needs a trustline to the Testnet USDC issued by ${USDC_CLASSIC.issuer.slice(0, 6)}…${USDC_CLASSIC.issuer.slice(-4)}. A USDC from another issuer is a different token. In Freighter: Add token, then paste USDC:${USDC_CLASSIC.issuer}`);
  if (quote && !quote.ok && (payment ?? 0n) > 0n) {
    if (quote.reasons.some((r) => r.startsWith("needs"))) problems.push(`You would borrow ${amt(quote.split.borrow, 7, 4)} USDC but the safe limit is ${amt(quote.eligible, 7, 4)} USDC`);
    problems.push(...quote.reasons.filter((r) => !r.startsWith("needs")));
  }
  const ready = !!quote && quote.ok && problems.length === 0 && recipient.trim() !== "" && (payment ?? 0n) > 0n && !tx.running;
  const credit = quote?.split.route === "credit";

  async function submit() {
    if (!ready || !quote || payment === null) return;
    const to = recipient.trim();
    const note = `Paid ${amt(payment, 7, 4)} USDC to ${to.slice(0, 5)}…${to.slice(-4)}${credit ? ` (borrowed ${amt(quote.split.borrow, 7, 4)} on ${poolLabel(pool)})` : ""}`;
    if (!credit) { // enough cash: a normal wallet transfer, no lending involved
      await tx.run(USDC, "transfer", [addr(address), addr(to), nativeToScVal(payment, { type: "i128" })], "pay", note);
      return;
    }
    const ledger = (await server().getLatestLedger()).sequence;
    const intent: CreditPayIntent = {
      borrower: address, recipient: to, pool, debt_asset: USDC, payment_amount: payment, cash_amount: quote.split.cash, borrow_amount: quote.split.borrow,
      max_final_debt: quote.finalDebt + quote.finalDebt / 1000n + 1000n, shock_bps: DEFAULT_STRESS.shockBps, min_stress_hf: DEFAULT_STRESS.minHf, expiry_ledger: ledger + CREDIT_EXPIRY_LEDGERS,
    };
    await tx.run(ROUTERS[letter(pool)], "borrow_and_pay", [creditPayToScVal(intent)], "pay", note, CREDIT_ERRORS);
  }

  return (
    <>
      <PageHead title="Pay" sub="Pay anyone in USDC. If your wallet cash is short, the rest is borrowed against your collateral in the same transaction." />
      <div className="app-grid">
        <section className="card">
          <div className="card-head"><h2>New payment</h2></div>
          <div className="seg">
            {POOLS.map((p) => <button key={p.id} className={pool === p.id ? "on" : ""} onClick={() => { setPool(p.id); tx.reset(); }} disabled={tx.running}>{p.label}</button>)}
          </div>
          <label className="field">
            <span className="field-l">Recipient</span>
            <span className="field-in"><input className="font-mono !text-[14px]" placeholder="G… or C… address" value={recipient} onChange={(e) => { setRecipient(e.target.value); tx.reset(); }} disabled={tx.running} /></span>
          </label>
          <AmountField label="Amount to pay" unit="USDC" value={amountText} onChange={(v) => { setAmountText(v); tx.reset(); }}
            max={balances ? `${amt(balances.usdc, 7)} USDC in wallet` : undefined} disabled={tx.running}
            hint={<label className="consent !my-0"><input type="checkbox" checked={useCash} onChange={(e) => setUseCash(e.target.checked)} /><span>Use my wallet cash first</span></label>} />
          {mErr && <div className="alert alert-bad">{mErr}</div>}
          {problems.map((p) => <div key={p} className="alert alert-bad">{p}</div>)}
          <button className="btn btn-accent wide" onClick={submit} disabled={!ready}>
            {tx.running ? "Working…" : (payment ?? 0n) === 0n ? "Enter an amount" : credit ? "Pay with cash + credit" : "Pay with Freighter"}
          </button>
          <TxPanel tx={tx} done="Payment confirmed" />
        </section>

        <aside className="stack">
          <section className="card">
            <div className="card-head"><h2>Quote · {poolLabel(pool)}</h2></div>
            {!quote ? <div className="empty">{mErr ? "Could not read the pool." : "Reading live prices…"}</div> : (
              <>
                <Row k="Recipient gets" v={`${amt(payment ?? 0n, 7, 4)} USDC`} strong />
                <Row k="From your wallet" v={`${amt(quote.split.cash, 7, 4)} USDC`} />
                <Row k="Borrowed" v={`${amt(quote.split.borrow, 7, 4)} USDC`} />
                {credit ? (
                  <>
                    <div className="mini-l mt-3">Health after a {Number(DEFAULT_STRESS.shockBps) / 100}% price drop (minimum {hfText(DEFAULT_STRESS.minHf)})</div>
                    <HfBadge hf={quote.stressedAfter} />
                    <Row k="Health after" v={hfText(quote.hfAfter)} />
                    <Row k="Total debt after" v={`${amt(quote.finalDebt, 7, 4)} USDC`} />
                    <Row k="Safe borrow limit" v={`${amt(quote.eligible, 7, 4)} USDC`} />
                  </>
                ) : (payment ?? 0n) > 0n && <p className="muted mt-3 text-sm">Your wallet covers this. It is sent as a normal transfer, with no borrowing.</p>}
                <Details title="Advanced details">
                  {credit && <p className="mono">Router {ROUTERS[letter(pool)]}</p>}
                  <p className="mono">Pool {pool}</p>
                  <p className="muted text-[13px]">{credit ? "One transaction, one signature: Blend Borrow to your wallet, then your wallet pays the recipient. The router never holds funds and needs no approval. The contract re-checks fresh prices, your debt cap and the price-drop limit, and reverts everything if any fails." : "A plain USDC transfer from your wallet."}</p>
                </Details>
              </>
            )}
          </section>
        </aside>
      </div>
    </>
  );
}
