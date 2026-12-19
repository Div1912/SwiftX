"use client";
// Shared state for every /app screen: wallet, both pool positions with risk, balances, PoolGuard radar, sponsor info.
// Plain React context + useState. No state library.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import deploy from "../../cli/testnet.json";
import { getPosition, type Position } from "../../../sdk/positions";
import { readRisk, tokenBalance, type Risk } from "../../../sdk/credit";
import { assess, scanPool, type PoolScan, type Signal } from "../../../sdk/guard";
import { currentAddress } from "./wallet";
import { nameOf, type Named } from "../../../sdk/names";

export const POOL_A = deploy.pools.A;
export const POOL_B = deploy.pools.B;
export const XLM = deploy.assets.XLM;
export const USDC = deploy.assets.USDC;
export const POOLS = [{ id: POOL_A, label: "Pool A" }, { id: POOL_B, label: "Pool B" }] as const;
export const poolLabel = (id: string) => (id === POOL_A ? "Pool A" : id === POOL_B ? "Pool B" : `${id.slice(0, 5)}…${id.slice(-4)}`);
export const tokenName = (id: string) => Object.entries(deploy.assets).find(([, v]) => v === id)?.[0] ?? `${id.slice(0, 5)}…${id.slice(-4)}`;

export type Snap = { a: Position; b: Position };
export interface Sponsor { available: boolean; sponsor?: string; maxFeeStroops?: string }
export interface Balances { xlm: bigint; usdc: bigint }
interface Ctx {
  address: string;
  me: Named | null; // this wallet's universal ID
  snap: Snap | null;
  risk: { a: Risk | null; b: Risk | null };
  balances: Balances | null;
  loadErr: string | null;
  load: () => Promise<Snap | null>;
  radar: { a: Signal[]; b: Signal[]; at: number } | null;
  sponsor: Sponsor | null;
}
const C = createContext<Ctx | null>(null);
export const useApp = () => {
  const v = useContext(C);
  if (!v) throw new Error("useApp outside AppProvider");
  return v;
};

export function AppProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [address, setAddress] = useState<string | null>(null);
  const [me, setMe] = useState<Named | null>(null);
  const [snap, setSnap] = useState<Snap | null>(null);
  const [risk, setRisk] = useState<Ctx["risk"]>({ a: null, b: null });
  const [balances, setBalances] = useState<Balances | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [radar, setRadar] = useState<Ctx["radar"]>(null);
  const [sponsor, setSponsor] = useState<Sponsor | null>(null);

  // Auth guard: the app needs a connected Varial (formerly Freighter) wallet on Testnet.
  useEffect(() => {
    currentAddress().then((a) => (a ? setAddress(a) : router.replace("/login?choose=1"))).catch(() => router.replace("/login?choose=1"));
  }, [router]);

  // Onboarding is not done until the wallet has a universal ID. A failed read never locks anyone out.
  useEffect(() => {
    if (address) nameOf(deploy.names.contract, address).then((rec) => (rec ? setMe(rec) : router.replace("/login"))).catch(() => {});
  }, [address, router]);

  const load = useCallback(async (): Promise<Snap | null> => {
    if (!address) return null;
    setLoadErr(null);
    try {
      const [a, b] = await Promise.all([getPosition(POOL_A, address), getPosition(POOL_B, address)]);
      setSnap({ a, b });
      // Balances and prices are best effort: a failed read leaves the previous value rather than a wrong one.
      Promise.all([readRisk(POOL_A, address, a), readRisk(POOL_B, address, b)]).then(([ra, rb]) => setRisk({ a: ra, b: rb })).catch(() => {});
      Promise.all([tokenBalance(XLM, address), tokenBalance(USDC, address)]).then(([xlm, usdc]) => setBalances({ xlm, usdc })).catch(() => {});
      return { a, b };
    } catch (e) {
      setLoadErr((e as Error).message);
      return null;
    }
  }, [address]);
  useEffect(() => { load(); }, [load]);

  // PoolGuard: scan both pools every 30s while the app is open (no background service).
  useEffect(() => {
    if (!address) return;
    const hist: Record<string, PoolScan[]> = {};
    let stop = false;
    const tick = async () => {
      try {
        const assets = Object.values(deploy.assets);
        const [sa, sb] = await Promise.all([POOL_A, POOL_B].map((p) => scanPool(p, address, deploy.oracle.adapter, assets)));
        const sig = (s: PoolScan) => { const h = (hist[s.pool] ??= []); const out = assess(s, h.slice(-30), tokenName); h.push(s); return out; };
        if (!stop) setRadar({ a: sig(sa), b: sig(sb), at: sa.at });
      } catch { /* keep the last radar on RPC errors */ }
    };
    tick();
    const id = setInterval(tick, 30_000);
    return () => { stop = true; clearInterval(id); };
  }, [address]);

  useEffect(() => {
    fetch("/api/sponsor").then((r) => r.json()).then(setSponsor).catch(() => setSponsor({ available: false }));
  }, []);

  if (!address) return <main className="splash"><span className="brand-mark pulse" /><div className="splash-bar"><i /></div><p>Connecting to your wallet…</p></main>;
  return <C.Provider value={{ address, me, snap, risk, balances, loadErr, load, radar, sponsor }}>{children}</C.Provider>;
}

// Confirmed actions sent from this browser (open / repay / switch), shown on the Activity screen.
export interface ActivityItem { hash: string; kind: "open" | "repay" | "switch" | "pay"; at: number; note: string }
const actKey = (a: string) => `switch:activity:${a}`;
export const loadActivity = (a: string): ActivityItem[] => {
  try { const v = JSON.parse(localStorage.getItem(actKey(a)) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
};
export const addActivity = (a: string, item: ActivityItem) => {
  localStorage.setItem(actKey(a), JSON.stringify([item, ...loadActivity(a).filter((x) => x.hash !== item.hash)].slice(0, 50)));
  // Also save it in the database (best effort: the app works the same if the database is off or unreachable).
  fetch("/api/activity", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hash: item.hash, kind: item.kind, note: item.note }) }).catch(() => {});
};
/** History saved in the database for this wallet, so it follows the user across browsers and devices. Empty if the database is off. */
export const loadRemoteActivity = async (a: string): Promise<ActivityItem[]> => {
  try {
    const r = await fetch(`/api/activity?wallet=${a}`, { cache: "no-store" });
    const j = (await r.json()) as { items?: ActivityItem[] };
    return r.ok && Array.isArray(j.items) ? j.items : [];
  } catch { return []; }
};
