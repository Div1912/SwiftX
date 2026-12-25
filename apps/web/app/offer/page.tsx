"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import deploy from "../../../cli/testnet.json";
import { fmt, parseUnits, server } from "../../../../sdk/positions";
import { cancelOffer, decodeOffer, depositsIn, encodeOffer, readQuote, signOffer, takeOffer, unsignedOffer, type Deposit, type Offer, type SeatQuote, type SignedOffer } from "../../../../sdk/seat";
import { ThemeToggle } from "../../lib/ThemeToggle";
import { connect, varialAuthSigner, varialSigner } from "../../lib/wallet";
import { loadSession, signAuthWithPasskey } from "../../lib/passkey";

// Leave a pool by handing the savings to someone else (contracts/seat-swap, Stellar Testnet). With no offer in the
// link: pick a deposit, sign one offer, share the link. With one: see exactly what it gives and take it.
const SEAT = deploy.seatSwap.contract;
const POOLS: Record<string, string> = { [deploy.pools.A]: "Pool A", [deploy.pools.B]: "Pool B" };
const TOKENS: Record<string, string> = { [deploy.assets.XLM]: "XLM", [deploy.assets.USDC]: "USDC" };
const DISCOUNTS = [100, 200, 500], LENGTHS: [string, number][] = [["1 hour", 720], ["1 day", 17_280], ["1 week", 120_960]];
const num = (v: bigint) => Number(fmt(v, 7)).toLocaleString("en-US", { maximumFractionDigits: 2 });
const less = (q: SeatQuote) => (Number(((q.value - q.price) * 10_000n) / q.value) / 100).toFixed(2);
const say = (e: unknown) => ((e as Error)?.message ?? String(e)).replace("simulation failed: ", "").split("\n")[0].slice(0, 200);
/** Only offers on the pools and tokens this app knows are shown. An offer on an unknown contract could be a trap. */
const known = (o: Offer) => o.door.kind === "Blend" && !!POOLS[o.door.place] && !!TOKENS[o.asset];

export default function OfferPage() {
  const [hash, setHash] = useState<string | null>(null);
  useEffect(() => {
    const read = () => setHash(window.location.hash.slice(1));
    read(); window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  return (
    <>
      <header className="wrap topbar">
        <Link href="/" className="brand"><span className="brand-mark" />SWITCH</Link>
        <div className="row"><span className="badge">Stellar Testnet</span><ThemeToggle /><Link href="/leave" className="btn btn-ghost btn-sm">Mainnet cash</Link></div>
      </header>
      <main className="wrap" style={{ display: "grid", gap: 20, padding: "24px 24px 48px" }}>
        {hash === null ? null : hash ? <Take text={hash} /> : <Make />}
      </main>
      <footer className="wrap footer">SWITCH is experimental software on Stellar Testnet. It is unaudited.</footer>
    </>
  );
}

function Make() {
  const [me, setMe] = useState("");
  const [deposits, setDeposits] = useState<Deposit[] | null>(null);
  const [pick, setPick] = useState(0);
  const [amount, setAmount] = useState("");
  const [bps, setBps] = useState(200);
  const [length, setLength] = useState(17_280);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);

  const start = async () => {
    setErr(""); setBusy(true);
    try {
      const passkey = loadSession();
      const r = passkey ? { address: passkey.contractId } : await connect();
      if ("error" in r) throw new Error(r.error);
      setMe(r.address);
      setDeposits((await Promise.all(Object.keys(POOLS).map((p) => depositsIn(p, r.address)))).flat().filter((d) => TOKENS[d.asset]));
    } catch (e) { setErr(say(e)); }
    setBusy(false);
  };
  const d = deposits?.[pick];
  const units = d ? parseUnits(amount, 7) : null;
  const ok = !!d && units !== null && units > 0n && units <= d.amount;

  const sign = async () => {
    if (!d || !units) return;
    setErr(""); setBusy(true); setLink(""); setCopied(false);
    try {
      const { sequence } = await server().getLatestLedger();
      const offer: Offer = {
        seller: me, door: { kind: "Blend", place: d.pool, collateral: d.collateral }, asset: d.asset, amount: units,
        start: sequence, end: sequence + length, maxDiscountBps: bps, minReceive: units - (units * BigInt(bps)) / 10_000n, id: BigInt(Date.now()),
      };
      const passkey = loadSession();
      const signed: SignedOffer = passkey
        ? { offer, auth: await signAuthWithPasskey(passkey, unsignedOffer(SEAT, offer), offer.end + 1) }
        : await signOffer(SEAT, offer, varialAuthSigner(me));
      setLink(`${window.location.origin}/offer#${encodeOffer(signed)}`);
    } catch (e) { setErr(say(e)); }
    setBusy(false);
  };

  return (
    <>
      <div>
        <h1 style={{ margin: "0 0 6px" }}>Leave without waiting for the pool</h1>
        <p className="muted" style={{ margin: 0 }}>
          Hand your deposit to someone who wants to save. You sign one offer and share the link. The discount starts at zero and rises
          until somebody takes it. You are paid by the buyer, so it works even when the pool has no cash.
        </p>
      </div>
      <section className="card" style={{ display: "grid", gap: 14 }}>
        {!deposits && <button className="btn btn-primary" style={{ justifySelf: "start" }} disabled={busy} onClick={start}>{busy ? "Reading your deposits…" : "Show my deposits"}</button>}
        {deposits?.length === 0 && <p style={{ margin: 0 }}>This wallet has no deposit in Pool A or Pool B yet. Add one in <Link href="/app/borrow">the app</Link>, or see it work with no wallet: <span className="mono">npm run demo:seat</span>.</p>}
        {!!deposits?.length && d && (
          <>
            <label style={{ display: "grid", gap: 6 }}>Deposit
              <select value={pick} onChange={(e) => { setPick(Number(e.target.value)); setAmount(""); }}>
                {deposits.map((x, i) => <option key={`${x.pool}${x.asset}${x.collateral}`} value={i}>{num(x.amount)} {TOKENS[x.asset]} in {POOLS[x.pool]}{x.collateral ? "" : ", not used as collateral"}</option>)}
              </select>
            </label>
            <label style={{ display: "grid", gap: 6 }}>Amount to leave with
              <span style={{ display: "flex", gap: 8 }}>
                <input className="num" style={{ flex: 1 }} inputMode="decimal" placeholder={`up to ${num(d.amount)}`} value={amount} onChange={(e) => setAmount(e.target.value)} />
                <button className="btn btn-ghost btn-sm" onClick={() => setAmount(fmt(d.amount, 7))}>All</button>
              </span>
            </label>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}><span>Most I would give up</span>
              {DISCOUNTS.map((b) => <button key={b} className={`btn btn-sm ${b === bps ? "btn-primary" : "btn-ghost"}`} onClick={() => setBps(b)}>{b / 100}%</button>)}
            </div>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}><span>Reached after</span>
              {LENGTHS.map(([name, l]) => <button key={l} className={`btn btn-sm ${l === length ? "btn-primary" : "btn-ghost"}`} onClick={() => setLength(l)}>{name}</button>)}
            </div>
            {ok && <p style={{ margin: 0 }}>You get between {num(units - (units * BigInt(bps)) / 10_000n)} and {num(units)} {TOKENS[d.asset]}. Signing sends nothing and costs nothing.</p>}
            <button className="btn btn-primary" style={{ justifySelf: "start" }} disabled={!ok || busy} onClick={sign}>{busy ? "Waiting for your wallet…" : "Sign the offer"}</button>
          </>
        )}
        {err && <p style={{ margin: 0 }}>{err}</p>}
        {link && (
          <div style={{ display: "grid", gap: 8 }}>
            <p style={{ margin: 0 }}><b>Your offer is ready.</b> Anyone with this link can take it as you signed it, and nobody can change it.</p>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <button className="btn btn-primary btn-sm" onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true)).catch(() => {})}>{copied ? "Copied" : "Copy link"}</button>
              <a className="btn btn-ghost btn-sm" href={link}>Open it</a>
            </div>
          </div>
        )}
      </section>
    </>
  );
}

function Take({ text }: { text: string }) {
  const [signed, setSigned] = useState<SignedOffer | null>(null);
  const [quote, setQuote] = useState<(SeatQuote & { ledger: number }) | null>(null);
  const [state, setState] = useState("");
  const [err, setErr] = useState("");
  const [done, setDone] = useState<{ text: string; explorer: string } | null>(null);

  const refresh = useCallback(async (o: Offer) => { try { setQuote(await readQuote(SEAT, o)); setErr(""); } catch (e) { setQuote(null); setErr(say(e)); } }, []);
  useEffect(() => {
    setSigned(null); setQuote(null); setErr(""); setDone(null);
    try {
      const s = decodeOffer(SEAT, text);
      if (!known(s.offer)) throw new Error("This offer is on a pool SWITCH does not know, so it is not shown.");
      setSigned(s); void refresh(s.offer);
      const id = setInterval(() => void refresh(s.offer), 15_000);
      return () => clearInterval(id);
    } catch (e) { setErr(say(e)); }
  }, [text, refresh]);

  const run = async (what: "take" | "cancel") => {
    if (!signed) return;
    setErr("");
    try {
      setState("Waiting for your wallet…");
      const w = await connect();
      if ("error" in w) throw new Error(w.error);
      if (what === "cancel" && w.address !== signed.offer.seller) throw new Error("Only the wallet that signed this offer can cancel it.");
      const q = what === "take" ? await readQuote(SEAT, signed.offer) : null;
      setState(what === "take" ? "Swapping places…" : "Cancelling…");
      const r = q ? await takeOffer(SEAT, signed, w.address, q.price, varialSigner) : await cancelOffer(SEAT, signed.offer, varialSigner);
      if (r.status !== "confirmed") throw new Error(r.error ?? "It did not go through. Nothing changed.");
      setDone({ text: q ? "Done. The savings are yours and the seller has been paid." : "Cancelled. This link no longer works.", explorer: r.explorer });
    } catch (e) { setErr(say(e)); }
    setState("");
  };

  const o = signed?.offer, token = o ? TOKENS[o.asset] : "";
  return (
    <>
      <div>
        <h1 style={{ margin: "0 0 6px" }}>{o ? `${num(o.amount)} ${token} of savings, for less` : "Savings for less"}</h1>
        <p className="muted" style={{ margin: 0 }}>Someone wants to leave a lending pool now. Pay them, and their deposit becomes yours in the same transaction. It keeps earning from there.</p>
      </div>
      {err && <section className="card"><p style={{ margin: 0 }}>{err}</p></section>}
      {o && !done && (
        <section className="card" style={{ display: "grid", gap: 12 }}>
          <table className="cmp wide"><tbody>
            <tr><td>You get</td><td>{num(o.amount)} {token} in {POOLS[o.door.place]}</td></tr>
            <tr><td>You pay now</td><td>{quote ? `${num(quote.price)} ${token}, ${less(quote)}% less` : "not open now"}</td></tr>
            <tr><td>The discount</td><td>rises to {o.maxDiscountBps / 100}%, unless someone takes it first</td></tr>
            <tr><td>Seller</td><td className="mono">{o.seller.slice(0, 6)}…{o.seller.slice(-4)}</td></tr>
          </tbody></table>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>The pool may be short of cash, which can be why the seller is leaving. You may have to wait, or pass it on the same way, before you can withdraw.</p>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button className="btn btn-primary" disabled={!quote || !!state} onClick={() => run("take")}>{state || (quote ? `Pay ${num(quote.price)} ${token}` : "Not open")}</button>
            <button className="btn btn-ghost btn-sm" disabled={!!state} onClick={() => run("cancel")}>I signed this, cancel it</button>
          </div>
        </section>
      )}
      {done && <section className="card"><p style={{ margin: 0 }}><b>{done.text}</b> <a href={done.explorer} target="_blank" rel="noreferrer">See it on Stellar Expert</a>.</p></section>}
      <p className="muted" style={{ margin: 0 }}><Link href="/offer">Make your own offer</Link></p>
    </>
  );
}
