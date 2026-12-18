"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { AppProvider, useApp } from "../../lib/app-context";
import { short } from "../../lib/wallet";

const GROUPS = [
  { title: "Manage", items: [
    { href: "/app", label: "Overview", icon: "◧", sub: "Your loans and wallet" },
    { href: "/app/borrow", label: "Borrow", icon: "↥", sub: "Deposit collateral, borrow USDC" },
    { href: "/app/repay", label: "Repay", icon: "↧", sub: "Pay down your debt" },
    { href: "/app/pay", label: "Pay", icon: "↗", sub: "Send USDC, borrow the rest" },
  ] },
  { title: "Protect and share", items: [
    { href: "/app/switch", label: "Switch pool", icon: "⇄", sub: "Move your loan to a cheaper pool" },
    { href: "/app/cards", label: "Credit lines", icon: "❖", sub: "Let someone spend up to a limit" },
  ] },
  { title: "History", items: [
    { href: "/app/activity", label: "Activity", icon: "≡", sub: "Your past transactions" },
  ] },
];
const NAV = GROUPS.flatMap((g) => g.items);
const isOn = (path: string, href: string) => (href === "/app" ? path === "/app" : path.startsWith(href));

function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { address, radar } = useApp();
  const risky = radar && [...radar.a, ...radar.b].some((s) => s.level === "alert");
  const here = NAV.find((n) => isOn(path, n.href));
  const hue = address ? (address.charCodeAt(1) * 7 + address.charCodeAt(5) * 13) % 360 : 250;
  return (
    <div className="shell">
      <div className="route-bar" key={path} aria-hidden="true"><i /></div>
      <aside className="side">
        <Link href="/" className="brand"><span className="brand-mark" />SWITCH</Link>
        <nav>
          {GROUPS.map((g) => (
            <div className="nav-group" key={g.title}>
              <span className="nav-title">{g.title}</span>
              {g.items.map((n) => (
                <Link key={n.href} href={n.href} className={`nav ${isOn(path, n.href) ? "on" : ""}`}>
                  <span className="ico">{n.icon}</span>{n.label}
                  {n.href === "/app/switch" && risky && <span className="nav-dot" title="Risk monitor alert" />}
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <div className="side-foot">
          <Link href="/proof" className="nav"><span className="ico">✓</span>Proof</Link>
          <div className="me">
            <span className="av" style={{ background: `linear-gradient(145deg, hsl(${hue} 80% 72%), hsl(${(hue + 50) % 360} 70% 52%))` }} />
            <div><b>{short(address)}</b><span><i className="dot ok" />Stellar Testnet</span></div>
          </div>
        </div>
      </aside>
      <div className="main">
        <header className="top">
          <div className="crumb"><span>SWITCH</span><i>/</i><b>{here?.label ?? "Overview"}</b></div>
          <div className="row">
            <span className="badge">Testnet · unaudited</span>
            <span className="addr" title={address}><span className="dot ok" />{short(address)}</span>
            <Link href="/" className="btn btn-ghost btn-sm">Log out</Link>
          </div>
        </header>
        <div className="content page" key={path}>{children}</div>
      </div>
      <nav className="tabbar">
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} className={isOn(path, n.href) ? "on" : ""}><span>{n.icon}</span>{n.label.split(" ")[0]}</Link>
        ))}
      </nav>
    </div>
  );
}

export default function AppLayout({ children }: { children: ReactNode }) {
  return <AppProvider><Shell>{children}</Shell></AppProvider>;
}
