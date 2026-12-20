"use client";
// Statements tab: the sponsor's view key opens the encrypted memos of the vault on screen. The key comes from a wallet
// signature, a key file, or (passkey vaults) this browser, and is never sent anywhere.
import { useEffect, useRef, useState } from "react";
import { signMessage } from "@stellar/varial-sdk";
import deploy from "../../../../cli/testnet.json";
import { contentKeyOf, fromB64, viewKeyFromSecret, viewKeyFromSignature, viewKeyMessage, type ViewKey } from "../../../../../sdk/memo";
import { NET, addr, getPosition, read, server } from "../../../../../sdk/positions";
import { fetchTx } from "../../../../../sdk/private";
import { buildStatement, disclosurePath, type RepayRecord, type SpendRecord, type Statement } from "../../../../../sdk/statements";
import { knownViewPublicKey, storedViewSecret } from "../../../lib/card-vaults";
import { Icon } from "../../../lib/icons";
import { StatementTable, downloadCsv } from "../../../lib/StatementTable";
import { Stat, amt } from "../../../lib/ui";

const why = (e: unknown) => (e as Error).message.split("\n")[0];

interface Loaded { statement: Statement; keys: Record<string, string> }

async function load(view: ViewKey, vault: string): Promise<Loaded> {
  const res = await fetch(`/api/v4/records?vault=${vault}`);
  if (!res.ok) throw new Error("Could not load the encrypted records.");
  const records = (await res.json()) as { spends: SpendRecord[]; repayments: RepayRecord[] };
  const [position, reserve, leaves] = await Promise.all([
    getPosition(deploy.pools.B, vault),
    read<{ data: { d_rate: bigint } }>(deploy.pools.B, "get_reserve", addr(deploy.assets.USDC)),
    read<number>(vault, "leaf_count"),
  ]);
  const keys: Record<string, string> = {};
  await Promise.all(records.spends.map(async (r) => { if (r.memo) keys[r.hash] = await contentKeyOf(fromB64(r.memo), view).catch(() => ""); }));
  const statement = await buildStatement({
    vaultId: vault, spends: records.spends, repayments: records.repayments, contentKeys: keys, fetchTx: (h) => fetchTx(server(), h),
    debtNow: position.lines.find((l) => l.asset === deploy.assets.USDC)?.debt ?? 0n, dRateNow: BigInt(reserve.value.data.d_rate), chainSpends: leaves.value,
  });
  return { statement, keys };
}

export function Statements({ vault, expected }: { vault: string; expected?: string }) {
  const expectedKey = knownViewPublicKey(vault) ?? expected;
  const secret = storedViewSecret(vault);
  function saveKey() {
    const url = URL.createObjectURL(new Blob([JSON.stringify({ vault, viewKey: secret }, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url; a.download = "switch-view-key.json"; a.click();
    URL.revokeObjectURL(url);
  }
  const [view, setView] = useState<ViewKey | null>(null);
  const [data, setData] = useState<Loaded | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pasted, setPasted] = useState(""), [days, setDays] = useState(7), [link, setLink] = useState(""), [copied, setCopied] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!view) return;
    let live = true;
    setData(null); setLink("");
    load(view, vault).then((d) => live && setData(d)).catch((e) => live && setErr(why(e)));
    return () => { live = false; };
  }, [view, vault]);

  async function useKey(make: () => Promise<ViewKey>) {
    setErr(null);
    try {
      const k = await make();
      if (expectedKey && k.publicKey !== expectedKey) throw new Error("This key cannot read this vault's memos. Use the sponsor wallet or its exported view key.");
      setView(k);
    } catch (e) { setErr(why(e)); }
  }
  const withWallet = () => useKey(async () => {
    const r = await signMessage(viewKeyMessage(vault), { networkPassphrase: NET.passphrase });
    if (r.error || !r.signedMessage) throw new Error("The wallet did not sign the message.");
    return viewKeyFromSignature(typeof r.signedMessage === "string" ? fromB64(r.signedMessage) : new Uint8Array(r.signedMessage));
  });
  async function withFile(f?: File) {
    if (!f) return;
    const text = await f.text();
    if (file.current) file.current.value = "";
    // A plain 64-hex key, or a JSON file that has one as "viewKey".
    const key = /"viewKey"\s*:\s*"([0-9a-f]{64})"/i.exec(text)?.[1] ?? text.trim();
    await useKey(async () => { if (!/^[0-9a-f]{64}$/i.test(key)) throw new Error("That file does not hold a view key (64 hex characters)."); return viewKeyFromSecret(key); });
  }
  async function makeLink() {
    if (!data) return;
    const opened = data.statement.spends.filter((s) => s.memo);
    const keys = Object.fromEntries(opened.map((s) => [s.hash, data.keys[s.hash]]));
    const url = window.location.origin + disclosurePath({ v: 1, vault, exp: Math.floor(Date.now() / 1000) + days * 86_400, tx: [...opened.map((s) => s.hash), ...data.statement.repayments.map((r) => r.hash)] }, keys);
    setLink(url); setCopied(await navigator.clipboard.writeText(url).then(() => true, () => false));
  }

  if (!view) return (
    <div className="stack">
      <div className="gate">
        <span className="lock-ico"><Icon name="proof" /></span>
        <h2>Statements are locked</h2>
        <p>Every spend carries an encrypted memo. Only the vault sponsor's key opens them, and it never leaves this tab.</p>
        <div className="actions" style={{ margin: 0 }}>
          {secret
            ? <><button className="btn btn-primary" onClick={() => useKey(() => viewKeyFromSecret(secret))}>Unlock with this browser's key</button><button className="btn btn-ghost" onClick={saveKey}>Download view key</button></>
            : <button className="btn btn-primary" onClick={withWallet}>Unlock with Wallet</button>}
          <button className="btn btn-ghost" onClick={() => file.current?.click()}>Upload Key File</button>
          <input ref={file} type="file" hidden aria-label="View key file" onChange={(e) => withFile(e.target.files?.[0])} />
        </div>
      </div>
      <details className="details">
        <summary>Advanced: Paste view key</summary>
        <div className="details-body">
          <label className="field"><span className="field-in"><input type="password" aria-label="View key" placeholder="64 hex characters" value={pasted} onChange={(e) => setPasted(e.target.value)} /></span></label>
          <button className="btn btn-ghost btn-sm" disabled={!pasted} onClick={() => useKey(() => viewKeyFromSecret(pasted.trim()))}>Use key</button>
        </div>
      </details>
      {err && <div className="alert alert-bad" role="alert">{err}</div>}
    </div>
  );

  const s = data?.statement;
  return (
    <div className="statement stack">
      <div className="lines-head">
        <div><h2>Statement</h2><p className="muted" style={{ margin: "4px 0 0", fontSize: 14 }}>Each row is checked against its Testnet transaction.</p></div>
        <div className="actions no-print" style={{ margin: 0 }}>
          <button className="btn btn-primary" disabled={!s || !s.spends.some((x) => x.memo)} onClick={makeLink}>Share Auditor Link</button>
          <button className="btn btn-ghost" disabled={!s} onClick={() => downloadCsv(s!, "switch-statement.csv")}>Export CSV</button>
          <button className="btn btn-ghost" disabled={!s} onClick={() => window.print()}>Export PDF</button>
        </div>
      </div>
      {link && (
        <section className="card no-print">
          <div className="card-head"><h2>Auditor link{copied ? " copied" : ""}</h2><label className="muted">valid for <input className="days" type="number" min={1} max={90} value={days} onChange={(e) => { setDays(Math.max(1, Math.min(90, Number(e.target.value) || 1))); setLink(""); }} /> days</label></div>
          <label className="field"><span className="field-in"><input className="mono" readOnly aria-label="Auditor link" value={link} onFocus={(e) => e.target.select()} /></span></label>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>No login needed. It opens only the transactions listed below.</p>
        </section>
      )}
      {err && <div className="alert alert-bad" role="alert">{err}</div>}
      {!s && !err && <section className="card"><div className="empty">Reading records and checking each one on Testnet…</div></section>}
      {s && (
        <>
          <div className="stats four">
            <Stat label="Spent" value={amt(s.totals.spent, 7)} unit="USDC" />
            <Stat label="Repaid" value={amt(s.totals.repaid, 7)} unit="USDC" />
            <Stat label="Debt now" value={amt(s.totals.debtNow, 7)} unit="USDC" />
            <Stat label="Interest so far" value={s.totals.interest === null ? "—" : amt(s.totals.interest, 7, 4)} unit={s.totals.interest === null ? undefined : "USDC"} sub={s.totals.interest === null ? `${s.totals.listedSpends} of ${s.totals.chainSpends} spends on record` : undefined} />
          </div>
          <StatementTable s={s} />
        </>
      )}
    </div>
  );
}
