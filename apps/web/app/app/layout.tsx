"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Asset } from "@stellar/stellar-sdk";
import { USDC_CLASSIC, hasUsdcTrustline } from "../../../../sdk/credit";
import { executeClassic, trustlineOp } from "../../../../sdk/tx";
import { varialSigner } from "../../lib/wallet";
import { AppProvider, useApp } from "../../lib/app-context";
import { Icon } from "../../lib/icons";
import { Motion } from "../../lib/Motion";
import { ThemeToggle } from "../../lib/ThemeToggle";
import { short } from "../../lib/wallet";
import { clearSession } from "../../lib/passkey";
import { keepCardLink } from "../../lib/card-link";
import { PROFILE_EVENT, cachedProfile } from "../../lib/profile";
import { initials } from "../../lib/profile-shape";

keepCardLink(); // a shared card link must be read before the login guard can redirect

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

/** A new passkey wallet is empty. Lending needs XLM as collateral, so offer the Testnet faucet. */
function XlmBanner() {
  const { address, load, balances } = useApp();
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  if (!address.startsWith("C") || !balances || balances.xlm > 0n) return null;
  async function get() {
    setBusy(true); setErr(null);
    try {
      const r = await fetch(`https://friendbot.stellar.org?addr=${address}`);
      if (!r.ok) setErr("Friendbot could not fund this wallet right now."); else await load();
    } catch { setErr("Could not reach friendbot."); } finally { setBusy(false); }
  }
  return (
    <div className="banner" style={{ marginBottom: 20 }}>
      <span className="banner-ico">X</span>
      <div><b>Get test XLM</b><p>{err ?? "Your new wallet is empty. Free Testnet XLM lets you use it as collateral to borrow. Network fees are already paid for you."}</p></div>
      <button className="btn btn-primary btn-sm" disabled={busy} onClick={get}>{busy ? "Sending…" : "Get test XLM"}</button>
    </div>
  );
}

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
      const r = await executeClassic(trustlineOp(new Asset(USDC_CLASSIC.code, USDC_CLASSIC.issuer)), address, varialSigner);
      if (r.status === "confirmed") { setHas(true); await load(); } else setErr(r.error ?? "It did not go through. Nothing changed.");
    } catch (e) { setErr((e as Error).message.split("\n")[0]); } finally { setBusy(false); }
  }
  return (
    <div className="banner warn" style={{ marginBottom: 20 }}>
      <span className="banner-ico">!</span>
      <div><b>Add USDC to your wallet</b><p>{err ?? "Your wallet needs to be set up once to hold this app's USDC. It takes one click and a small network fee."}</p></div>
      <button className="btn btn-primary btn-sm" disabled={busy} onClick={add}>{busy ? "Waiting for Varial…" : "Add USDC"}</button>
    </div>
  );
}

/** A wallet with no profile on this device is asked once per visit to set one up (or open the one it saved before). */
function ProfileBanner({ hasProfile }: { hasProfile: boolean }) {
  const path = usePathname();
  const [hidden, setHidden] = useState(true);
  useEffect(() => { setHidden(sessionStorage.getItem("switch:profile-banner") === "hidden"); }, []);
  if (hasProfile || hidden || path.startsWith("/app/profile")) return null;
  return (
    <div className="banner" style={{ marginBottom: 20 }}>
      <span className="banner-ico"><Icon name="user" /></span>
      <div><b>Set up your profile</b><p>Tell SWITCH your name and what you want to do, so the app can show the right things first. It takes a minute.</p></div>
      <span className="row" style={{ gap: 8 }}>
        <button className="btn btn-ghost btn-sm" onClick={() => { sessionStorage.setItem("switch:profile-banner", "hidden"); setHidden(true); }}>Not now</button>
        <Link href="/app/profile" className="btn btn-primary btn-sm">Set up profile</Link>
      </span>
    </div>
  );
}

/** Glossy 3D pop-out character inside the wallet avatar circle, waving "hi" above the rim. */
function Avatar3D({ hue }: { hue: number }) {
  const uid = useId().replace(/:/g, "");
  const c1 = `hsl(${hue} 84% 74%)`, c2 = `hsl(${(hue + 48) % 360} 74% 52%)`;
  return (
    <svg viewBox="0 0 100 100" className="me-svg" aria-hidden="true">
      <defs>
        <linearGradient id={`${uid}bg`} x1="0.15" y1="0.1" x2="0.85" y2="0.9">
          <stop offset="0" stopColor={c1} /><stop offset="1" stopColor={c2} />
        </linearGradient>
        <radialGradient id={`${uid}sk`} cx="0.36" cy="0.3" r="0.7">
          <stop offset="0" stopColor="#fff2e6" /><stop offset="0.55" stopColor="#ffd3b4" /><stop offset="1" stopColor="#d9936a" />
        </radialGradient>
        <radialGradient id={`${uid}ch`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#ff7b82" stopOpacity="0.55" /><stop offset="1" stopColor="#ff7b82" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${uid}hr`} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0" stopColor="#584c82" /><stop offset="0.55" stopColor="#2b2344" /><stop offset="1" stopColor="#161126" />
        </linearGradient>
        <linearGradient id={`${uid}hd`} x1="0.2" y1="0" x2="0.85" y2="1">
          <stop offset="0" stopColor="#9c90ff" /><stop offset="0.5" stopColor="#6a5ce0" /><stop offset="1" stopColor="#392e9e" />
        </linearGradient>
        {/* Bottom matches the circle perimeter so shoulders tuck in; top stays open for pop-out */}
        <clipPath id={`${uid}pop`}>
          <path d="M -22 -32 H 128 V 54 H 96 A 46 46 0 0 1 4 54 H -22 Z" />
        </clipPath>
      </defs>

      {/* Colored circle backing + inner rim */}
      <circle cx="50" cy="54" r="46" fill={`url(#${uid}bg)`} stroke="rgba(255,255,255,0.92)" strokeWidth="4" />
      <ellipse cx="50" cy="90" rx="28" ry="8" fill="rgba(20,16,52,0.22)" />

      {/* 3D character clipped cleanly to the lower circle */}
      <g clipPath={`url(#${uid}pop)`}>
        {/* Hoodie shoulders */}
        <path d="M 14 104 C 14 75 28 65 46 65 C 64 65 78 75 78 104 Z" fill={`url(#${uid}hd)`} />
        <path d="M 28 68 Q 46 77 64 68" fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth="2.4" strokeLinecap="round" />
        <rect x="40" y="56" width="12" height="14" rx="6" fill="#e5a782" />

        {/* Waving arm + 3D hand popping outside the top-right edge */}
        <g className="me-hand">
          <path d="M 67 74 C 76 62 82 50 86 38" fill="none" stroke={`url(#${uid}hd)`} strokeWidth="12" strokeLinecap="round" />
          <path d="M 80 39 C 80 28 96 27 96 38 C 96 47 89 51 84 49 Z" fill={`url(#${uid}sk)`} />
          <path d="M 81 33 C 77 25 82 22 85 30 M 85 30 C 84 21 90 20 90 29 M 90 31 C 92 22 97 24 94 33 M 78 39 C 73 35 76 31 81 35" fill="none" stroke="#ffd8bc" strokeWidth="3.8" strokeLinecap="round" />
          <path d="M 99 24 Q 103 28 101 34" fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="2" strokeLinecap="round" />
        </g>

        {/* Sculpted 3D head */}
        <g>
          <circle cx="23" cy="43" r="6.2" fill="#f3b692" />
          <circle cx="69" cy="43" r="6.2" fill="#efc0a0" />
          <ellipse cx="46" cy="41" rx="23.5" ry="25" fill={`url(#${uid}sk)`} />
          {/* 3D hair cap */}
          <path d="M 22 38 C 21 18 35 9 49 10 C 64 11 72 22 70 38 C 66 27 59 23 48 24 C 37 25 27 29 22 38 Z" fill={`url(#${uid}hr)`} />
          <path d="M 33 16 Q 46 12 58 17" fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth="2.5" strokeLinecap="round" />
          {/* Cheeks, glossy eyes, happy smile */}
          <circle cx="32" cy="46" r="5.5" fill={`url(#${uid}ch)`} />
          <circle cx="60" cy="46" r="5.5" fill={`url(#${uid}ch)`} />
          <ellipse cx="37.5" cy="40" rx="3" ry="3.8" fill="#1e192e" />
          <ellipse cx="54.5" cy="40" rx="3" ry="3.8" fill="#1e192e" />
          <circle cx="38.5" cy="38.6" r="1.15" fill="#fff" />
          <circle cx="55.5" cy="38.6" r="1.15" fill="#fff" />
          <path d="M 34 33.5 Q 37.5 31.5 41 33.5 M 51 33.5 Q 54.5 31.5 58 33.5" fill="none" stroke="#2d2346" strokeWidth="2.1" strokeLinecap="round" />
          <path d="M 39 48.5 Q 46 56 53 48.5 Z" fill="#8f3833" />
          <ellipse cx="46" cy="52.6" rx="3.4" ry="1.8" fill="#ff8d8d" />
          <ellipse cx="35" cy="27" rx="6" ry="2.6" fill="#fff" opacity="0.24" transform="rotate(-24 35 27)" />
        </g>
      </g>

      {/* Tiny floating "hi" speech badge popping out top-right */}
      <g className="me-hi">
        <rect x="68" y="-8" width="32" height="19" rx="9.5" fill="#ffffff" stroke="rgba(106,92,224,0.22)" strokeWidth="1.5" />
        <path d="M 74 10 L 70 15 L 79 11 Z" fill="#ffffff" />
        <text x="84" y="4.8" textAnchor="middle" fontSize="11.5" fontWeight="800" fill="#4b3fc0" fontFamily="system-ui, sans-serif" letterSpacing="-0.02em">hi</text>
      </g>
    </svg>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { address, me, radar } = useApp();
  const who = me ? `${me.name}@switch` : short(address);
  // The saved profile's name, from this browser's copy; the profile page and onboarding keep it in step with the database.
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    if (!address) return;
    const read = () => setName(cachedProfile(address)?.displayName ?? null);
    read();
    addEventListener(PROFILE_EVENT, read);
    return () => removeEventListener(PROFILE_EVENT, read);
  }, [address]);
  const avatar = initials(name ?? me?.label ?? "");
  const [railOpen, setRailOpen] = useState(false);
  const railRef = useRef<HTMLElement>(null);
  const risky = radar && [...radar.a, ...radar.b].some((s) => s.level === "alert");
  const here = [...NAV, { href: "/app/proof", label: "Proof", icon: "proof" }, { href: "/app/private", label: "Private cards", icon: "privatecard" }, { href: "/app/business", label: "Business", icon: "home" }, { href: "/app/fund", label: "Fund & Swap", icon: "switch" }, { href: "/app/profile", label: "Profile", icon: "user" }].find((n) => isOn(path, n.href));
  const hue = address ? (address.charCodeAt(1) * 7 + address.charCodeAt(5) * 13) % 360 : 250;

  useEffect(() => {
    setRailOpen(false);
  }, [path]);

  useEffect(() => {
    if (!railOpen) return;
    const onOutside = (e: PointerEvent) => {
      if (railRef.current && !railRef.current.contains(e.target as Node)) setRailOpen(false);
    };
    addEventListener("pointerdown", onOutside);
    return () => removeEventListener("pointerdown", onOutside);
  }, [railOpen]);

  return (
    <div className="shell">
      <Motion />
      <div className="route-bar" key={path} aria-hidden="true"><i /></div>
      <aside
        ref={railRef}
        className={`rail${railOpen ? " open" : ""}`}
        onPointerDown={(e) => {
          if (e.pointerType === "touch") setRailOpen(true);
        }}
      >
        <Link href="/" className="rail-brand" aria-label="SWITCH home">
          <span className="ri-ic"><span className="brand-mark" /></span>
          <span className="ri-txt"><span>SWITCH</span></span>
        </Link>
        <nav aria-label="Main">
          {NAV.slice(0, 4).map((n) => (
            <Link key={n.href} href={n.href} className="ri" aria-label={n.label} aria-current={isOn(path, n.href) ? "page" : undefined}>
              <span className="ri-ic"><Icon name={n.icon} /></span>
              <span className="ri-txt"><span>{n.label}</span></span>
            </Link>
          ))}
          <hr />
          {NAV.slice(4, 6).map((n) => (
            <Link key={n.href} href={n.href} className="ri" aria-label={n.label} aria-current={isOn(path, n.href) ? "page" : undefined}>
              <span className="ri-ic"><Icon name={n.icon} />{n.href === "/app/switch" && risky && <span className="alert-dot" />}</span>
              <span className="ri-txt"><span>{n.label}</span></span>
            </Link>
          ))}
          <Link href="/app/private" className="ri" aria-label="Private cards" aria-current={isOn(path, "/app/private") ? "page" : undefined}>
            <span className="ri-ic"><Icon name="privatecard" /></span>
            <span className="ri-txt"><span>Private cards</span></span>
          </Link>
          <hr />
          <Link href="/app/activity" className="ri" aria-label="Activity" aria-current={isOn(path, "/app/activity") ? "page" : undefined}>
            <span className="ri-ic"><Icon name="activity" /></span>
            <span className="ri-txt"><span>Activity</span></span>
          </Link>
          <Link href="/app/business" className="ri" aria-label="Business treasury" aria-current={isOn(path, "/app/business") ? "page" : undefined}>
            <span className="ri-ic"><Icon name="business" /></span>
            <span className="ri-txt"><span>Business</span></span>
          </Link>
          <Link href="/app/proof" className="ri" aria-label="Proof on Testnet" aria-current={isOn(path, "/app/proof") ? "page" : undefined}>
            <span className="ri-ic"><Icon name="proof" /></span>
            <span className="ri-txt"><span>Proof</span></span>
          </Link>
        </nav>
        <Link href="/app/profile" className="rail-me" title="Profile and settings" aria-label="Profile and settings" aria-current={isOn(path, "/app/profile") ? "page" : undefined}>
          <span className="ri-ic"><span className="me"><Avatar3D hue={hue} /></span></span>
          <span className="ri-txt"><span>{name ?? who}</span></span>
        </Link>
      </aside>
      <div className="main">
        <header className="top">
          <div className="crumb"><span>SWITCH</span><i>/</i><b>{here?.label ?? "Overview"}</b></div>
          <div className="row">
            <span className="net"><i />Stellar Testnet</span>
            <Link href="/app/profile" className="addr" title={address}><span className="dot ok" />{who}</Link>
            <ThemeToggle />
            <Link href="/app/profile" className="top-me" aria-label="Profile and settings" title="Profile and settings" aria-current={isOn(path, "/app/profile") ? "page" : undefined}>{avatar === "?" ? <Icon name="user" /> : avatar}</Link>
            <Link href="/login?choose=1" onClick={clearSession} className="btn btn-ghost btn-sm">Log out</Link>
          </div>
        </header>
        <div className="content page" key={path}><XlmBanner /><UsdcBanner />{address && <ProfileBanner hasProfile={name !== null} />}{children}</div>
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
