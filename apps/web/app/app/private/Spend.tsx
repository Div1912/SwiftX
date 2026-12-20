"use client";
// Spend & Agent tab: pay an address privately, or run one x402 agent cycle (402, critic, proof, gasless pay, data).
// The proof is built in this browser; the card secret never leaves it.
import { useEffect, useState } from "react";
import deploy from "../../../../cli/testnet.json";
import type { AgentEnv } from "../../../../../sdk/agent";
import { criticize, type CriticPolicy } from "../../../../../sdk/critic";
import { hasUsdcTrustline } from "../../../../../sdk/credit";
import { NET, addr, server } from "../../../../../sdk/positions";
import { i128 } from "../../../../../sdk/private";
import { executeCall } from "../../../../../sdk/tx";
import { decodeHeader, type PaymentRequired } from "../../../../../sdk/x402";
import { useApp } from "../../../lib/app-context";
import { parseCard, spentOfCard, type CardWallet, type Kept, type VaultSet } from "../../../lib/card-wallet";
import { Icon } from "../../../lib/icons";
import { Row, amt, parseUnits } from "../../../lib/ui";
import { varialSigner } from "../../../lib/wallet";
import { STATE_LABEL, fresh } from "./Cards";
import { Upload } from "./Upload";

const v4 = deploy.private;
const FEED = "/api/x402/stellar-alpha";
const AGENT_POLICY: CriticPolicy = { allowedMerchants: [v4.merchant], maxSingleTx: 5_0000000n, burstMax: 3, burstWindowSec: 600, minMarginBps: 500 };
const tx = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`;
const why = (e: unknown) => (e as Error).message.split("\n")[0];
const left = (c: Kept) => { const v = BigInt(c.limit) - spentOfCard(c); return v > 0n ? v : 0n; };

function agentEnv(card: Kept, wallet: CardWallet, policy: CriticPolicy, log: (l: string) => void): AgentEnv {
  let current = card;
  return {
    vaultId: card.vaultId, pool: deploy.pools.B, debtAsset: deploy.assets.USDC, networkPassphrase: NET.passphrase, server: server(),
    relayUrl: "/api/relay", artifacts: { wasm: "/zk/private_spend.wasm", zkey: "/zk/private_spend.zkey" }, policy,
    loadCard: async () => current, saveCard: async (c) => { current = c as Kept; await wallet.update(current); }, log,
  };
}

/** Steps of one run: `at` is the step in progress; `failed` marks it instead. */
function Steps({ steps, at, failed }: { steps: string[]; at: number; failed: boolean }) {
  return (
    <ul className="status" aria-live="polite">
      {steps.map((s, i) => <li key={s} className={i < at ? "done" : i === at ? (failed ? "fail" : "now") : ""}><span className="s" />{s}</li>)}
    </ul>
  );
}

export function Spend({ owner, wallet, set, onChanged, onIssue }: { owner: boolean; wallet: CardWallet; set: VaultSet | null; onChanged: () => void; onIssue: () => void }) {
  const [mode, setMode] = useState(0);
  const [pasted, setPasted] = useState("");
  const card = wallet.card;
  const state = card ? set?.states[card.secret] ?? "checking" : null;

  async function paste() {
    try { await wallet.add(parseCard(pasted)); setPasted(""); wallet.setNote(null); }
    catch (e) { wallet.setNote(why(e)); }
  }

  return (
    <div className="stack">
      {card ? (
        <div className="cardpill">
          <span className="lock-ico"><Icon name="credit" /></span>
          <div className="cardpill-name">
            {wallet.cards.length > 1
              ? <select aria-label="Selected card" value={wallet.selected} onChange={(e) => wallet.select(e.target.value)}>{wallet.cards.map((c) => <option key={c.secret} value={c.secret}>{c.nickname}</option>)}</select>
              : <b>{card.nickname}</b>}
            <span className="muted num">{amt(left(card), 7)} USDC left of {amt(BigInt(card.limit), 7)}</span>
          </div>
          <span className={`badge ${state === "active" ? "ok" : ""}`}>{STATE_LABEL[state!]}</span>
          <span className="chip">0 XLM Gasless</span>
          <Upload wallet={wallet} className="btn btn-ghost btn-sm" />
        </div>
      ) : (
        <div className="gate">
          <span className="lock-ico"><Icon name="credit" /></span>
          <h2>{wallet.locked ? "Your saved card is encrypted" : "Choose a card to spend with"}</h2>
          <p>{wallet.locked ? "One wallet signature opens it in this tab." : "Both flows below pay from a private card."}</p>
          <div className="actions" style={{ margin: 0 }}>
            {wallet.locked && <button className="btn btn-primary" onClick={() => wallet.unlock().catch((e) => wallet.setNote(why(e)))}>Unlock my cards</button>}
            {owner && <button className="btn btn-primary" onClick={onIssue}>Issue a card in Cards tab</button>}
            <Upload wallet={wallet} className={`btn ${wallet.locked || owner ? "btn-ghost" : "btn-primary"}`} />
          </div>
        </div>
      )}
      <details className="details">
        <summary>Advanced: Paste JSON</summary>
        <div className="details-body">
          <textarea rows={3} className="mono paste" aria-label="Card JSON" value={pasted} onChange={(e) => setPasted(e.target.value)} />
          <button className="btn btn-ghost btn-sm" disabled={!pasted} onClick={paste}>Use this card</button>
        </div>
      </details>

      <div className="seg" style={{ justifySelf: "start" }}>
        {["Private pay", "x402 agent"].map((m, i) => <button key={m} className={mode === i ? "on" : ""} onClick={() => setMode(i)}>{m}</button>)}
      </div>
      <div hidden={mode !== 0}><PrivatePay wallet={wallet} set={set} onChanged={onChanged} /></div>
      <div hidden={mode !== 1}><Agent wallet={wallet} set={set} onChanged={onChanged} /></div>
    </div>
  );
}

const PAY_STEPS = ["Proving BLS12-381", "Gasless Relay", "Confirmed"];

function PrivatePay({ wallet, set, onChanged }: { wallet: CardWallet; set: VaultSet | null; onChanged: () => void }) {
  const card = wallet.card;
  const [to, setTo] = useState(""), [amount, setAmount] = useState(""), [memo, setMemo] = useState("");
  const [at, setAt] = useState(-1), [failed, setFailed] = useState(false), [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null), [sent, setSent] = useState<{ hash: string; ms: number } | null>(null);
  const value = parseUnits(amount, 7);
  const badTo = !!to && !/^[GC][A-Z2-7]{55}$/.test(to.trim());
  const active = !!card && set?.states[card.secret] === "active";
  const ready = active && !!to && !badTo && value !== null && value > 0n && value <= left(card!) && !busy;

  async function pay() {
    setBusy(true); setErr(null); setSent(null); setFailed(false); setAt(0);
    try {
      const recipient = to.trim();
      if (recipient.startsWith("G") && !(await hasUsdcTrustline(recipient))) throw new Error("That wallet has no USDC trustline, so it cannot receive USDC.");
      const { zkPay } = await import("../../../../../sdk/agent");
      // You picked the recipient and amount yourself, so the agent's allowlist and margin rules do not apply here.
      const policy: CriticPolicy = { allowedMerchants: [recipient], maxSingleTx: left(card!), burstMax: 5, burstWindowSec: 600, minMarginBps: -10_000 };
      const env = agentEnv(fresh(card!, set), wallet, policy, (l) => l.startsWith("sending") && setAt(1));
      const r = await zkPay(env, { recipient, amount: value!, expectedRevenue: value!, merchantName: "Direct payment", category: "transfer", invoiceId: `pay-${Math.floor(Date.now() / 1000)}`, notes: memo });
      if (!r.ok) { setFailed(true); return setErr(r.error); }
      setAt(3); setSent({ hash: r.transaction, ms: r.proveMs }); setAmount(""); setMemo(""); onChanged();
    } catch (e) { setFailed(true); setErr(why(e)); } finally { setBusy(false); }
  }

  return (
    <div className="app-grid">
      <section className="card">
        <div className="card-head"><h2>Private Pay</h2></div>
        <label className="field"><span className="field-l">Recipient address</span><span className="field-in"><input className="mono" value={to} placeholder="G… or C…" onChange={(e) => setTo(e.target.value)} /></span>{badTo && <span className="field-h">That is not a Stellar address.</span>}</label>
        <label className="field"><span className="field-l">Amount{card && <span className="field-max">Card has {amt(left(card), 7)}</span>}</span><span className="field-in"><input className="num" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} /><span className="unit">USDC</span></span></label>
        <label className="field"><span className="field-l">Encrypted memo</span><span className="field-in"><input value={memo} maxLength={200} placeholder="Only the vault sponsor can read this" onChange={(e) => setMemo(e.target.value)} /></span></label>
        <button className="btn btn-accent wide" disabled={!ready} onClick={pay}>{busy ? "Paying…" : "Pay Privately"}</button>
        {!active && card && <p className="muted" style={{ marginBottom: 0 }}>This card cannot spend right now.</p>}
      </section>
      <aside className="stack">
        <section className="card">
          <div className="card-head"><h2>Progress</h2></div>
          <Steps steps={PAY_STEPS} at={at} failed={failed} />
          {err && <div className="alert alert-bad">{err}</div>}
          {sent && <div className="alert alert-ok">Paid. Proof built in {(sent.ms / 1000).toFixed(1)} s. <a href={tx(sent.hash)} target="_blank" rel="noreferrer">View on Stellar Expert ↗</a></div>}
          {at < 0 && <p className="muted" style={{ margin: "8px 0 0", fontSize: 13 }}>The first payment loads the prover, about 13 MB.</p>}
        </section>
        <section className="card">
          <Row k="Card limit and balance" v="Hidden" />
          <Row k="Memo" v="Encrypted" />
          <Row k="Network fee for you" v="0 XLM" />
        </section>
      </aside>
    </div>
  );
}

const AGENT_STEPS = ["402 Challenge", "Policy + ZK Proof", "Gasless Pay & Unlock", "Unlocked Report"];
interface Report { at?: string; pools?: { pool: string; usdcBorrowApy: string; xlmSupplyApy: string; usdcUtilization: string }[] }

function Agent({ wallet, set, onChanged }: { wallet: CardWallet; set: VaultSet | null; onChanged: () => void }) {
  const { address, load } = useApp();
  const card = wallet.card;
  const [terms, setTerms] = useState<PaymentRequired | null>(null);
  const [revenue, setRevenue] = useState("2.50");
  const [at, setAt] = useState(-1), [failed, setFailed] = useState(false), [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<{ hash: string | null; data: Report; amount: bigint; paid: boolean } | null>(null);
  const [repaid, setRepaid] = useState<string | null>(null);
  const vault = card?.vaultId ?? v4.vault;
  const feed = vault === v4.vault ? FEED : `${FEED}?vault=${vault}`; // the feed asks for a payment from this card's vault

  const challenge = async () => {
    const r = await fetch(feed);
    const h = r.headers.get("PAYMENT-REQUIRED");
    if (r.status !== 402 || !h) throw new Error(`The feed answered ${r.status} instead of HTTP 402.`);
    const body = decodeHeader<PaymentRequired>(h);
    setTerms(body);
    return body;
  };
  useEffect(() => { challenge().catch((e) => setErr(why(e))); }, [feed]); // eslint-disable-line react-hooks/exhaustive-deps

  const price = terms ? BigInt(terms.accepts[0].amount) : 2_0000000n;
  const expected = parseUnits(revenue, 7) ?? 0n;
  const verdict = criticize(AGENT_POLICY, {
    merchant: v4.merchant, amount: price, expectedRevenue: expected, estimatedCost: price / 10_000_000n,
    remaining: card ? left(card) : price, recentSpends: card?.recent ?? [], now: Math.floor(Date.now() / 1000),
  });
  const active = !!card && set?.states[card.secret] === "active";

  async function run() {
    setBusy(true); setErr(null); setResult(null); setRepaid(null); setFailed(false); setAt(0);
    try {
      await challenge();
      setAt(1);
      const { payX402 } = await import("../../../../../sdk/agent");
      const env = agentEnv(fresh(card!, set), wallet, AGENT_POLICY, (l) => l.startsWith("sending") && setAt(2));
      const r = await payX402(env, { url: new URL(feed, window.location.origin).href, expectedRevenue: expected });
      if (!r.ok) { setFailed(true); return setErr(r.error); }
      setAt(4); setResult({ hash: r.transaction, data: r.data as Report, amount: r.amount, paid: r.paid }); onChanged();
    } catch (e) { setFailed(true); setErr(why(e)); } finally { setBusy(false); }
  }
  async function repay() {
    setBusy(true); setErr(null);
    try {
      const r = await executeCall(vault, "repay", [addr(address), i128(result!.amount)], address, varialSigner);
      if (r.status !== "confirmed") return setErr(r.error ?? "The repayment did not go through. Nothing changed.");
      setRepaid(r.hash);
      await fetch("/api/v4/records", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "repay", hash: r.hash, vault }) });
      await load(); onChanged();
    } catch (e) { setErr(why(e)); } finally { setBusy(false); }
  }

  return (
    <div className="app-grid">
      <div className="stack">
        <section className="card">
          <div className="card-head"><h2>Stellar Market Alpha Feed</h2><span className="badge ok">Live</span></div>
          <div className="feed-chips"><span className="chip">{amt(price, 7)} USDC</span><span className="chip">HTTP 402</span><span className="chip">Gasless ZK</span></div>
          <p className="muted" style={{ margin: "10px 0 0" }}>Borrow and supply rates of both Testnet Blend pools. The agent pays per request, only if the job is worth it.</p>
          <details className="details">
            <summary>View technical 402 payload</summary>
            <div className="details-body"><pre className="mono code">{terms ? JSON.stringify(terms, null, 2) : "Not loaded yet."}</pre></div>
          </details>
        </section>
        <section className="card">
          <div className="card-head"><h2>Job margin</h2><span className={`badge ${verdict.approved ? "ok" : ""}`}>Policy Critic: {verdict.approved ? "approved" : "refused"}</span></div>
          <label className="field"><span className="field-l">Expected revenue of the job</span><span className="field-in"><input className="num" inputMode="decimal" value={revenue} onChange={(e) => setRevenue(e.target.value)} /><span className="unit">USDC</span></span></label>
          <Row k="API cost" v={`${amt(price, 7)} USDC`} />
          <Row k="Expected margin" v={`${(verdict.marginBps / 100).toFixed(1)}%`} />
          {!verdict.approved && <div className="alert alert-warn">{verdict.reasons.join("; ")}</div>}
          <button className="btn btn-accent wide" disabled={!active || !verdict.approved || busy} onClick={run}>{busy && at >= 0 ? "Running…" : "Run Agent Cycle"}</button>
          {!active && <p className="muted" style={{ marginBottom: 0 }}>{card ? "This card cannot spend right now." : "Choose a card above first."}</p>}
        </section>
      </div>
      <aside className="stack">
        <section className="card">
          <div className="card-head"><h2>Agent timeline</h2></div>
          <Steps steps={AGENT_STEPS} at={at} failed={failed} />
          {err && <div className="alert alert-bad">{err}</div>}
        </section>
        {result && (
          <section className="card">
            <div className="card-head"><h2>Unlocked report</h2>{result.hash && <a href={tx(result.hash)} target="_blank" rel="noreferrer">Explorer ↗</a>}</div>
            {!result.paid && <p className="muted" style={{ marginTop: 0 }}>Delivered for a payment made earlier. Nothing new was spent.</p>}
            {(result.data.pools ?? []).map((p) => <Row key={p.pool} k={`Pool ${p.pool}`} v={`borrow ${Number.parseFloat(p.usdcBorrowApy).toFixed(2)}% · used ${Number.parseFloat(p.usdcUtilization).toFixed(1)}%`} />)}
            <details className="details"><summary>Raw report</summary><div className="details-body"><pre className="mono code">{JSON.stringify(result.data, null, 2)}</pre></div></details>
            {repaid
              ? <div className="alert alert-ok">Repaid from revenue. <a href={tx(repaid)} target="_blank" rel="noreferrer">View ↗</a></div>
              : <button className="btn btn-ghost wide" disabled={busy} onClick={repay}>Repay {amt(result.amount, 7)} USDC from revenue (your wallet)</button>}
          </section>
        )}
      </aside>
    </div>
  );
}
