"use client";
// Repay a USDC debt with XLM or Circle USDC. Stellar cannot put an exchange trade and a contract call in one
// transaction, so this is two signatures: swap into exactly the USDC needed, then repay with it.
import { useEffect, useState } from "react";
import type { xdr } from "@stellar/stellar-sdk";
import deploy from "../../../../cli/testnet.json";
import { readRisk, repayRequests, submitArgs } from "../../../../../sdk/credit";
import { DELEGATE_ERRORS, repayCall, vaultAddressFor, vaultExists } from "../../../../../sdk/delegate";
import { addr, parseUnits } from "../../../../../sdk/positions";
import { i128 } from "../../../../../sdk/private";
import { privateVaultAddress, readPrivateConfig } from "../../../../../sdk/private-vault";
import { streamRepayCall } from "../../../../../sdk/streaming";
import type { SwapCode } from "../../../../../sdk/swap";
import { POOL_B, USDC, poolLabel, useApp } from "../../../lib/app-context";
import { vaultDeployer } from "../../../lib/passkey";
import { AmountField, TxPanel, amt, hfText, useTx } from "../../../lib/ui";
import { QuoteBox, label, trim, useHoldings, useQuote, useSwapTx } from "./shared";

type Kind = "pool" | "credit" | "private" | "salary";
interface Debt { id: string; kind: Kind; contract: string; name: string; debt: bigint; hf: bigint | null }

const callFor = (d: Debt, me: string, amount: bigint): { contract: string; fn: string; args: xdr.ScVal[] } =>
  d.kind === "pool" ? { contract: d.contract, fn: "submit", args: submitArgs(me, repayRequests(USDC, amount)) }
  : d.kind === "credit" ? repayCall(d.contract, me, amount)
  : d.kind === "salary" ? streamRepayCall(d.contract, me, amount)
  : { contract: d.contract, fn: "repay", args: [addr(me), i128(amount)] };

const owed = async (pool: string, who: string) => {
  const r = await readRisk(pool, who);
  return { debt: r.lines.find((l) => l.asset === USDC)?.debt ?? 0n, hf: r.health.hf };
};

/** Debts of the vaults this wallet owns (a vault that does not exist, or cannot be read, is left out). */
async function vaultDebts(me: string): Promise<Debt[]> {
  const deployer = await vaultDeployer(me);
  const one = async (kind: Kind, contract: string, name: string, pool: () => Promise<string>): Promise<Debt | null> => {
    try {
      if (!(await vaultExists(contract))) return null;
      return { id: contract, kind, contract, name, ...(await owed(await pool(), contract)) };
    } catch { return null; }
  };
  const list = await Promise.all([
    one("credit", vaultAddressFor(me, deployer), "My credit-line vault", async () => POOL_B),
    one("private", privateVaultAddress(me, deployer), "My private card vault", async () => (await readPrivateConfig(privateVaultAddress(me, deployer))).pool),
    me === deploy.streaming.sponsor ? one("salary", deploy.streaming.vault, "Salary vault", async () => POOL_B) : null,
  ]);
  return list.filter((d): d is Debt => !!d && d.debt > 0n);
}

export default function RepayForm({ onDone }: { onDone: () => void }) {
  const { address, snap, risk, load } = useApp();
  const [vaults, setVaults] = useState<Debt[] | null>(null);
  const [picked, setPicked] = useState("");
  const [from, setFrom] = useState<SwapCode>(() => (new URLSearchParams(window.location.search).get("from") === "CUSDC" ? "CUSDC" : "XLM"));
  const [typed, setTyped] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  // Set once the swap has landed: the repayment that is still to be signed, or has been made.
  const [job, setJob] = useState<{ debt: Debt; amount: bigint; swapHash: string } | null>(null);
  const { holdings } = useHoldings(address, tick);
  const swap = useSwapTx(address);
  const repay = useTx(address, async () => { setTick((t) => t + 1); onDone(); await load(); });

  useEffect(() => {
    let live = true;
    vaultDebts(address).then((v) => live && setVaults(v)).catch(() => live && setVaults([]));
    return () => { live = false; };
  }, [address, tick]);

  const pools: Debt[] = (snap ? [snap.a, snap.b] : []).flatMap((p) => {
    const debt = p.lines.find((l) => l.asset === USDC)?.debt ?? 0n;
    const r = p === snap!.a ? risk.a : risk.b;
    return debt > 0n ? [{ id: p.pool, kind: "pool" as const, contract: p.pool, name: `${poolLabel(p.pool)} loan`, debt, hf: r?.health.hf ?? null }] : [];
  });
  const debts = [...pools, ...(vaults ?? [])];
  const target = job?.debt ?? debts.find((d) => d.id === picked) ?? debts[0] ?? null;

  // By default the whole debt, with a 0.1% buffer for interest until it lands (Blend refunds any excess).
  const full = target ? target.debt + target.debt / 1000n + 1n : 0n;
  const text = typed ?? (target ? trim(full) : "");
  const amount = parseUnits(text.trim(), 7);
  const busy = swap.running || repay.running;
  const q = useQuote(from, "USDC", job ? "" : text, "receive", 100, busy);
  const needsTrust = !!holdings && holdings.balances.USDC === undefined;
  const have = from === "XLM" ? holdings?.spendableXlm : holdings?.balances[from] ?? 0n;
  const short = !!holdings && !!q.quote && q.quote.limit > (have ?? 0n);
  const tooMuch = !!amount && !!target && amount > full;
  const ready = !!q.quote && !!holdings && !!target && !!amount && !short && !tooMuch && !busy;

  async function payOff(d: Debt, value: bigint) {
    const c = callFor(d, address, value);
    const r = await repay.run(c.contract, c.fn, c.args, "repay", `Repaid ${amt(value, 7, 4)} USDC (${d.name}) after swapping ${label(from)}`, d.kind === "credit" ? DELEGATE_ERRORS : undefined);
    if (r?.status === "confirmed" && d.kind === "private") await fetch("/api/v4/records", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "repay", hash: r.hash, vault: d.contract }) }).catch(() => {});
  }
  async function start() {
    if (!q.quote || !target) return;
    repay.reset();
    const d = target, value = q.quote.destAmount;
    const s = await swap.run(q.quote, needsTrust);
    if (s?.status !== "confirmed") return;
    setJob({ debt: d, amount: value, swapHash: s.hash });
    setTick((t) => t + 1); onDone();
    await payOff(d, value);
  }
  const again = () => { setJob(null); setTyped(null); swap.reset(); repay.reset(); };

  const step = repay.status === "confirmed" ? 3 : job ? 2 : 1;
  const after = target && job ? (target.kind === "pool" ? (target.id === snap?.a.pool ? risk.a : risk.b)?.health.hf ?? null : vaults?.find((v) => v.id === target.id)?.hf ?? null) : null;

  if (!snap || vaults === null) return <section className="card"><div className="empty">Looking for your loans…</div></section>;
  if (!target) return <section className="card"><div className="empty-box"><p>You have no USDC debt, so there is nothing to repay.</p></div></section>;

  return (
    <section className="card">
      <div className="card-head"><h2>Repay with XLM or Circle USDC</h2><span className="muted" style={{ fontSize: 13 }}>2 signatures</span></div>
      <ol className="stepper">
        {["Swap on Stellar SDEX", "Repay the loan", "Health updated"].map((s, i) => (
          <li key={s} className={`${step === i + 1 ? "on" : ""} ${step > i + 1 || step === 3 ? "done" : ""}`}><button type="button" disabled><span className="n">{step > i + 1 || step === 3 ? "✓" : i + 1}</span>{s}</button></li>
        ))}
      </ol>

      {!job && (
        <>
          <label className="field"><span className="field-l">Which debt</span>
            <span className="field-in"><select value={target.id} onChange={(e) => { setPicked(e.target.value); setTyped(null); swap.reset(); }} disabled={busy}>
              {debts.map((d) => <option key={d.id} value={d.id}>{d.name}: {amt(d.debt, 7, 2)} USDC owed</option>)}
            </select></span></label>
          <div className="field"><span className="field-l">Pay with</span>
            <div className="seg">{(["XLM", "CUSDC"] as const).map((c) => <button key={c} type="button" className={from === c ? "on" : ""} onClick={() => { setFrom(c); swap.reset(); }} disabled={busy}>{label(c)}</button>)}</div></div>
          <AmountField label="USDC to repay" unit="USDC" value={text} onChange={(v) => { setTyped(v); swap.reset(); }} max={`${trim(full)} (the whole debt)`} onMax={() => setTyped(null)} disabled={busy}
            hint={holdings?.balances.USDC ? `You already hold ${trim(holdings.balances.USDC)} of this USDC. The plain Repay page uses it without a swap.` : undefined} />
          <QuoteBox q={q} needsTrust={needsTrust} />
          {short && <div className="alert alert-bad">You need up to {trim(q.quote!.limit)} {label(from)} and have {trim(have ?? 0n)}.</div>}
          {tooMuch && <div className="alert alert-bad">That is more than you owe.</div>}
          <button className="btn btn-accent wide" onClick={start} disabled={!ready}>{busy ? "Working…" : "Swap and repay"}</button>
        </>
      )}
      <TxPanel tx={swap} done="1 of 2: swap confirmed" />
      {job && <TxPanel tx={repay} done="2 of 2: repayment confirmed" />}
      {job && !repay.running && repay.status !== "confirmed" && (
        <>
          <div className="alert alert-warn">The swap went through and {trim(job.amount)} USDC is in your wallet. The repayment is still to be signed.</div>
          <button className="btn btn-accent wide" onClick={() => payOff(job.debt, job.amount)}>Repay {trim(job.amount)} USDC now</button>
        </>
      )}
      {job && repay.status === "confirmed" && (
        <>
          <div className="kvrow strong"><span>{job.debt.name}: health factor now</span><b className="num">{after === null ? "No debt" : hfText(after)}</b></div>
          <button className="btn btn-ghost btn-sm" onClick={again}>Repay something else</button>
        </>
      )}
    </section>
  );
}
