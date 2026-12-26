"use client";
import { useEffect, useState } from "react";

// One line of live Blend V2 status on Stellar Mainnet from /api/mainnet. Until it loads, or if Mainnet cannot be read,
// it shows `fallback`, which must be a dated figure from a past scan.
type Snap = { ledger: number; at: string; lending: number; pools: unknown[]; stuckUsd: string };
const dollars = (v: string) => `$${Math.round(Number(BigInt(v)) / 1e7).toLocaleString("en-US")}`;

export function LiveMainnet({ fallback, className, style }: { fallback: string; className?: string; style?: React.CSSProperties }) {
  const [s, setS] = useState<Snap | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/mainnet").then((r) => (r.ok ? r.json() : null)).then((j) => { if (live && j && typeof j.lending === "number") setS(j); }).catch(() => {});
    return () => { live = false; };
  }, []);
  if (!s) return <span className={className} style={style}>{fallback}</span>;
  return (
    <span className={className} style={style}>
      Live from Stellar Mainnet (ledger {s.ledger.toLocaleString("en-US")}): {s.lending} of {s.pools.length} Blend V2 pools take new loans, and {dollars(s.stuckUsd)} of debt sits in the ones that don&apos;t.
    </span>
  );
}
