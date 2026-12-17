"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { AppProvider, useApp } from "../../lib/app-context";
import { short } from "../../lib/wallet";

const NAV = [
  { href: "/app", label: "Overview", icon: "◧" },
  { href: "/app/borrow", label: "Borrow", icon: "↥" },
  { href: "/app/repay", label: "Repay", icon: "↧" },
  { href: "/app/switch", label: "Switch & Protect", icon: "⇄" },
  { href: "/app/activity", label: "Activity", icon: "≡" },
];

function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { address, radar } = useApp();
  const risky = radar && [...radar.a, ...radar.b].some((s) => s.level === "alert");
  return (
    <div className="shell">
      <aside className="side">
        <Link href="/" className="brand"><span className="brand-mark" />SWITCH</Link>
        <nav>
          {NAV.map((n) => {
            const on = n.href === "/app" ? path === "/app" : path.startsWith(n.href);
            return (
              <Link key={n.href} href={n.href} className={`nav ${on ? "on" : ""}`}>
                <span className="ico">{n.icon}</span>{n.label}
                {n.href === "/app/switch" && risky && <span className="nav-dot" title="PoolGuard alert" />}
              </Link>
            );
          })}
          <span className="nav off" title="Next release step"><span className="ico">↗</span>Pay<em>soon</em></span>
        </nav>
        <div className="side-foot">
          <Link href="/proof" className="nav"><span className="ico">✓</span>Proof</Link>
          <span className="badge">Testnet · unaudited</span>
        </div>
      </aside>
      <div className="main">
        <header className="top">
          <span className="muted" style={{ fontSize: 13 }}>Stellar Testnet</span>
          <div className="row">
            <span className="addr" title={address}><span className="dot ok" />{short(address)}</span>
            <Link href="/" className="btn btn-ghost btn-sm">Log out</Link>
          </div>
        </header>
        <div className="content">{children}</div>
      </div>
      <nav className="tabbar">
        {NAV.map((n) => {
          const on = n.href === "/app" ? path === "/app" : path.startsWith(n.href);
          return <Link key={n.href} href={n.href} className={on ? "on" : ""}><span>{n.icon}</span>{n.label.split(" ")[0]}</Link>;
        })}
      </nav>
    </div>
  );
}

export default function AppLayout({ children }: { children: ReactNode }) {
  return <AppProvider><Shell>{children}</Shell></AppProvider>;
}
