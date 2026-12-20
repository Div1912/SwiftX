"use client";
// Screen 2: every active company credit rail in one place: V5 salary streams (vesting ledger by ledger) and V4 private
// cards. The owner can freeze, revoke, start the next cycle, add people and fund the salary vault.
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { StrKey } from "@stellar/stellar-sdk";
import deploy from "../../../../cli/testnet.json";
import {
  STREAM_ERRORS, computeVested, createStreamCall, deployStreamVaultOp, readStream, readStreamConfig, rollCycleCall, streamDepositCall, streamRepayCall,
  streamWithdrawCall, terminateStreamCall, type StreamCall, type StreamingLine,
} from "../../../../../sdk/streaming";
import { addr, parseUnits, read, server } from "../../../../../sdk/positions";
import { u256 } from "../../../../../sdk/private";
import type { CardFile } from "../../../../../sdk/card";
import { short, walletName } from "../../../lib/wallet";
import { getSaved, openCard } from "../../../lib/saved";
import { CARD_KEY, localCard } from "../../../lib/zk-card";
import { AmountField, TxPanel, amt, useTx } from "../../../lib/ui";
import { LEDGERS_PER_DAY, bizApi, why, type Business } from "./model";

const validAddr = (a: string) => StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a);
interface Person { employee: string; label: string; line: StreamingLine }

export function Team({ address, biz, onChange }: { address: string; biz: Business; onChange: () => void }) {
  const vault = biz.salaryVault;
  const [people, setPeople] = useState<Person[] | null>(null);
  const [ledger, setLedger] = useState(0);
  const [tick, setTick] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const refresh = useCallback(() => { setTick((t) => t + 1); onChange(); }, [onChange]);
  const tx = useTx(address, refresh);

  useEffect(() => {
    if (!vault) { setPeople([]); return; }
    let live = true;
    (async () => {
      const [saved, latest] = await Promise.all([
        fetch(`/api/business/streams?vault=${vault}`).then((r) => (r.ok ? r.json() : null)).then((j) => (j?.items ?? []) as { employee: string; label: string | null }[], () => []),
        server().getLatestLedger(),
      ]);
      const known = [...saved.map((s) => ({ employee: s.employee, label: s.label ?? "" })), ...(vault === deploy.streaming.vault ? [{ employee: deploy.streaming.demoEmployee, label: "Demo employee" }] : [])];
      const rows = await Promise.all(known.filter((k, i) => known.findIndex((x) => x.employee === k.employee) === i).map(async (k) => {
        const line = await readStream(vault, k.employee).catch(() => null);
        return line ? { ...k, line } : null;
      }));
      if (live) { setLedger(latest.sequence); setPeople(rows.filter((r): r is Person => !!r)); }
    })().catch((e) => live && setNote(why(e)));
    return () => { live = false; };
  }, [vault, tick]);

  const run = (c: StreamCall, text: string) => tx.run(c.contract, c.fn, c.args, "open", text, STREAM_ERRORS);
  const owner = biz.owner && !!vault;

  return (
    <div className="stack">
      {!biz.owner && <div className="alert alert-warn">You are looking at the demo business, read only. Create your own salary vault to add people, freeze or revoke.</div>}
      {!biz.vaults.some((v) => v.kind === "V5 salary" && v.sponsor === address) && (
        <section className="card">
          <div className="card-head"><h2>Your salary vault</h2></div>
          <p className="muted">One vault of your own holds the company's XLM collateral. Salaries vest against it and nothing is borrowed until someone draws.</p>
          {address.startsWith("G") ? (
            <button className="btn btn-primary" disabled={tx.running} onClick={async () => {
              const r = await tx.runOp(deployStreamVaultOp(address, deploy.streaming.wasmHash, await readStreamConfig(deploy.streaming.vault)), "open", "Created my salary vault");
              if (r?.status === "confirmed") biz.reload();
            }}>{tx.running ? "Working…" : `Create salary vault with ${walletName(address)}`}</button>
          ) : <div className="alert alert-warn">A salary vault needs a Varial wallet. Passkey wallets can receive a salary stream.</div>}
        </section>
      )}
      {owner && <Funding vault={vault!} busy={tx.running} run={run} address={address} />}

      <section className="card">
        <div className="card-head"><h2>Salary streams (V5)</h2>{vault && <span className="badge mono">{short(vault)}</span>}</div>
        {!people ? <div className="empty">Reading streams…</div> : !people.length ? <div className="empty">No salary streams yet.</div>
          : people.map((p) => <Stream key={p.employee} p={p} ledger={ledger} owner={owner} busy={tx.running} vault={vault!} run={run} />)}
        {note && <div className="alert alert-bad">{note}</div>}
        <TxPanel tx={tx} done="Confirmed" />
      </section>
      {owner && <AddPerson vault={vault!} address={address} ledger={ledger} busy={tx.running} run={run} onSaved={refresh} say={setNote} />}
      <PrivateCards address={address} onChange={onChange} />
      <section className="card">
        <div className="card-head"><h2>Shared cards (V3)</h2></div>
        <p className="muted" style={{ margin: 0 }}>Public spending lines on your card vault are managed on <Link href="/app/cards">Credit lines</Link>.</p>
      </section>
    </div>
  );
}

type Run = (c: StreamCall, note: string) => Promise<{ status: string } | null | undefined>;

function Stream({ p, ledger, owner, busy, vault, run }: { p: Person; ledger: number; owner: boolean; busy: boolean; vault: string; run: Run }) {
  const l = p.line, vested = computeVested(l, ledger), unspent = vested > l.drawn ? vested - l.drawn : 0n;
  const pct = l.total_allocation > 0n ? Number((vested * 100n) / l.total_allocation) : 0;
  const used = l.total_allocation > 0n ? Number((l.drawn * 100n) / l.total_allocation) : 0;
  const status = !l.active ? "Revoked" : l.frozen_cap !== null ? "Frozen at earned" : ledger >= l.end_ledger ? "Fully vested" : ledger < l.cliff_ledger ? "Before cliff" : "Vesting";
  const [rolling, setRolling] = useState(false);
  const [amount, setAmount] = useState(""), [days, setDays] = useState("30");
  const early = ledger < l.end_ledger || unspent > 0n;
  const usdc = parseUnits(amount, 7), n = Number(days);

  async function roll() {
    if (usdc === null || usdc <= 0n || !(n >= 1)) return;
    if (early && !window.confirm(`This cycle is not finished. ${ledger < l.end_ledger ? "It still has time left to vest. " : ""}${unspent > 0n ? `${amt(unspent, 7, 4)} USDC has been earned and not drawn, and it will be lost. ` : ""}Start the new cycle anyway?`)) return;
    const r = await run(rollCycleCall(vault, p.employee, { allocation: usdc, start: ledger, cliff: ledger, end: ledger + Math.round(n * LEDGERS_PER_DAY) }), `Started a new pay cycle for ${short(p.employee)}`);
    if (r?.status === "confirmed") setRolling(false);
  }

  return (
    <div style={{ borderTop: "1px solid var(--color-line)", padding: "12px 0" }}>
      <div className="row" style={{ justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <b>{p.label || short(p.employee)} <span className="muted mono" style={{ fontSize: 12 }}>{short(p.employee)} · cycle {l.cycle_id}</span></b>
        <span className={`badge ${status === "Revoked" ? "bad" : status === "Vesting" || status === "Fully vested" ? "ok" : ""}`}>{status}</span>
      </div>
      <div aria-label={`${pct}% vested, ${used}% drawn`} style={{ position: "relative", height: 10, borderRadius: 99, background: "rgba(120,110,160,0.18)", margin: "8px 0", overflow: "hidden" }}>
        <i style={{ position: "absolute", inset: 0, width: `${pct}%`, background: "rgba(122,103,240,0.45)", transition: "width .6s" }} />
        <i style={{ position: "absolute", inset: 0, width: `${used}%`, background: "#5a46d6", transition: "width .6s" }} />
      </div>
      <div className="muted" style={{ fontSize: 13 }}>Vested {amt(vested, 7)} of {amt(l.total_allocation, 7)} USDC · drawn {amt(l.drawn, 7)} · available {amt(unspent, 7)}</div>
      {owner && l.active && (
        <div className="chips" style={{ marginTop: 8 }}>
          {l.frozen_cap === null && <button className="btn btn-sm" disabled={busy} onClick={() => run(terminateStreamCall(vault, p.employee, true), `Froze the salary stream of ${short(p.employee)}`)}>Freeze at earned</button>}
          <button className="btn btn-sm" disabled={busy} onClick={() => window.confirm("Revoke now? Nothing more can be drawn, including pay already earned.") && run(terminateStreamCall(vault, p.employee, false), `Revoked the salary stream of ${short(p.employee)}`)}>Revoke now</button>
          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setRolling(!rolling)}>New pay cycle</button>
        </div>
      )}
      {owner && !l.active && <div className="chips" style={{ marginTop: 8 }}><button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setRolling(!rolling)}>New pay cycle</button></div>}
      {rolling && (
        <div style={{ marginTop: 8 }}>
          {early && <div className="alert alert-warn">This cycle is not finished. A new cycle replaces it: the drawn amount restarts at zero and {unspent > 0n ? `${amt(unspent, 7, 4)} USDC earned but not drawn is lost.` : "the time left stops counting."}</div>}
          <div className="grid2s">
            <AmountField label="Pay for the cycle" unit="USDC" value={amount} onChange={setAmount} disabled={busy} />
            <AmountField label="Cycle length" unit="days" value={days} onChange={setDays} disabled={busy} />
          </div>
          <button className="btn btn-accent btn-sm" disabled={busy || usdc === null || usdc <= 0n || !(n >= 1)} onClick={roll}>Start the new cycle</button>
        </div>
      )}
    </div>
  );
}

function Funding({ vault, busy, run, address }: { vault: string; busy: boolean; run: Run; address: string }) {
  const [xlm, setXlm] = useState(""), [usdc, setUsdc] = useState("");
  const x = parseUnits(xlm, 7), u = parseUnits(usdc, 7);
  return (
    <section className="card">
      <div className="card-head"><h2>Fund and repay</h2></div>
      <div className="grid2s">
        <div>
          <AmountField label="XLM collateral" unit="XLM" value={xlm} onChange={setXlm} disabled={busy} />
          <div className="chips">
            <button className="btn btn-sm" disabled={busy || !x} onClick={() => run(streamDepositCall(vault, x!), `Added ${amt(x!, 7)} XLM to the salary vault`)}>Add</button>
            <button className="btn btn-ghost btn-sm" disabled={busy || !x} onClick={() => run(streamWithdrawCall(vault, x!), `Withdrew ${amt(x!, 7)} XLM from the salary vault`)}>Withdraw</button>
          </div>
        </div>
        <div>
          <AmountField label="Repay the vault's debt" unit="USDC" value={usdc} onChange={setUsdc} disabled={busy} hint="Blend refunds anything above the debt." />
          <button className="btn btn-sm" disabled={busy || !u} onClick={() => run(streamRepayCall(vault, address, u!), `Repaid ${amt(u!, 7, 4)} USDC of salary vault debt`)}>Repay</button>
        </div>
      </div>
    </section>
  );
}

function AddPerson({ vault, address, ledger, busy, run, onSaved, say }: { vault: string; address: string; ledger: number; busy: boolean; run: Run; onSaved: () => void; say: (s: string | null) => void }) {
  const [who, setWho] = useState(""), [label, setLabel] = useState(""), [amount, setAmount] = useState(""), [days, setDays] = useState("30"), [cliff, setCliff] = useState("0");
  const usdc = parseUnits(amount, 7), n = Number(days), c = Number(cliff), employee = who.trim();
  const ok = validAddr(employee) && usdc !== null && usdc > 0n && n >= 1 && c >= 0 && c <= n && ledger > 0;
  async function add() {
    say(null);
    const end = ledger + Math.round(n * LEDGERS_PER_DAY);
    const r = await run(createStreamCall(vault, employee, { allocation: usdc!, start: ledger, cliff: ledger + Math.round(c * LEDGERS_PER_DAY), end }), `Added ${short(employee)} to the payroll`);
    if (r?.status !== "confirmed") return;
    try { await bizApi(address, "/api/business/streams", "POST", { wallet: address, vault, employee, label: label.trim() }); setWho(""); setLabel(""); setAmount(""); onSaved(); }
    catch (e) { say(`The stream is on chain, but the name could not be saved: ${why(e)}`); }
  }
  return (
    <section className="card">
      <div className="card-head"><h2>Add a salary stream</h2></div>
      <label className="field"><span className="field-l">Wallet (G… or C…)</span><span className="field-in"><input className="mono" value={who} onChange={(e) => setWho(e.target.value)} /></span></label>
      <label className="field"><span className="field-l">Name</span><span className="field-in"><input value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} /></span></label>
      <div className="grid2s">
        <AmountField label="Pay for the cycle" unit="USDC" value={amount} onChange={setAmount} disabled={busy} />
        <AmountField label="Cycle length" unit="days" value={days} onChange={setDays} disabled={busy} />
        <AmountField label="Cliff (nothing before)" unit="days" value={cliff} onChange={setCliff} disabled={busy} />
      </div>
      <button className="btn btn-accent wide" disabled={!ok || busy} onClick={add}>Start vesting</button>
    </section>
  );
}

/** Private cards: the chain holds only one root over all cards, so the list comes from a card file of this vault. */
function PrivateCards({ address, onChange }: { address: string; onChange: () => void }) {
  const v4 = deploy.private, owner = v4.sponsor === address;
  const [card, setCard] = useState<CardFile | null>(null);
  const [sealed, setSealed] = useState("");
  const [state, setState] = useState<{ current: boolean; expired: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const tx = useTx(address, () => { setTick((t) => t + 1); onChange(); });

  useEffect(() => {
    if (!address) return;
    const local = localCard();
    if (local) setCard(local); else getSaved(address, "card", CARD_KEY).then((s) => setSealed(s ?? ""));
  }, [address]);
  useEffect(() => {
    if (!card || card.vaultId !== v4.vault) return;
    let live = true;
    (async () => {
      const { activeTreeOf } = await import("../../../../../sdk/card");
      const [root, latest] = await Promise.all([read<bigint>(v4.vault, "get_active_root"), server().getLatestLedger()]);
      if (live) setState({ current: activeTreeOf(card).root() === BigInt(root.value), expired: latest.sequence > card.expiryLedger });
    })().catch((e) => live && setErr(why(e)));
    return () => { live = false; };
  }, [card, tick, v4.vault]);

  async function revoke(slot: string) {
    if (!card || !window.confirm(`Revoke the card in slot ${slot}? It stops at once. Other cards need a refreshed card file afterwards.`)) return;
    const { activeTreeOf } = await import("../../../../../sdk/card");
    const tree = activeTreeOf(card);
    tree.set(Number(slot), 0n);
    await tx.run(v4.vault, "set_active_cards_root", [u256(tree.root())], "open", `Revoked the private card in slot ${slot}`);
  }
  const mine = card?.vaultId === v4.vault ? card : null;

  return (
    <section className="card">
      <div className="card-head"><h2>Private cards (V4)</h2><span className="badge">0 XLM for the holder</span></div>
      {!mine && sealed && <button className="btn btn-ghost btn-sm" onClick={async () => { try { setCard(JSON.parse(await openCard(address, sealed)) as CardFile); } catch (e) { setErr(why(e)); } }}>Open your saved card file</button>}
      {!mine && !sealed && <p className="muted" style={{ margin: 0 }}>No card file of this vault is in your wallet. Add one on <Link href="/app/private">Private cards</Link> to see the card list and its spend meter.</p>}
      {mine && state && !state.current && <div className="alert alert-warn">This card file is out of date: the vault's card list changed, so this card (and this list) no longer works.</div>}
      {mine && Object.entries(mine.activeLeaves).map(([slot]) => {
        const own = Number(slot) === mine.slot, spent = BigInt(mine.state?.spent ?? "0"), limit = BigInt(mine.limit);
        return (
          <div key={slot} className="kvrow">
            <span>{own ? `Card “${mine.nickname}”` : "Another card"} · slot {slot}{own && <span className="muted"> · spent {amt(spent, 7)} of {amt(limit, 7)} USDC{state?.expired ? " · expired" : ""}</span>}</span>
            <b>{owner ? <button className="btn btn-sm" disabled={tx.running || !state?.current} onClick={() => revoke(slot)}>Revoke</button> : <span className="muted">{state?.current ? "Active" : "Stopped"}</span>}</b>
          </div>
        );
      })}
      {!owner && mine && <p className="muted" style={{ fontSize: 12.5 }}>Only the vault owner ({short(v4.sponsor)}) can revoke.</p>}
      {err && <div className="alert alert-bad">{err}</div>}
      <TxPanel tx={tx} done="Card list updated" />
    </section>
  );
}
