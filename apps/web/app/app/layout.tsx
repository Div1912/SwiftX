"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Asset } from "@stellar/stellar-sdk";
import { USDC_CLASSIC, hasUsdcTrustline } from "../../../../sdk/credit";
import { executeClassic, trustlineOp } from "../../../../sdk/tx";
import { freighterSigner } from "../../lib/wallet";
import type { ReactNode } from "react";
import { AppProvider, useApp } from "../../lib/app-context";
import { Icon } from "../../lib/icons";
import { short } from "../../lib/wallet";

const NAV = [
  { href: "/app", label: "Overview", icon: "home" },
  { href: "/app/borrow", label: "Borrow", icon: "borrow" },
  { href: "/app/repay", label: "Repay", icon: "repay" },
  { href: "/app/pay", label: "Pay", icon: "pay" },
  { href: "/app/switch", label: "Switch pool", icon: "switch" },
  { href: "/app/cards", label: "Credit lines", icon: "credit" },
  { href: "/app/activity", label: "Activity", icon: "activity" },
];
const isOn = (path: string, href: string) => (href === "/app" ? path === "/app" : path.startsWith(href));

/** One-click USDC trustline: without it a wallet cannot receive the pools' USDC (borrow, pay and credit lines all send USDC). */
function UsdcBanner() {
  const { address, load, balances } = useApp();
  const [faucet, setFaucet] = useState<boolean>(false), [got, setGot] = useState<string | null>(null);
  const [has, setHas] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  useEffect(() => { let live = true; hasUsdcTrustline(address).then((ok) => live && setHas(ok)).catch(() => live && setHas(true)); return () => { live = false; }; }, [address]);
  useEffect(() => { fetch("/api/faucet").then((r) => r.json()).then((j) => setFaucet(!!j.available)).catch(() => {}); }, []);
  async function drip() {
    setBusy(true); setErr(null);
    try {
      const r = await fetch("/api/faucet", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ wallet: address }) });
      const j = await r.json();
      if (!r.ok) setErr(j.error ?? "Could not send test USDC."); else { setGot(`${j.amount} test USDC sent to your wallet.`); await load(); }
    } catch { setErr("Could not reach the server."); } finally { setBusy(false); }
  }
  if (has === true && faucet && (got || (balances && balances.usdc < 500_000_000n))) return (
    <div className="banner" style={{ marginBottom: 20 }}>
      <span className="banner-ico">$</span>
      <div><b>{got ? "Test USDC received" : "Need test USDC?"}</b><p>{err ?? got ?? "Get 500 free test USDC in your wallet to try borrowing, paying and credit lines."}</p></div>
      {!got && <button className="btn btn-primary btn-sm" disabled={busy} onClick={drip}>{busy ? "Sending…" : "Get test USDC"}</button>}
    </div>
  );
  if (has !== false) return null;
  async function add() {
    setBusy(true); setErr(null);
    try {
      const r = await executeClassic(trustlineOp(new Asset(USDC_CLASSIC.code, USDC_CLASSIC.issuer)), address, freighterSigner);
      if (r.status === "confirmed") { setHas(true); await load(); } else setErr(r.error ?? "It did not go through. Nothing changed.");
    } catch (e) { setErr((e as Error).message.split("\n")[0]); } finally { setBusy(false); }
  }
  return (
    <div className="banner warn" style={{ marginBottom: 20 }}>
      <span className="banner-ico">!</span>
      <div><b>Add USDC to your wallet</b><p>{err ?? "Your wallet needs to be set up once to hold this app's USDC. It takes one click and a small network fee."}</p></div>
      <button className="btn btn-primary btn-sm" disabled={busy} onClick={add}>{busy ? "Waiting for Freighter…" : "Add USDC"}</button>
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { address, radar } = useApp();
  const risky = radar && [...radar.a, ...radar.b].some((s) => s.level === "alert");
  const here = NAV.find((n) => isOn(path, n.href));
  const hue = address ? (address.charCodeAt(1) * 7 + address.charCodeAt(5) * 13) % 360 : 250;
  return (
    <div className="shell">
      <div className="route-bar" key={path} aria-hidden="true"><i /></div>
      <aside className="rail">
        <Link href="/" aria-label="SWITCH home"><span className="brand-mark" /></Link>
        <nav aria-label="Main">
          {NAV.slice(0, 4).map((n) => (
            <Link key={n.href} href={n.href} className="ri" data-tip={n.label} aria-label={n.label} aria-current={isOn(path, n.href) ? "page" : undefined}><Icon name={n.icon} /></Link>
          ))}
          <hr />
          {NAV.slice(4, 6).map((n) => (
            <Link key={n.href} href={n.href} className="ri" data-tip={n.label} aria-label={n.label} aria-current={isOn(path, n.href) ? "page" : undefined}>
              <Icon name={n.icon} />{n.href === "/app/switch" && risky && <span className="alert-dot" />}
            </Link>
          ))}
          <hr />
          <Link href="/app/activity" className="ri" data-tip="Activity" aria-label="Activity" aria-current={isOn(path, "/app/activity") ? "page" : undefined}><Icon name="activity" /></Link>
          <Link href="/proof" className="ri" data-tip="Proof on Testnet" aria-label="Proof"><Icon name="proof" /></Link>
        </nav>
        <span className="me" title={address} style={{ background: `linear-gradient(145deg, hsl(${hue} 80% 72%), hsl(${(hue + 50) % 360} 70% 52%))` }} />
      </aside>
      <div className="main">
        <header className="top">
          <div className="crumb"><span>SWITCH</span><i>/</i><b>{here?.label ?? "Overview"}</b></div>
          <div className="row">
            <span className="net"><i />Stellar Testnet</span>
            <span className="addr" title={address}><span className="dot ok" />{short(address)}</span>
            <Link href="/" className="btn btn-ghost btn-sm">Log out</Link>
          </div>
        </header>
        <div className="content page" key={path}><UsdcBanner />{children}</div>
      </div>
      <nav className="tabbar" aria-label="Main">
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} aria-current={isOn(path, n.href) ? "page" : undefined}><Icon name={n.icon} />{n.label.split(" ")[0]}</Link>
        ))}
      </nav>
    </div>
  );
}

export default function AppLayout({ children }: { children: ReactNode }) {
  return <AppProvider><Shell>{children}</Shell></AppProvider>;
}
