"use client";
// Follow one transfer: burn confirmed, Circle's attestation (polled every few seconds), then the mint on the other side.
import Link from "next/link";
import { useEffect, useState } from "react";
import { Asset } from "@stellar/stellar-sdk";
import deploy from "../../../../cli/testnet.json";
import { decodeMessage, forwarderMintCall, hookRecipient, to0x, type Attestation } from "../../../../../sdk/cctp";
import { CIRCLE_USDC, readHoldings } from "../../../../../sdk/swap";
import { executeCall, executeClassic, trustlineOp } from "../../../../../sdk/tx";
import { useApp } from "../../../lib/app-context";
import { saveTransfer, type Transfer } from "../../../lib/bridge-store";
import { claimOnEvm, evmChain, mintedOnEvm } from "../../../lib/evm";
import { varialSigner } from "../../../lib/wallet";
import { trim } from "./shared";

export const burnLink = (t: Transfer) => (t.direction === "out" ? `https://stellar.expert/explorer/testnet/tx/${t.burnTx}` : `${evmChain(t.chain).explorer}/tx/${t.burnTx}`);
export const mintLink = (t: Transfer) => (t.direction === "out" ? `${evmChain(t.chain).explorer}/tx/${t.mintTx}` : `https://stellar.expert/explorer/testnet/tx/${t.mintTx}`);

export default function Tracker({ transfer, onChange }: { transfer: Transfer; onChange: (t: Transfer) => void }) {
  const { address, load } = useApp();
  const [att, setAtt] = useState<Attestation | null>(null);
  const [recipient, setRecipient] = useState(transfer.direction === "in" ? null : transfer.recipient ?? null);
  const [trusted, setTrusted] = useState<boolean | null>(null), [tick, setTick] = useState(0);
  const [busy, setBusy] = useState<string | null>(null), [err, setErr] = useState<string | null>(null);
  const out = transfer.direction === "out", c = evmChain(transfer.chain);
  const [claimed, setClaimed] = useState(false);
  const done = !!transfer.mintTx || claimed;
  const source = out ? deploy.cctp.stellar.domain : c.domain;

  const finish = async (mintTx: string) => { const t = { ...transfer, mintTx }; saveTransfer(address, t); onChange(t); await load(); };

  useEffect(() => {
    let live = true, stop = false;
    const ask = async () => {
      if (stop) return;
      try {
        const r = await fetch(`/api/cctp/attestation?src=${source}&tx=${transfer.burnTx}`);
        const j = await r.json();
        if (!live) return;
        if (!r.ok) { setErr(j.error); return; }
        setAtt(j); setErr(null);
        if (j.status === "complete" && (!(out && transfer.forward) || j.forwardTx)) stop = true;
      } catch { /* the next round tries again */ }
    };
    ask();
    const id = setInterval(ask, 3000);
    return () => { live = false; clearInterval(id); };
  }, [transfer.burnTx, transfer.forward, source, out]);

  // Circle delivered it on the EVM side for us.
  useEffect(() => { if (out && att?.forwardTx && !transfer.mintTx) void finish(att.forwardTx); }, [att?.forwardTx]); // eslint-disable-line react-hooks/exhaustive-deps

  // Claimed earlier without us seeing the transaction: the destination chain remembers the message's nonce.
  useEffect(() => {
    if (!out || transfer.mintTx || att?.status !== "complete" || !att.message) return;
    let live = true;
    mintedOnEvm(transfer.chain, to0x(decodeMessage(att.message).nonce)).then((used) => {
      if (live && used && !att.forwardTx) { setClaimed(true); saveTransfer(address, { ...transfer, mintTx: "minted" }); }
    }).catch(() => {});
    return () => { live = false; };
  }, [out, att?.status, att?.message]); // eslint-disable-line react-hooks/exhaustive-deps

  // Inbound: who the message pays, and whether that account can hold Circle USDC.
  useEffect(() => {
    if (out || !att?.message) return;
    try { setRecipient(hookRecipient(decodeMessage(att.message).hookData)); } catch (e) { setErr((e as Error).message); }
  }, [out, att?.message]);
  useEffect(() => {
    if (out || !recipient) return;
    if (!recipient.startsWith("G")) { setTrusted(true); return; }
    let live = true;
    readHoldings(recipient).then((h) => live && setTrusted(h.balances.CUSDC !== undefined)).catch(() => {});
    return () => { live = false; };
  }, [out, recipient, tick]);

  const act = async (label: string, run: () => Promise<void>) => {
    setBusy(label); setErr(null);
    try { await run(); } catch (e) { setErr((e as Error).message.split("\n")[0]); } finally { setBusy(null); }
  };
  const addTrust = () => act("Adding the trustline…", async () => {
    const r = await executeClassic(trustlineOp(new Asset(CIRCLE_USDC.code, CIRCLE_USDC.issuer)), address, varialSigner);
    if (r.status !== "confirmed") throw new Error(r.error ?? "The trustline was not added.");
    setTick((t) => t + 1);
  });
  const claimStellar = () => act("Sign the mint in your wallet…", async () => {
    const call = forwarderMintCall(deploy.cctp.stellar.forwarder, att!.message!, att!.attestation!);
    const r = await executeCall(call.contract, call.fn, call.args, address, varialSigner);
    if (r.status !== "confirmed") throw new Error(r.error ?? "The mint did not go through.");
    await finish(r.hash);
  });
  const claimRelayed = () => act("Minting on Stellar…", async () => {
    const r = await fetch("/api/cctp/relay-mint", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: att!.message, attestation: att!.attestation }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    await finish(j.hash);
  });
  const claimEvm = () => act(`Confirm the claim on ${c.name}…`, async () => { await finish(await claimOnEvm(transfer.chain, att!.message as `0x${string}`, att!.attestation as `0x${string}`)); });

  const attested = att?.status === "complete" || done;
  const steps: [string, boolean][] = [[`Burn confirmed on ${out ? "Stellar" : c.name}`, true], ["Circle attestation", attested], [`Minted on ${out ? c.name : "Stellar"}`, done]];
  const now = steps.findIndex(([, ok]) => !ok);
  const value = att?.message ? trim(decodeMessage(att.message).amount * 10n) : transfer.amount;

  return (
    <div className="buy-status">
      <div className="kvrow strong"><span>{out ? `Stellar → ${c.name}` : `${c.name} → Stellar`}</span><b className="num">{value ? `${value} USDC` : ""}</b></div>
      <ul className="status">{steps.map(([text, ok], i) => <li key={text} className={ok ? "done" : i === now ? "now" : ""}><span className="s" />{text}</li>)}</ul>
      <p style={{ margin: 0, fontSize: 13 }}><a href={burnLink(transfer)} target="_blank" rel="noreferrer">Burn transaction ↗</a>{transfer.mintTx && <> · <a href={mintLink(transfer)} target="_blank" rel="noreferrer">Mint transaction ↗</a></>}</p>
      {!attested && <p className="muted" style={{ margin: 0, fontSize: 13 }}>Circle signs after the source chain is final enough: seconds for Fast, up to about 20 minutes for Standard from an EVM chain. You can leave and come back.</p>}
      {attested && !done && !out && (trusted === false
        ? recipient === address
          ? <button className="btn btn-accent wide" onClick={addTrust} disabled={!!busy}>{busy ?? "Add the Circle USDC trustline first"}</button>
          : <div className="alert alert-warn">The recipient {recipient?.slice(0, 6)}… has no Circle USDC trustline yet, so it cannot be minted.</div>
        : <div className="actions">
            <button className="btn btn-accent" onClick={claimRelayed} disabled={!!busy || trusted === null}>{busy ?? "Mint it for me (no fee)"}</button>
            <button className="btn btn-ghost" onClick={claimStellar} disabled={!!busy || trusted === null}>Claim with Varial</button>
          </div>)}
      {attested && !done && out && (transfer.forward
        ? <><p className="muted" style={{ margin: 0, fontSize: 13 }}>Circle is delivering it on {c.name}{att?.forwardState ? ` (${att.forwardState.toLowerCase()})` : ""}.</p><button className="btn btn-ghost btn-sm" onClick={claimEvm} disabled={!!busy}>{busy ?? "Claim with my EVM wallet instead"}</button></>
        : <button className="btn btn-accent wide" onClick={claimEvm} disabled={!!busy}>{busy ?? `Claim USDC on ${c.name}`}</button>)}
      {err && <div className="alert alert-bad">{err}</div>}
      {done && <div className="alert alert-ok">Arrived on {out ? c.name : "Stellar"}.</div>}
      {done && !out && recipient === address && (
        <div className="actions">
          <Link className="btn btn-primary btn-sm" href="/app/fund?tab=swap&mode=repay&from=CUSDC">Swap to Blend USDC and repay</Link>
          <Link className="btn btn-ghost btn-sm" href="/app/fund?from=CUSDC&to=XLM">Swap to XLM, then supply collateral</Link>
        </div>
      )}
    </div>
  );
}
