"use client";
// Payroll from a file: rows fill themselves, then either pay everyone from this wallet's USDC (all G wallets in one
// signature, as one classic multi-payment) or start a salary stream per person (one signature each: Stellar allows one
// contract call per transaction).
import { useEffect, useRef, useState } from "react";
import { Asset, Operation, StrKey } from "@stellar/stellar-sdk";
import deploy from "../../../../cli/testnet.json";
import { STREAM_ERRORS, createStreamCall, readStream } from "../../../../../sdk/streaming";
import { addr, parseUnits, server } from "../../../../../sdk/positions";
import { i128 } from "../../../../../sdk/private";
import { USDC_CLASSIC, hasUsdcTrustline } from "../../../../../sdk/credit";
import { executeClassic } from "../../../../../sdk/tx";
import { cleanName, resolveName } from "../../../../../sdk/names";
import { addActivity, useApp } from "../../../lib/app-context";
import { readPayrollFile, type PayRow } from "../../../lib/payroll";
import { short, varialSigner } from "../../../lib/wallet";
import { TxPanel, amt, type useTx } from "../../../lib/ui";
import { LEDGERS_PER_DAY, bizApi, why } from "./model";

interface Row extends PayRow { key: number; to: string; problem: string; done: string }
const blank = (key: number): Row => ({ key, who: "", name: "", amount: "", days: "30", cliff: "0", to: "", problem: "", done: "" });
const SAMPLE = "name,wallet,amount,days,cliff\nDemo Store,demo_store@switch,12.5,30,0\nDemo Borrower,demo_borrower@switch,8,30,7\n";

export function Payroll({ address, vault, tx, onSaved, onClose }: { address: string; vault: string | null; tx: ReturnType<typeof useTx>; onSaved: () => void; onClose: () => void }) {
  const { balances, load } = useApp();
  const [rows, setRows] = useState<Row[]>([]);
  const [fileName, setFileName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const nextKey = useRef(0);

  const patch = (key: number, p: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const edit = (key: number, p: Partial<PayRow>) => patch(key, p.who !== undefined ? { ...p, to: "", problem: "", done: "" } : { ...p, done: "" });

  async function pick(f?: File) {
    if (!f) return;
    setErr(null); setMsg(null);
    try {
      const read = await readPayrollFile(f);
      setRows(read.map((r) => ({ ...blank(nextKey.current++), ...r })));
      setFileName(f.name);
    } catch (e) { setErr(why(e)); }
    if (file.current) file.current.value = "";
  }

  // Turn every "name@switch" into its wallet, and check that G wallets can receive this USDC.
  const unchecked = rows.filter((r) => r.who.trim() && !r.to && !r.problem).map((r) => r.key + r.who).join("|");
  useEffect(() => {
    if (!unchecked) return;
    let live = true;
    const timer = setTimeout(() => {
      rows.filter((r) => r.who.trim() && !r.to && !r.problem).forEach(async (r) => {
        const who = r.who.trim();
        try {
          let to = who;
          if (!StrKey.isValidEd25519PublicKey(who) && !StrKey.isValidContract(who)) {
            const found = await resolveName(deploy.names.contract, who);
            if (!found) return live && patch(r.key, { problem: `No wallet or ID “${cleanName(who)}”` });
            to = found.owner;
          }
          const trusted = await hasUsdcTrustline(to);
          if (live) patch(r.key, { to, problem: trusted ? "" : "No USDC trustline yet" });
        } catch (e) { if (live) patch(r.key, { problem: why(e) }); }
      });
    }, 350);
    return () => { live = false; clearTimeout(timer); };
  }, [unchecked]); // eslint-disable-line react-hooks/exhaustive-deps

  const check = (r: Row) => {
    const amount = parseUnits(r.amount, 7), days = Number(r.days), cliff = Number(r.cliff);
    const problem = !r.who.trim() ? "Wallet or ID missing" : r.problem ? r.problem
      : amount === null || amount <= 0n ? "Amount must be a number above 0"
      : !(days >= 1 && cliff >= 0 && cliff <= days) ? "Days must be 1 or more, cliff not above days"
      : r.to && rows.some((o) => o !== r && o.to === r.to) ? "Same wallet twice"
      : r.to === address ? "That is your own wallet" : "";
    return { amount: amount ?? 0n, days, cliff, problem, ready: !problem && !!r.to };
  };
  const checked = rows.map((r) => ({ r, ...check(r) }));
  const pending = checked.filter((c) => !c.r.done);
  const ready = pending.filter((c) => c.ready);
  const total = ready.reduce((s, c) => s + c.amount, 0n);
  const fromG = address.startsWith("G");
  const batch = fromG ? ready.filter((c) => c.r.to.startsWith("G")) : [];
  const single = ready.filter((c) => !batch.includes(c));
  const signatures = Math.ceil(batch.length / 100) + single.length;
  const short_ = !!balances && total > balances.usdc;
  const allOk = !!pending.length && ready.length === pending.length;

  async function payNow() {
    if (!window.confirm(`Send ${amt(total, 7)} USDC from your wallet to ${ready.length} people? Payments cannot be reversed.`)) return;
    setBusy(true); setErr(null); setMsg(null);
    try {
      const asset = new Asset(USDC_CLASSIC.code, USDC_CLASSIC.issuer);
      for (let i = 0; i < batch.length; i += 100) {
        const part = batch.slice(i, i + 100);
        const text = (v: bigint) => `${v / 10_000_000n}.${String(v % 10_000_000n).padStart(7, "0")}`;
        const r = await executeClassic(part.map((c) => Operation.payment({ destination: c.r.to, asset, amount: text(c.amount) })), address, varialSigner);
        if (r.status !== "confirmed") throw new Error(r.error ?? "The payment did not go through. Nothing was sent.");
        addActivity(address, { hash: r.hash, kind: "pay", at: Date.now(), note: `Paid salaries to ${part.length} people` });
        part.forEach((c) => patch(c.r.key, { done: r.hash }));
      }
      for (const c of single) {
        const r = await tx.run(deploy.assets.USDC, "transfer", [addr(address), addr(c.r.to), i128(c.amount)], "pay", `Paid ${amt(c.amount, 7)} USDC salary to ${c.r.name || short(c.r.to)}`);
        if (r?.status !== "confirmed") throw new Error(`Stopped at ${c.r.name || short(c.r.to)}. The people marked paid were paid.`);
        patch(c.r.key, { done: r.hash });
      }
      setMsg(`Paid ${ready.length} people, ${amt(total, 7)} USDC.`);
      await load();
    } catch (e) { setErr(why(e)); } finally { setBusy(false); }
  }

  async function startStreams() {
    if (!vault) return;
    setBusy(true); setErr(null); setMsg(null);
    let started = 0;
    try {
      for (const c of ready) {
        const who = c.r.name || short(c.r.to);
        if (await readStream(vault, c.r.to)) { patch(c.r.key, { problem: "Already on the payroll" }); continue; }
        const ledger = (await server().getLatestLedger()).sequence;
        const call = createStreamCall(vault, c.r.to, { allocation: c.amount, start: ledger, cliff: ledger + Math.round(c.cliff * LEDGERS_PER_DAY), end: ledger + Math.round(c.days * LEDGERS_PER_DAY) });
        const r = await tx.run(call.contract, call.fn, call.args, "open", `Added ${who} to the payroll`, STREAM_ERRORS);
        if (r?.status !== "confirmed") throw new Error(`Stopped at ${who}.`);
        patch(c.r.key, { done: r.hash });
        started++;
        await bizApi(address, "/api/business/streams", "POST", { wallet: address, vault, employee: c.r.to, label: c.r.name.trim() });
        onSaved();
      }
      setMsg(`Started ${started} salary stream${started === 1 ? "" : "s"}.`);
    } catch (e) { setErr(why(e)); } finally { setBusy(false); }
  }

  return (
    <section className="card">
      <div className="card-head"><h2>Payroll file</h2><button className="btn btn-ghost btn-sm" onClick={onClose}>Close</button></div>
      <input ref={file} type="file" hidden aria-label="Payroll file" accept=".csv,.tsv,.txt,.xlsx" onChange={(e) => pick(e.target.files?.[0])} />
      <div className="drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void pick(e.dataTransfer.files[0]); }}>
        <button className="btn btn-primary" disabled={busy} onClick={() => file.current?.click()}>{rows.length ? "Choose another file" : "Choose CSV or Excel file"}</button>
        <span className="muted">{fileName || "or drop it here. Columns: name, wallet or name@switch, amount, days, cliff."}</span>
        <a className="muted" download="switch-payroll-sample.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent(SAMPLE)}`}>Download sample</a>
      </div>

      {rows.length > 0 && (
        <>
          <div className="paylist">
            <table>
              <thead><tr><th>Name</th><th>Wallet or ID</th><th>USDC</th><th>Days</th><th>Cliff</th><th>Status</th><th /></tr></thead>
              <tbody>
                {checked.map(({ r, problem, ready: ok }) => (
                  <tr key={r.key}>
                    <td><input aria-label="Name" value={r.name} disabled={busy} onChange={(e) => edit(r.key, { name: e.target.value })} /></td>
                    <td><input aria-label="Wallet or ID" className="mono who" value={r.who} title={r.to} disabled={busy} onChange={(e) => edit(r.key, { who: e.target.value })} /></td>
                    <td><input aria-label="Amount in USDC" className="num" inputMode="decimal" value={r.amount} disabled={busy} onChange={(e) => edit(r.key, { amount: e.target.value })} /></td>
                    <td><input aria-label="Cycle days" className="num short" inputMode="numeric" value={r.days} disabled={busy} onChange={(e) => edit(r.key, { days: e.target.value })} /></td>
                    <td><input aria-label="Cliff days" className="num short" inputMode="numeric" value={r.cliff} disabled={busy} onChange={(e) => edit(r.key, { cliff: e.target.value })} /></td>
                    <td>{r.done ? <a className="badge ok" href={`https://stellar.expert/explorer/testnet/tx/${r.done}`} target="_blank" rel="noreferrer">Done ↗</a> : problem ? <span className="bad">{problem}</span> : ok ? <span className="muted">Ready</span> : <span className="muted">Checking…</span>}</td>
                    <td><button className="btn btn-ghost btn-sm" aria-label={`Remove ${r.name || "row"}`} disabled={busy} onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}>×</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="actions" style={{ alignItems: "center" }}>
            <button className="btn btn-primary" disabled={busy || !allOk || short_} onClick={payNow}>
              {busy ? "Working…" : `Pay ${ready.length} now · ${amt(total, 7)} USDC · ${signatures} signature${signatures === 1 ? "" : "s"}`}
            </button>
            {vault && <button className="btn btn-ghost" disabled={busy || !allOk} onClick={startStreams}>Start {ready.length} salary stream{ready.length === 1 ? "" : "s"}</button>}
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setRows((all) => [...all, blank(nextKey.current++)])}>+ Add row</button>
          </div>
          {short_ && <div className="alert alert-warn">Your wallet has {amt(balances!.usdc, 7)} USDC, less than the {amt(total, 7)} USDC in this list.</div>}
          {!allOk && pending.length > 0 && <p className="muted" style={{ fontSize: 13 }}>Fix or remove the rows that are not ready to continue.</p>}
          <p className="muted" style={{ fontSize: 13, margin: 0 }}>
            “Pay now” sends USDC from your wallet{fromG ? "; all G wallets go in one transaction" : ", one passkey prompt per person"}.
            {vault ? " Salary streams vest from your salary vault and ask for one signature per person." : " Salary streams need your own salary vault."}
          </p>
        </>
      )}
      {err && <div className="alert alert-bad" role="alert">{err}</div>}
      {msg && <div className="alert alert-ok">{msg}</div>}
      <TxPanel tx={tx} done="Confirmed" />
    </section>
  );
}
