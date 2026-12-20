"use client";
// Buy with a Stellar anchor: sign in to it with the wallet (SEP-10), pay on the anchor's own page (SEP-24) and watch
// the asset arrive on chain. Nothing is simulated by this app: every status comes from the anchor.
import Link from "next/link";
import { useEffect, useState } from "react";
import { Asset } from "@stellar/stellar-sdk";
import { verifyChallenge, type AnchorAsset, type AnchorTx } from "../../../../../sdk/sep24";
import { executeClassic, trustlineOp } from "../../../../../sdk/tx";
import { useApp } from "../../../lib/app-context";
import { AmountField } from "../../../lib/ui";
import { varialSigner } from "../../../lib/wallet";
import { NET } from "../../../../../sdk/positions";
import { readHoldings, SWAP_ASSETS, type SwapCode } from "../../../../../sdk/swap";

interface Info { domain: string; signingKey: string; assets: AnchorAsset[]; fee: boolean }
const name = (code: string) => (code === "native" ? "XLM" : code);
const STEPS: [string, string][] = [["incomplete", "Waiting for you on the anchor's page"], ["pending_user_transfer_start", "Anchor is waiting for your payment"], ["pending_anchor", "Anchor is processing"], ["pending_stellar", "Sending on Stellar"], ["completed", "Arrived in your wallet"]];
const FAILED = new Set(["error", "expired", "refunded", "no_market", "too_small", "too_large"]);

const api = async <T,>(url: string, init?: RequestInit): Promise<T> => {
  const r = await fetch(url, init);
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? "The request did not go through.");
  return j;
};

export default function BuyForm() {
  const { address, load } = useApp();
  const [info, setInfo] = useState<Info | null>(null);
  const [code, setCode] = useState("native"), [amount, setAmount] = useState("");
  const [trusted, setTrusted] = useState<boolean | null>(null), [tick, setTick] = useState(0);
  const [busy, setBusy] = useState<string | null>(null), [err, setErr] = useState<string | null>(null);
  const [job, setJob] = useState<{ id: string; url: string; jwt: string; code: string } | null>(null);
  const [status, setStatus] = useState<AnchorTx | null>(null);

  useEffect(() => { api<Info>("/api/sep24/info").then(setInfo).catch((e) => setErr((e as Error).message)); }, []);
  const asset = info?.assets.find((a) => a.code === code) ?? null;

  // Can the wallet hold what it is about to buy? XLM always; anything else needs a trustline first.
  useEffect(() => {
    if (code === "native") { setTrusted(true); return; }
    let live = true;
    setTrusted(null);
    const key = (Object.keys(SWAP_ASSETS) as SwapCode[]).find((c) => SWAP_ASSETS[c].code === code && SWAP_ASSETS[c].issuer === asset?.issuer);
    readHoldings(address).then((h) => live && setTrusted(!!key && h.balances[key] !== undefined)).catch(() => live && setErr("Could not read your balances."));
    return () => { live = false; };
  }, [address, code, asset?.issuer, tick]);

  // Ask the anchor how the deposit is going, until it ends.
  useEffect(() => {
    if (!job) return;
    let live = true, done = false;
    const ask = async () => {
      if (done) return;
      try {
        const s = await api<AnchorTx>(`/api/sep24/transaction?id=${job.id}`, { headers: { Authorization: `Bearer ${job.jwt}` } });
        if (!live) return;
        setStatus(s); setErr(null);
        if (s.status === "completed" || FAILED.has(s.status)) { done = true; if (s.status === "completed") await load(); }
      } catch (e) { if (live) setErr((e as Error).message); }
    };
    ask();
    const id = setInterval(ask, 4000);
    return () => { live = false; clearInterval(id); };
  }, [job, load]);

  async function addTrust() {
    if (!asset?.issuer) return;
    setBusy("Adding the trustline…"); setErr(null);
    try {
      const r = await executeClassic(trustlineOp(new Asset(asset.code, asset.issuer)), address, varialSigner);
      if (r.status === "confirmed") setTick((t) => t + 1); else setErr(r.error ?? "The trustline was not added.");
    } catch (e) { setErr((e as Error).message.split("\n")[0]); } finally { setBusy(null); }
  }

  async function buy() {
    if (!info || !asset) return;
    // Opened now, while this is still a click, so the browser does not block it.
    const popup = window.open("about:blank", "switch-anchor", "width=480,height=720");
    setErr(null); setStatus(null); setJob(null);
    try {
      setBusy("Sign in to the anchor in your wallet…");
      const c = await api<{ transaction: string }>(`/api/sep24/challenge?account=${address}`);
      verifyChallenge(c.transaction, info.signingKey, info.domain, address);
      const signed = await varialSigner(c.transaction, { networkPassphrase: NET.passphrase });
      const { token } = await api<{ token: string }>("/api/sep24/token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ transaction: signed }) });
      setBusy("Opening the anchor's page…");
      const d = await api<{ id: string; url: string }>("/api/sep24/interactive", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ asset_code: asset.code, account: address, ...(amount.trim() ? { amount: amount.trim() } : {}) }) });
      if (popup) popup.location.href = d.url;
      setJob({ ...d, jwt: token, code: asset.code });
    } catch (e) { popup?.close(); setErr((e as Error).message.split("\n")[0]); } finally { setBusy(null); }
  }

  const n = amount.trim() === "" ? null : Number(amount);
  const outside = !!asset && n !== null && !(n >= asset.min && n <= asset.max);
  const at = STEPS.findIndex(([s]) => s === status?.status);
  const done = status?.status === "completed";

  return (
    <section className="card">
      <div className="card-head"><h2>Buy with a Stellar anchor</h2>{info && <span className="muted" style={{ fontSize: 13 }}>{info.domain}</span>}</div>
      <p className="muted" style={{ fontSize: 13.5, marginTop: 0 }}>This is Stellar&apos;s Testnet reference anchor. You pay on its page with test money, and it sends the asset to your wallet on chain.</p>
      {!info ? (err ? <div className="alert alert-bad">{err}</div> : <div className="empty">Asking the anchor what it offers…</div>) : (
        <>
          <label className="field"><span className="field-l">What to buy</span><span className="field-in">
            <select value={code} onChange={(e) => { setCode(e.target.value); setJob(null); setStatus(null); setErr(null); }} disabled={!!busy}>
              {info.assets.map((a) => <option key={a.code} value={a.code}>{name(a.code)}{a.code === "USDC" ? " (Circle)" : ""}</option>)}
            </select></span></label>
          <AmountField label="Amount (optional, you can set it on the anchor's page)" unit={name(code)} value={amount} onChange={setAmount} disabled={!!busy}
            hint={asset ? `The anchor accepts ${asset.min} to ${asset.max} ${name(asset.code)}. Any fee it takes is shown on its page.` : undefined} />
          {outside && <div className="alert alert-bad">Enter an amount from {asset!.min} to {asset!.max}.</div>}
          {trusted === false ? (
            <button className="btn btn-accent wide" onClick={addTrust} disabled={!!busy}>{busy ?? `Add ${name(code)} trustline first`}</button>
          ) : (
            <button className="btn btn-accent wide" onClick={buy} disabled={!!busy || !asset || trusted === null || outside}>{busy ?? `Continue to ${info.domain}`}</button>
          )}
          {err && <div className="alert alert-bad">{err}</div>}
        </>
      )}

      {job && (
        <div className="buy-status">
          <ul className="status">
            {STEPS.map(([s, text], i) => <li key={s} className={done || i < at ? "done" : i === Math.max(at, 0) ? "now" : ""}><span className="s" />{text}</li>)}
          </ul>
          {status && FAILED.has(status.status) && <div className="alert alert-bad">The anchor ended this deposit: {status.status}. {status.message}</div>}
          {!done && <p style={{ fontSize: 13 }}>Page closed? <a href={job.url} target="_blank" rel="noreferrer">Open the anchor&apos;s page again ↗</a></p>}
          {done && status && (
            <div className="alert alert-ok">
              {status.amountOut} {name(job.code)} arrived.{status.amountIn && Number(status.amountIn) > Number(status.amountOut) ? ` You paid ${Number(status.amountIn)}; the anchor kept its fee from that.` : ""}
              {status.stellarTx && <><div className="mono" style={{ marginTop: 6 }}>{status.stellarTx}</div><a href={`https://stellar.expert/explorer/testnet/tx/${status.stellarTx}`} target="_blank" rel="noreferrer">View on Stellar Expert ↗</a></>}
            </div>
          )}
          {done && (
            <div className="actions">
              {job.code === "native" && <Link className="btn btn-primary btn-sm" href="/app/borrow?pool=B">Supply XLM as collateral</Link>}
              {job.code === "USDC" && <Link className="btn btn-primary btn-sm" href="/app/fund?tab=swap&mode=repay&from=CUSDC">Swap to Blend USDC and repay</Link>}
              {job.code !== "native" && job.code !== "USDC" && <Link className="btn btn-primary btn-sm" href="/app/fund">Swap it</Link>}
              {job.code === "USDC" && <Link className="btn btn-ghost btn-sm" href="/app/fund">Swap it</Link>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
