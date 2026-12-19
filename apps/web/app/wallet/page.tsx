"use client";
// Passkey smart wallet (Testnet Experimental): balance, your ID, receive by QR and send to a name.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { StrKey, nativeToScVal } from "@stellar/stellar-sdk";
import deploy from "../../../cli/testnet.json";
import { USDC_CLASSIC, hasUsdcTrustline, tokenBalance } from "../../../../sdk/credit";
import { ID_SUFFIX, nameOf, type Named } from "../../../../sdk/names";
import { NET, addr, parseUnits } from "../../../../sdk/positions";
import { ThemeToggle } from "../../lib/ThemeToggle";
import { NAMES, PayeeSearch, rememberPayee, type Payee } from "../../lib/ids";
import { clearSession, friendly, invokeAsPasskey, loadSession, type PasskeySession } from "../../lib/passkey";
import { qrSvg } from "../../lib/qr";
import { AmountField, Row, amt } from "../../lib/ui";
import { short } from "../../lib/wallet";

const USDC = deploy.assets.USDC;
interface Sent { hash: string; note: string }
const logKey = (a: string) => `switch:wallet-sent:${a}`;
const loadSent = (a: string): Sent[] => { try { const v = JSON.parse(localStorage.getItem(logKey(a)) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };

export default function Wallet() {
  const router = useRouter();
  const [session, setSession] = useState<PasskeySession | null>(null);
  const [me, setMe] = useState<Named | null>(null);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [to, setTo] = useState<Payee | null>(null);
  const [amountText, setAmountText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; hash?: string } | null>(null);
  const [sent, setSent] = useState<Sent[]>([]);
  const [copied, setCopied] = useState(false);
  const [canReceive, setCanReceive] = useState(true);

  const refresh = useCallback((a: string) => tokenBalance(USDC, a).then(setBalance).catch(() => {}), []);
  useEffect(() => {
    const s = loadSession();
    if (!s) { router.replace("/login?choose=1"); return; }
    nameOf(NAMES, s.contractId).then((rec) => {
      if (!rec) { router.replace("/login"); return; }
      setSession(s); setMe(rec); setSent(loadSent(s.contractId)); refresh(s.contractId);
    }).catch((e) => setError(friendly(e)));
  }, [router, refresh]);

  // A G account can only receive USDC with a trustline: say so before the passkey prompt.
  useEffect(() => {
    setCanReceive(true);
    if (!to || !StrKey.isValidEd25519PublicKey(to.owner)) return;
    let live = true;
    hasUsdcTrustline(to.owner).then((ok) => live && setCanReceive(ok)).catch(() => {});
    return () => { live = false; };
  }, [to]);

  const amount = amountText.trim() === "" ? 0n : parseUnits(amountText, 7);
  const qr = useMemo(() => (session ? qrSvg(session.contractId, 200) : ""), [session]);
  if (!session || !me) return <main className="splash"><span className="brand-mark pulse" /><div className="splash-bar"><i /></div><p>{error ?? "Opening your wallet…"}</p></main>;

  const tooMuch = balance !== null && amount !== null && amount > balance;
  const ready = !!to && canReceive && !!amount && amount > 0n && !tooMuch && !busy;

  async function send() {
    if (!ready || !to || !amount || !session) return;
    setBusy(true); setError(null); setNote(null);
    try {
      const hash = await invokeAsPasskey(session, USDC, "transfer", [addr(session.contractId), addr(to.owner), nativeToScVal(amount, { type: "i128" })]);
      const text = `Sent ${amt(amount, 7, 4)} USDC to ${to.name ? `${to.name}${ID_SUFFIX}` : short(to.owner)}`;
      rememberPayee(session.contractId, to.owner);
      const log = [{ hash, note: text }, ...loadSent(session.contractId)].slice(0, 20);
      localStorage.setItem(logKey(session.contractId), JSON.stringify(log));
      setSent(log); setNote({ text, hash }); setTo(null); setAmountText("");
      await refresh(session.contractId);
    } catch (e) { setError(friendly(e)); } finally { setBusy(false); }
  }
  async function faucet() {
    setBusy(true); setError(null); setNote(null);
    try {
      const r = await fetch("/api/faucet", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ wallet: session!.contractId }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "Could not send test USDC.");
      setNote({ text: `${j.amount} test USDC arrived.`, hash: j.hash });
      await refresh(session!.contractId);
    } catch (e) { setError(friendly(e)); } finally { setBusy(false); }
  }

  return (
    <>
      <header className="wrap topbar">
        <Link href="/" className="brand"><span className="brand-mark" />SWITCH</Link>
        <div className="row">
          <ThemeToggle />
          <button className="btn btn-ghost btn-sm" onClick={() => { clearSession(); router.push("/login?choose=1"); }}>Sign out</button>
        </div>
      </header>
      <main className="wrap" style={{ paddingBlock: 24 }}>
        <p style={{ marginTop: 0 }}><span className="badge">Testnet Experimental (Unaudited Passkey Kit)</span></p>
        <div className="app-grid">
          <div className="stack">
            <section className="card">
              <div className="card-head"><h2>Hello, {me.label}</h2><span className="badge ok">{me.name}{ID_SUFFIX}</span></div>
              <div className="mini-l">Balance</div>
              <div className="num" style={{ fontSize: 44, fontWeight: 700, letterSpacing: "-0.04em" }}>{balance === null ? "…" : amt(balance, 7)} <span className="muted" style={{ fontSize: 18 }}>USDC</span></div>
              <button className="btn btn-sm" onClick={faucet} disabled={busy}>Get test USDC</button>
            </section>
            <section className="card">
              <div className="card-head"><h2>Send money</h2></div>
              {to ? (
                <div className="pay-recip">
                  <span aria-hidden className="pay-av">{(to.label ?? "?").slice(0, 1).toUpperCase()}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{to.label ?? "Wallet address"}</div>
                    <div className="mono">{to.name ? `${to.name}${ID_SUFFIX} · ` : ""}{short(to.owner)}</div>
                  </div>
                  <button className="btn btn-ghost btn-sm" onClick={() => setTo(null)} disabled={busy}>Change</button>
                </div>
              ) : <PayeeSearch self={session.contractId} onPick={setTo} disabled={busy} />}
              <AmountField label="Amount" unit="USDC" value={amountText} onChange={setAmountText} max={balance === null ? undefined : `${amt(balance, 7)} USDC in wallet`} disabled={busy} />
              {amount === null && <div className="alert alert-bad">Amount must be a number like 40</div>}
              {tooMuch && <div className="alert alert-bad">That is more than your balance.</div>}
              {!canReceive && <div className="alert alert-bad">This recipient has no trustline for the Testnet USDC ({USDC_CLASSIC.issuer.slice(0, 6)}…), so it cannot receive it yet.</div>}
              <button className="btn btn-accent wide" onClick={send} disabled={!ready}>{busy ? "Working…" : "Send with passkey"}</button>
              {error && <div className="alert alert-bad">{error}</div>}
              {note && <div className="alert alert-warn">{note.text} {note.hash && <a href={`${NET.explorer}${note.hash}`} target="_blank" rel="noreferrer">View on Explorer</a>}</div>}
            </section>
          </div>
          <aside className="stack">
            <section className="card">
              <div className="card-head"><h2>Receive</h2></div>
              <div style={{ display: "grid", placeItems: "center", background: "#fff", borderRadius: 20, padding: 12 }} dangerouslySetInnerHTML={{ __html: qr }} />
              <p style={{ textAlign: "center", fontWeight: 700, fontSize: 20, margin: "10px 0 2px" }}>{me.name}{ID_SUFFIX}</p>
              <p className="mono" style={{ textAlign: "center" }}>{session.contractId}</p>
              <button className="btn wide" onClick={() => { navigator.clipboard?.writeText(`${me.name}${ID_SUFFIX}`); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? "Copied" : "Copy my ID"}</button>
            </section>
            <section className="card">
              <div className="card-head"><h2>Sent from this device</h2></div>
              {sent.length === 0 ? <div className="empty">Nothing yet.</div> : sent.map((x) => <Row key={x.hash} k={x.note} v={<a href={`${NET.explorer}${x.hash}`} target="_blank" rel="noreferrer">Explorer</a>} />)}
              <p className="muted ids-none">Borrowing, repaying, switching pools and credit lines use a Varial wallet today.</p>
            </section>
          </aside>
        </div>
      </main>
    </>
  );
}
