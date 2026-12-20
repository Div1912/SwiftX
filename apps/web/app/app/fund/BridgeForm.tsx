"use client";
// Start a CCTP transfer: USDC is burned on one chain here; the tracker then follows it to the mint on the other.
import { useEffect, useState } from "react";
import deploy from "../../../../cli/testnet.json";
import { FINALITY, STELLAR_DOMAIN, burnable, circleForwardHook, contractBytes32, evmBytes32, forwarderHookData, maxFeeFor, stellarApproveCall, stellarBurnCall, to0x, type IrisFee, type Speed } from "../../../../../sdk/cctp";
import { fmt, parseUnits, server } from "../../../../../sdk/positions";
import { executeCall } from "../../../../../sdk/tx";
import { useApp } from "../../../lib/app-context";
import { saveTransfer, type Transfer } from "../../../lib/bridge-store";
import { EVM_CHAINS, burnOnEvm, connectEvm, evmChain, type EvmKey } from "../../../lib/evm";
import { AmountField } from "../../../lib/ui";
import { varialSigner } from "../../../lib/wallet";
import { trim, useHoldings } from "./shared";

const cctp = deploy.cctp;
const usdc6 = (v: bigint) => trim(v * 10n); // 6-decimal units shown like the 7-decimal ones

export default function BridgeForm({ direction, onStart }: { direction: "in" | "out"; onStart: (t: Transfer) => void }) {
  const { address } = useApp();
  const [chain, setChain] = useState<EvmKey>("base"), [text, setText] = useState(""), [speed, setSpeed] = useState<Speed>("fast");
  const [deliver, setDeliver] = useState(true), [to, setTo] = useState("");
  const [fees, setFees] = useState<IrisFee[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null), [err, setErr] = useState<string | null>(null);
  const { holdings, reload } = useHoldings(address, 0);
  const c = evmChain(chain), out = direction === "out", forward = out && deliver;

  useEffect(() => {
    let live = true;
    setFees(null);
    const [src, dst] = out ? [STELLAR_DOMAIN, c.domain] : [c.domain, STELLAR_DOMAIN];
    fetch(`/api/cctp/fees?src=${src}&dst=${dst}${forward ? "&forward=true" : ""}`).then((r) => r.json()).then((j) => live && (j.fees ? setFees(j.fees) : setErr(j.error))).catch(() => live && setErr("Could not read Circle's fees."));
    return () => { live = false; };
  }, [c.domain, out, forward]);

  // All amounts below are 6-decimal units, the ones the CCTP message carries.
  const typed = parseUnits(text.trim(), 6);
  const fee = fees?.find((f) => f.finalityThreshold === FINALITY[speed]) ?? null;
  const protocolFee = typed && fee ? maxFeeFor(typed, fee.minimumFee) : 0n;
  const maxFee = protocolFee + (forward && fee?.forwardFee ? (BigInt(fee.forwardFee.high) * 12n) / 10n : 0n);
  const have = holdings?.balances.CUSDC ?? 0n; // 7 decimals
  const tooMuch = out && !!typed && !!holdings && typed * 10n > have;
  const tooSmall = !!typed && typed <= maxFee;
  const addressOk = !out || /^0x[0-9a-fA-F]{40}$/.test(to.trim());
  const ready = !!typed && typed > 0n && !!fee && !tooMuch && !tooSmall && addressOk && !busy;

  const fill = async () => { setErr(null); try { setTo((await connectEvm(chain)).account); } catch (e) { setErr((e as Error).message.split("\n")[0]); } };

  async function fromStellar(amount6: bigint) {
    const sign = async (call: { contract: string; fn: string; args: Parameters<typeof executeCall>[2] }, step: string) => {
      setBusy(step);
      const r = await executeCall(call.contract, call.fn, call.args, address, varialSigner);
      if (r.status !== "confirmed") throw new Error(r.error ?? "The transaction did not go through.");
      return r.hash;
    };
    const amount = burnable(amount6 * 10n);
    await sign(stellarApproveCall(cctp.stellar.usdc, address, cctp.stellar.tokenMessenger, amount, (await server().getLatestLedger()).sequence), "1 of 2: approve the USDC in your wallet…");
    const burnTx = await sign(stellarBurnCall(cctp.stellar.tokenMessenger, {
      caller: address, amount, destinationDomain: c.domain, mintRecipient: evmBytes32(to.trim()), burnToken: cctp.stellar.usdc,
      destinationCaller: new Uint8Array(32), maxFee: maxFee * 10n, speed, ...(forward ? { hookData: circleForwardHook() } : {}),
    }), "2 of 2: sign the burn in your wallet…");
    await reload();
    return { burnTx, direction: "out" as const, chain, at: Date.now(), amount: fmt(amount, 7), recipient: to.trim(), forward };
  }
  async function fromEvm(amount: bigint) {
    const forwarder = to0x(contractBytes32(cctp.stellar.forwarder));
    const burnTx = await burnOnEvm(chain, { amount, destinationDomain: STELLAR_DOMAIN, mintRecipient: forwarder, destinationCaller: forwarder, maxFee, finality: FINALITY[speed], hookData: to0x(forwarderHookData(address)) }, setBusy);
    return { burnTx, direction: "in" as const, chain, at: Date.now(), amount: usdc6(amount), recipient: address };
  }
  async function start() {
    if (!typed) return;
    setErr(null);
    try {
      const t = out ? await fromStellar(typed) : await fromEvm(typed);
      saveTransfer(address, t); setText(""); onStart(t);
    } catch (e) { setErr((e as Error).message.split("\n")[0]); } finally { setBusy(null); }
  }

  return (
    <>
      <label className="field"><span className="field-l">{out ? "Send to" : "Send from"}</span><span className="field-in">
        <select value={chain} onChange={(e) => { setChain(e.target.value as EvmKey); setErr(null); }} disabled={!!busy}>{EVM_CHAINS.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}</select>
      </span></label>
      <AmountField label="Amount" unit="USDC" value={text} onChange={(v) => { setText(v); setErr(null); }} disabled={!!busy}
        max={out && holdings ? `${trim(have)} Circle USDC` : undefined} onMax={out ? () => setText(usdc6(have / 10n)) : undefined}
        hint={out ? "Circle's USDC, not the Blend test USDC. You can swap into it on the Swap tab." : "Circle's Testnet USDC in your EVM wallet. You also need a little test ETH there for gas."} />
      {out && (
        <label className="field"><span className="field-l">EVM address that receives it</span><span className="field-in">
          <input className="mono" value={to} onChange={(e) => setTo(e.target.value)} placeholder="0x…" disabled={!!busy} />
          <button type="button" className="chip" onClick={fill} disabled={!!busy}>Use my EVM wallet</button>
        </span></label>
      )}
      <div className="field"><span className="field-l">Speed</span>
        <div className="seg">{(["fast", "standard"] as const).map((s) => <button key={s} type="button" className={speed === s ? "on" : ""} onClick={() => setSpeed(s)} disabled={!!busy}>{s === "fast" ? "Fast" : "Standard"}</button>)}</div>
        {!out && speed === "standard" && <span className="field-h">Standard waits for the source chain to finalise, which takes about 15 to 20 minutes.</span>}</div>
      {out && (
        <label className="consent"><input type="checkbox" checked={deliver} onChange={(e) => setDeliver(e.target.checked)} disabled={!!busy} /><span>Let Circle deliver it on {c.name}. No gas needed there; Circle takes its fee from the amount.</span></label>
      )}
      <div className="quote">
        <div className="kvrow"><span>Fee, at most</span><b className="num">{fee ? `${usdc6(maxFee)} USDC` : "Reading Circle's fees…"}</b></div>
        {!!typed && !!fee && !tooSmall && <div className="kvrow strong"><span>Arrives, at least</span><b className="num">{usdc6(typed - maxFee)} USDC</b></div>}
      </div>
      {tooSmall && <div className="alert alert-bad">The amount must be larger than the fee.</div>}
      {tooMuch && <div className="alert alert-bad">You have {trim(have)} Circle USDC on Stellar.</div>}
      {err && <div className="alert alert-bad">{err}</div>}
      <button className="btn btn-accent wide" onClick={start} disabled={!ready}>{busy ?? (out ? `Send to ${c.name}` : `Bring from ${c.name}`)}</button>
    </>
  );
}
