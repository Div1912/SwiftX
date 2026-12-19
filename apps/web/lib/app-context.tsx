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
import { loadSession, passkeyWallet } from "./passkey";
import { setContractWallet } from "../../../sdk/tx";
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

  // Auth guard: a passkey wallet that signed in on this device, or a connected Varial (formerly Freighter) wallet.
  useEffect(() => {
    const passkey = loadSession();
    if (passkey) { setContractWallet(passkeyWallet(passkey)); setAddress(passkey.contractId); return; }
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
    if (!address) return;
    if (address.startsWith("C")) { setSponsor({ available: false }); return; } // a passkey wallet's fees are already paid
    fetch("/api/sponsor").then((r) => r.json()).then(setSponsor).catch(() => setSponsor({ available: false }));
  }, [address]);

  if (!address) return <main className="splash"><span className="brand-mark pulse" /><div className="splash-bar"><i /></div><p>Connecting to your wallet…</p></main>;
  return <C.Provider value={{ address, me, snap, risk, balances, loadErr, load, radar, sponsor }}>{children}</C.Provider>;
}

// Confirmed actions (open / repay / switch / pay) are saved in the database. Until the database has one, it waits in the
// browser's outbox and is sent again; after that the browser keeps nothing.
export interface ActivityItem { hash: string; kind: "open" | "repay" | "switch" | "pay"; at: number; note: string; counterparty?: string }
const outKey = (a: string) => `switch:outbox:${a}`;
const stored = (key: string): unknown[] => { try { const v = JSON.parse(localStorage.getItem(key) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
const waiting = (a: string) => stored(outKey(a)) as ActivityItem[];
const keep = (a: string, list: ActivityItem[]) => (list.length ? localStorage.setItem(outKey(a), JSON.stringify(list.slice(0, 80))) : localStorage.removeItem(outKey(a)));
const queue = (a: string, items: ActivityItem[]) => keep(a, [...new Map([...waiting(a), ...items].map((x) => [x.hash, x])).values()]);

/** History an earlier version kept in the browser goes into the outbox, and the old keys are removed. */
function moveOld(a: string) {
  const old: ActivityItem[] = [
    ...(stored(`switch:activity:${a}`) as ActivityItem[]),
    ...(stored(`switch:wallet-sent:${a}`) as ActivityItem[]).map((x) => ({ ...x, kind: "pay" as const, at: Date.now() })),
    ...(stored(`switch:history:${a}`) as string[]).map((hash) => ({ hash, kind: "switch" as const, at: Date.now(), note: "Moved loan Pool A → destination" })),
  ];
  if (old.length) queue(a, old);
  for (const k of ["activity", "wallet-sent", "history", "payees"]) localStorage.removeItem(`switch:${k}:${a}`);
}

const send = async (a: string, item: ActivityItem) => {
  const r = await fetch("/api/activity", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hash: item.hash, kind: item.kind, note: item.note }) }).catch(() => null);
  const j = r?.ok ? ((await r.json()) as { ok?: boolean }) : null;
  // Saved, or refused for good (not a successful transaction of this network): either way it leaves the outbox.
  // A fresh transaction may not be indexed yet, so "not found" is retried for ten minutes.
  if (j?.ok || r?.status === 400 || r?.status === 422 || (r?.status === 404 && Date.now() - item.at > 600_000)) keep(a, waiting(a).filter((x) => x.hash !== item.hash));
};
const flushing = new Map<string, Promise<void>>();
const flush = (a: string) => {
  const run = (flushing.get(a) ?? Promise.resolve()).then(async () => { for (const x of waiting(a)) await send(a, x); }).catch(() => {});
  flushing.set(a, run);
  return run;
};

export const addActivity = (a: string, item: ActivityItem) => {
  queue(a, [item]);
  void flush(a).then(() => setTimeout(() => void flush(a), 5000));
};
/** This wallet's history: the database, plus anything it has not taken yet. Newest first. */
export const loadActivity = async (a: string): Promise<ActivityItem[]> => {
  moveOld(a);
  const unsent = waiting(a);
  await flush(a);
  let saved: ActivityItem[] = [];
  try {
    const r = await fetch(`/api/activity?wallet=${a}`, { cache: "no-store" });
    const j = (await r.json()) as { items?: ActivityItem[] };
    if (r.ok && Array.isArray(j.items)) saved = j.items;
  } catch { /* the outbox still shows */ }
  return [...new Map([...unsent, ...waiting(a), ...saved].map((x) => [x.hash, x])).values()].sort((x, y) => y.at - x.at);
};
