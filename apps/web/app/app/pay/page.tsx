"use client";
import { useEffect, useState } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import deploy from "../../../../cli/testnet.json";
import { USDC_CLASSIC, hasUsdcTrustline } from "../../../../../sdk/credit";
import { parsePayLink } from "../../../../../sdk/delegate";
import { parseUnits } from "../../../../../sdk/positions";
import { ID_SUFFIX } from "../../../../../sdk/names";
import { useApp } from "../../../lib/app-context";
import { short } from "../../../lib/wallet";
import { PayeeSearch } from "../../../lib/ids";
import type { ScanResult } from "../../../lib/qr";
import { AmountField, PageHead, Pills, TxPanel, amt } from "../../../lib/ui";
import { ReceiveModal, ScanModal } from "./QrModals";
import { useSources } from "./sources";
import { BankQrTab, CashOutTab } from "./fiat";

const validAddr = (a: string) => StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a);
const CONTACTS = [
  { name: "Demo merchant", addr: deploy.delegate.vaults.B.demoMerchant },
  { name: "Demo sponsor wallet", addr: deploy.delegate.vaults.B.sponsor },
];
type Trust = "none" | "checking" | "ok" | "missing" | "contract";
export interface Filled { to: string; amount: string; label: string; note: string | null }

export default function Pay() {
  const { address, me } = useApp();
  const [tab, setTab] = useState(0);
  const [emv, setEmv] = useState("");
  const [scan, setScan] = useState(false), [recv, setRecv] = useState(false);
  const [filled, setFilled] = useState<Filled>({ to: "", amount: "", label: "", note: null });

  // Links and QR codes only prefill the form; they never send anything.
  useEffect(() => {
    const p = parsePayLink(window.location.search);
    setFilled({ to: p.to ?? "", amount: p.amount ?? "", label: p.label ?? "", note: null });
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t === "bankqr") setTab(1); else if (t === "inr") setTab(2);
  }, []);

  function applyScan(r: ScanResult) {
    setScan(false);
    if (r.emv) { setEmv(r.emv); setTab(1); return; }
    setTab(0);
    setFilled({ to: r.to, amount: r.amount ?? filled.amount, label: r.label ?? "", note: r.note ?? null });
  }

  return (
    <>
      <PageHead title="Pay" sub="Pay a Stellar address, a local bank QR or cash out to INR. Pick how you fund it and sign once."
        right={<button className="btn btn-sm" onClick={() => setRecv(true)}>Receive / My QR</button>} />
      <Pills tabs={["Stellar QR", "Local Bank QR", "Cash Out INR"]} tab={tab} onTab={setTab} />
      <div style={{ marginTop: 16 }}>
        {tab === 0 && <StellarTab filled={filled} setFilled={setFilled} onScan={() => setScan(true)} />}
        {tab === 1 && <BankQrTab payload={emv} setPayload={setEmv} onScan={() => setScan(true)} />}
        {tab === 2 && <CashOutTab />}
      </div>
      {scan && <ScanModal onResult={applyScan} onClose={() => setScan(false)} />}
      {recv && address && <ReceiveModal address={address} id={me?.name} onClose={() => setRecv(false)} />}
    </>
  );
}

function StellarTab({ filled, setFilled, onScan }: { filled: Filled; setFilled: (f: Filled) => void; onScan: () => void }) {
  const { address } = useApp();
  const [payeeId, setPayeeId] = useState("");
  const to = filled.to.trim(), toValid = validAddr(to);
  const payment = filled.amount.trim() === "" ? 0n : parseUnits(filled.amount, 7);
  const src = useSources(toValid && to !== address ? to : "", payment, () => setFilled({ ...filled, amount: "" }));

  // A G-address can only receive USDC with a trustline: check it before the user signs anything (contracts need none).
  const [trust, setTrust] = useState<Trust>("none");
  useEffect(() => {
    if (StrKey.isValidContract(to)) { setTrust("contract"); return; }
    if (!StrKey.isValidEd25519PublicKey(to)) { setTrust("none"); return; }
    let live = true;
    setTrust("checking");
    hasUsdcTrustline(to).then((ok) => live && setTrust(ok ? "ok" : "missing")).catch(() => live && setTrust("none"));
    return () => { live = false; };
  }, [to]);

  const problems: string[] = [];
  if (payment === null) problems.push("Amount must be a number like 40");
  if (to && !toValid) problems.push("Recipient must be a Stellar address (G… or C…)");
  if (to === address) problems.push("You cannot pay yourself");
  if (trust === "missing") problems.push(`This recipient cannot receive the USDC used by these pools yet. It needs a trustline to the Testnet USDC issued by ${USDC_CLASSIC.issuer.slice(0, 6)}…${USDC_CLASSIC.issuer.slice(-4)}. A USDC from another issuer is a different token. In Varial: Add token, then paste USDC:${USDC_CLASSIC.issuer}`);
  const ready = src.ready && problems.length === 0;

  async function submit() {
    if (!ready || payment === null) return;
    const who = filled.label ? `${filled.label} (${short(to)})` : short(to);
    await src.execute({ note: `Paid ${amt(payment, 7, 4)} USDC to ${who}`, merchant: filled.label || short(to), category: "Payment", invoiceId: `pay-${Date.now()}` });
  }

  const trustText: Record<Trust, string> = { none: "", checking: "Checking USDC readiness…", ok: "Ready to receive USDC", missing: "Needs a USDC trustline", contract: "Contract wallet, ready for USDC" };
  const trustTone = trust === "ok" || trust === "contract" ? "ok" : trust === "missing" ? "bad" : "";
  const choose = (addr: string, label: string, id = "") => { setFilled({ ...filled, to: addr, label, note: null }); setPayeeId(id); src.tx.reset(); };

  return (
    <div className="app-grid">
      <section className="card">
        <div className="card-head"><h2>Paying to</h2></div>
        {toValid ? (
          <div className="pay-recip">
            <span aria-hidden className="pay-av">{(filled.label || "R").slice(0, 1).toUpperCase()}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>{filled.label || "Recipient"}</div>
              <div className="mono" style={{ fontSize: 12.5 }}>{payeeId ? `${payeeId}${ID_SUFFIX} · ` : ""}{short(to)}</div>
            </div>
            {trust !== "none" && <span className={`badge ${trustTone}`}>{trustText[trust]}</span>}
            <button className="btn btn-ghost btn-sm" onClick={() => choose("", "")} disabled={src.running}>Change</button>
          </div>
        ) : (
          <>
            <button className="btn btn-primary wide" onClick={onScan} disabled={src.running}>Scan QR</button>
            <div className="chips" style={{ margin: "10px 0" }}>
              {CONTACTS.map((c) => <button key={c.addr} className="chip" onClick={() => choose(c.addr, c.name)}>{c.name}</button>)}
            </div>
            <PayeeSearch self={address} disabled={src.running} onPick={(p) => choose(p.owner, p.label ?? "", p.name ?? "")} />
          </>
        )}
        {src.picker}
        <AmountField label="Amount to pay" unit="USDC" value={filled.amount} onChange={(v) => { setFilled({ ...filled, amount: v }); src.tx.reset(); }} disabled={src.running} />
        {filled.note && <div className="alert alert-warn">{filled.note}</div>}
        {problems.map((p) => <div key={p} className="alert alert-bad">{p}</div>)}
        {src.messages}
        <button className="btn btn-accent wide" onClick={submit} disabled={!ready}>{(payment ?? 0n) === 0n ? "Enter an amount" : src.buttonText}</button>
        <TxPanel tx={src.tx} done="Payment confirmed" />
      </section>
      <aside className="stack">{src.summary}</aside>
    </div>
  );
}
