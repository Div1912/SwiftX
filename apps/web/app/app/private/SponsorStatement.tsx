"use client";
// The sponsor unlocks memos with a view key that stays in this tab: derived from a wallet signature, or pasted.
import { useEffect, useState } from "react";
import { signMessage } from "@stellar/varial-sdk";
import deploy from "../../../../cli/testnet.json";
import { contentKeyOf, fromB64, viewKeyFromSecret, viewKeyFromSignature, viewKeyMessage, type ViewKey } from "../../../../../sdk/memo";
import { NET, getPosition, read, addr, server } from "../../../../../sdk/positions";
import { fetchTx } from "../../../../../sdk/private";
import { buildStatement, disclosurePath, type RepayRecord, type SpendRecord, type Statement } from "../../../../../sdk/statements";
import { StatementTable, downloadCsv, money } from "../../../lib/StatementTable";

const vault = deploy.private.vault;
const expectedKey = (deploy.private as { viewPublicKey?: string }).viewPublicKey;

interface Loaded { statement: Statement; keys: Record<string, string> }

async function load(view: ViewKey | null): Promise<Loaded> {
  const res = await fetch("/api/v4/records");
  if (!res.ok) throw new Error("could not load the encrypted records");
  const records = (await res.json()) as { spends: SpendRecord[]; repayments: RepayRecord[] };
  const [position, reserve, leaves] = await Promise.all([
    getPosition(deploy.pools.B, vault),
    read<{ data: { d_rate: bigint } }>(deploy.pools.B, "get_reserve", addr(deploy.assets.USDC)),
    read<number>(vault, "leaf_count"),
  ]);
  const keys: Record<string, string> = {};
  if (view) await Promise.all(records.spends.map(async (r) => { if (r.memo) keys[r.hash] = await contentKeyOf(fromB64(r.memo), view).catch(() => ""); }));
  const statement = await buildStatement({
    vaultId: vault, spends: records.spends, repayments: records.repayments, contentKeys: keys, fetchTx: (h) => fetchTx(server(), h),
    debtNow: position.lines.find((l) => l.asset === deploy.assets.USDC)?.debt ?? 0n, dRateNow: BigInt(reserve.value.data.d_rate), chainSpends: leaves.value,
  });
  return { statement, keys };
}

export function SponsorStatement() {
  const [view, setView] = useState<ViewKey | null>(null);
  const [data, setData] = useState<Loaded | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pasted, setPasted] = useState(""), [days, setDays] = useState(7), [link, setLink] = useState("");

  useEffect(() => {
    let live = true;
    setData(null);
    load(view).then((d) => live && setData(d)).catch((e) => live && setErr((e as Error).message.split("\n")[0]));
    return () => { live = false; };
  }, [view]);

  async function unlockWithWallet() {
    setErr(null);
    try {
      const r = await signMessage(viewKeyMessage(vault), { networkPassphrase: NET.passphrase });
      if (r.error || !r.signedMessage) throw new Error("the wallet did not sign the message");
      const sig = typeof r.signedMessage === "string" ? fromB64(r.signedMessage) : new Uint8Array(r.signedMessage);
      setView(await viewKeyFromSignature(sig));
    } catch (e) { setErr((e as Error).message); }
  }
  async function unlockWithKey() {
    setErr(null);
    try { setView(await viewKeyFromSecret(pasted.trim())); setPasted(""); } catch (e) { setErr((e as Error).message); }
  }
  function makeLink() {
    if (!data) return;
    const opened = data.statement.spends.filter((s) => s.memo);
    const keys = Object.fromEntries(opened.map((s) => [s.hash, data.keys[s.hash]]));
    const path = disclosurePath({ v: 1, vault, exp: Math.floor(Date.now() / 1000) + days * 86_400, tx: [...opened.map((s) => s.hash), ...data.statement.repayments.map((r) => r.hash)] }, keys);
    setLink(window.location.origin + path);
    navigator.clipboard?.writeText(window.location.origin + path).catch(() => {});
  }

  const s = data?.statement;
  return (
    <div className="statement" style={{ display: "grid", gap: 16, marginTop: 16 }}>
      <section className="card no-print">
        <div className="card-head"><h2>Unlock the memos</h2></div>
        <p className="muted" style={{ margin: "0 0 10px" }}>Only the vault sponsor's view key opens them. The key is made in this tab and is never sent anywhere.</p>
        <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
          <button className="btn btn-primary btn-sm" onClick={unlockWithWallet}>Sign with Varial</button>
          <label className="field" style={{ flex: 1, minWidth: 220 }}><span className="field-in"><input type="password" placeholder="or paste a view key (64 hex)" value={pasted} onChange={(e) => setPasted(e.target.value)} /></span></label>
          <button className="btn btn-ghost btn-sm" disabled={!pasted} onClick={unlockWithKey}>Use key</button>
        </div>
        {view && expectedKey && view.publicKey !== expectedKey && <p role="alert">This is not the key the demo memos were encrypted to, so they stay locked. Use the sponsor wallet of this vault or its exported view key.</p>}
        {err && <p role="alert">{err}</p>}
      </section>
      {!s && !err && <p className="muted">Reading records and checking each one on Testnet…</p>}
      {s && (
        <>
          <section className="card">
            <p style={{ margin: 0 }}>Vault <span className="mono">{vault}</span></p>
            <p style={{ margin: "6px 0 0" }}>Spent <b className="num">{money(s.totals.spent)}</b> · repaid <b className="num">{money(s.totals.repaid)}</b> · debt now <b className="num">{money(s.totals.debtNow)}</b> · {s.totals.interest === null ? `${s.totals.listedSpends} of ${s.totals.chainSpends} spends are on record, so total interest is not shown` : <>interest so far <b className="num">{money(s.totals.interest)}</b></>}</p>
          </section>
          <div className="row no-print" style={{ flexWrap: "wrap", gap: 8 }}>
            <button className="btn btn-primary btn-sm" onClick={() => window.print()}>Print or save as PDF</button>
            <button className="btn btn-ghost btn-sm" onClick={() => downloadCsv(s, "switch-statement.csv")}>QuickBooks CSV</button>
            <label className="muted">Auditor link valid for <input type="number" min={1} max={90} value={days} onChange={(e) => setDays(Math.max(1, Math.min(90, Number(e.target.value) || 1)))} style={{ width: 56 }} /> days</label>
            <button className="btn btn-ghost btn-sm" disabled={!s.spends.some((x) => x.memo)} onClick={makeLink}>Create auditor link</button>
          </div>
          {link && <p className="mono no-print" style={{ wordBreak: "break-all" }}>{link} <span className="muted">(copied; it opens the memos listed above)</span></p>}
          <StatementTable s={s} />
        </>
      )}
    </div>
  );
}
