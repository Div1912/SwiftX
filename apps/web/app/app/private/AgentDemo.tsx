"use client";
// The closed loop in the browser: 402, critic, proof (built here), gasless spend, data, then repayment from revenue.
// The card file is encrypted with a wallet signature before it is saved; no server ever sees its secret.
import { useEffect, useState } from "react";
import deploy from "../../../../cli/testnet.json";
import type { CardFile } from "../../../../../sdk/card";
import { NET, addr, fmt, parseUnits, server } from "../../../../../sdk/positions";
import { i128 } from "../../../../../sdk/private";
import { executeCall } from "../../../../../sdk/tx";
import { decodeHeader, type PaymentRequired } from "../../../../../sdk/x402";
import { useApp } from "../../../lib/app-context";
import { varialSigner } from "../../../lib/wallet";
import { money } from "../../../lib/StatementTable";
import { getSaved, openCard, putSaved, sealCard } from "../../../lib/saved";

const KEY = "switch:v4:card";
const URL_PATH = "/api/x402/stellar-alpha";
const v4 = deploy.private;
const tx = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`;
// A plain copy stays in the browser only until the encrypted one is in the database.
const stored = (): CardFile | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? "null"); } catch { return null; } };

export function AgentDemo() {
  const { address, load } = useApp();
  const [terms, setTerms] = useState<PaymentRequired | null>(null);
  const [card, setCard] = useState<CardFile | null>(null);
  const [pasted, setPasted] = useState(""), [revenue, setRevenue] = useState("2.50");
  const [log, setLog] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [paid, setPaid] = useState<{ tx: string; data: unknown; amount: bigint } | null>(null);
  const [repaid, setRepaid] = useState<string | null>(null);
  const say = (l: string) => setLog((p) => [...p, l]);
  const [sealed, setSealed] = useState("");
  useEffect(() => {
    if (!address) return;
    const local = stored();
    setCard(local); setSealed("");
    if (local) void persist(local); // saved by an earlier version, or the database was unreachable last time
    else getSaved(address, "card", KEY).then((s) => setSealed(s ?? ""));
  }, [address]); // eslint-disable-line react-hooks/exhaustive-deps

  async function persist(c: CardFile) {
    localStorage.setItem(KEY, JSON.stringify(c)); setCard(c);
    if (address.startsWith("C")) return; // a passkey wallet cannot encrypt it, so it stays here
    try { if (await putSaved(address, "card", await sealCard(address, JSON.stringify(c)))) localStorage.removeItem(KEY); }
    catch { say("The card is kept in this browser until you let the wallet encrypt it."); }
  }
  async function openSaved() {
    try { setCard(JSON.parse(await openCard(address, sealed)) as CardFile); }
    catch (e) { say((e as Error).message.split("\n")[0] || "That saved card could not be opened with this wallet."); }
  }
  async function forget() {
    if (!confirm("Remove this card? Without its file it cannot be restored.")) return;
    localStorage.removeItem(KEY); setCard(null); setSealed("");
    await putSaved(address, "card", "");
  }

  async function ask() {
    setLog([]); setPaid(null); setRepaid(null);
    const r = await fetch(URL_PATH);
    const h = r.headers.get("PAYMENT-REQUIRED");
    const body = h ? decodeHeader<PaymentRequired>(h) : null;
    if (r.status !== 402 || !body) return say(`Unexpected answer ${r.status}`);
    setTerms(body);
    say(`HTTP 402: ${fmt(BigInt(body.accepts[0].amount), 7)} USDC to ${body.accepts[0].payTo.slice(0, 6)}… for "${body.resource.description}"`);
  }
  function addCard() {
    try {
      const c = JSON.parse(pasted) as CardFile;
      if (c.vaultId !== v4.vault || !c.secret || !c.activeLeaves || !c.viewPublicKey) throw new Error();
      setPasted(""); void persist(c);
    } catch { say("That is not a card file for this vault."); }
  }
  async function run() {
    setBusy(true); setRepaid(null);
    try {
      say("Loading the prover (about 13 MB the first time)…");
      const { payX402 } = await import("../../../../../sdk/agent");
      const price = BigInt(terms!.accepts[0].amount);
      let current = card!;
      const r = await payX402({
        vaultId: v4.vault, pool: deploy.pools.B, debtAsset: deploy.assets.USDC, networkPassphrase: NET.passphrase, server: server(),
        relayUrl: "/api/relay", artifacts: { wasm: "/zk/private_spend.wasm", zkey: "/zk/private_spend.zkey" },
        policy: { allowedMerchants: [v4.merchant], maxSingleTx: 5_0000000n, burstMax: 3, burstWindowSec: 600, minMarginBps: 500 },
        loadCard: async () => current, saveCard: async (c) => { current = c; await persist(c); }, log: say,
      }, { url: new URL(URL_PATH, window.location.origin).href, expectedRevenue: parseUnits(revenue, 7) ?? 0n });
      if (!r.ok) return say(`Stopped at ${r.stage}: ${r.error}`);
      if (r.verdict) say(`Policy Critic approved (margin ${r.verdict.marginBps} bps)`);
      say("Paid and verified on chain; the data is unlocked.");
      if (r.transaction) setPaid({ tx: r.transaction, data: r.data, amount: r.amount });
    } catch (e) { say((e as Error).message.split("\n")[0]); } finally { setBusy(false); }
  }
  async function repay() {
    setBusy(true);
    try {
      const r = await executeCall(v4.vault, "repay", [addr(address), i128(paid!.amount)], address, varialSigner);
      if (r.status !== "confirmed") return say(r.error ?? "The repayment did not go through. Nothing changed.");
      setRepaid(r.hash); say("Debt repaid from revenue.");
      await fetch("/api/v4/records", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "repay", hash: r.hash }) });
      await load();
    } catch (e) { say((e as Error).message.split("\n")[0]); } finally { setBusy(false); }
  }

  return (
    <div style={{ display: "grid", gap: 16, marginTop: 16 }}>
      <section className="card">
        <div className="card-head"><h2>1. The agent asks for paid data</h2></div>
        <button className="btn btn-primary btn-sm" disabled={busy} onClick={ask}>Request /api/x402/stellar-alpha</button>
        {terms && <pre className="mono" style={{ whiteSpace: "pre-wrap", fontSize: 12 }}>{JSON.stringify(terms.accepts[0], null, 2)}</pre>}
      </section>
      <section className="card">
        <div className="card-head"><h2>2. It pays with its private card</h2></div>
        {!card && sealed && <p style={{ margin: "0 0 10px" }}>You have a saved card. <button className="btn btn-ghost btn-sm" onClick={openSaved}>Open it with your wallet</button></p>}
        {card ? (
          <p style={{ margin: "0 0 10px" }}>Card “{card.nickname}”, {money(BigInt(card.limit) - BigInt(card.state?.spent ?? "0"))} left of {money(BigInt(card.limit))}. <button className="btn btn-ghost btn-sm" onClick={forget}>Forget card</button></p>
        ) : (
          <>
            <p className="muted" style={{ margin: "0 0 8px" }}>Paste the card file the sponsor gave the agent. It holds the card secret, so only an encrypted copy is saved.</p>
            <textarea rows={4} className="mono" style={{ width: "100%", display: "block", marginBottom: 8, border: "1px solid var(--color-line)", borderRadius: 10, padding: "6px 10px", background: "transparent" }} value={pasted} onChange={(e) => setPasted(e.target.value)} aria-label="Card file" />
            <button className="btn btn-ghost btn-sm" disabled={!pasted} onClick={addCard}>Use this card</button>
          </>
        )}
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <label className="muted">Expected revenue of the job <input value={revenue} onChange={(e) => setRevenue(e.target.value)} style={{ width: 80, border: "1px solid var(--color-line)", borderRadius: 10, padding: "6px 10px", background: "transparent" }} inputMode="decimal" /> USDC</label>
          <button className="btn btn-primary btn-sm" disabled={busy || !card || !terms} onClick={run}>{busy ? "Working…" : "Check, prove and pay"}</button>
        </div>
      </section>
      {paid && (
        <section className="card">
          <div className="card-head"><h2>3. Data unlocked, then the debt is repaid</h2></div>
          <p>Spend: <a className="mono" href={tx(paid.tx)} target="_blank" rel="noreferrer">{paid.tx.slice(0, 12)}…</a></p>
          <pre className="mono" style={{ whiteSpace: "pre-wrap", fontSize: 12 }}>{JSON.stringify(paid.data, null, 2)}</pre>
          {repaid ? <p>Repaid: <a className="mono" href={tx(repaid)} target="_blank" rel="noreferrer">{repaid.slice(0, 12)}…</a></p>
            : <button className="btn btn-primary btn-sm" disabled={busy} onClick={repay}>Repay {money(paid.amount)} from revenue (your wallet)</button>}
        </section>
      )}
      {log.length > 0 && <section className="card" aria-live="polite">{log.map((l, i) => <p key={i} style={{ margin: "2px 0" }}>{l}</p>)}</section>}
    </div>
  );
}
