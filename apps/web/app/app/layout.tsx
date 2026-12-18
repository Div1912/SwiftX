"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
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
        <div className="content page" key={path}>{children}</div>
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
