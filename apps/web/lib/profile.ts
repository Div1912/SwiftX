"use client";
// The user's profile, kept in the database (/api/profile). Reading or saving it needs one sign-in per 30 days: a Varial
// wallet signs a message, a passkey wallet confirms with its passkey. A copy stays in this browser so the app can show
// the name at once; the database is the record.
import { loadSession, provePasskey } from "./passkey";
import { signIn as signInVarial } from "./saved";
import { signInMessage } from "./saved-message";
import { type Profile } from "./profile-shape";

const local = (wallet: string) => `switch:profile:${wallet}`;
export const PROFILE_EVENT = "switch:profile";

export function cachedProfile(wallet: string): Profile | null {
  try { const v = JSON.parse(localStorage.getItem(local(wallet)) ?? "null"); return v && typeof v.displayName === "string" ? v : null; } catch { return null; }
}
function cache(wallet: string, p: Profile | null) {
  if (p) localStorage.setItem(local(wallet), JSON.stringify(p)); else localStorage.removeItem(local(wallet));
  window.dispatchEvent(new CustomEvent(PROFILE_EVENT, { detail: { wallet } }));
}

/** One proof of the wallet for every /api route (an HttpOnly cookie, 30 days). Asks the wallet or the passkey once. */
export async function signInToApi(wallet: string): Promise<void> {
  if (wallet.startsWith("G")) return signInVarial(wallet);
  const session = loadSession();
  if (!session || session.contractId !== wallet) throw new Error("Sign in with this passkey wallet again first.");
  const until = Math.floor(Date.now() / 1000) + 30 * 86400;
  const passkey = await provePasskey(session, new TextEncoder().encode(signInMessage(wallet, until)));
  const r = await fetch("/api/data", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ wallet, until, passkey }) });
  if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "The server did not accept the passkey.");
}

async function api(wallet: string, init: RequestInit & { query?: boolean }, prompt: boolean): Promise<Response> {
  const url = init.query ? `/api/profile?wallet=${wallet}` : "/api/profile";
  let r = await fetch(url, { cache: "no-store", ...init });
  if (r.status === 401 && prompt) { await signInToApi(wallet); r = await fetch(url, { cache: "no-store", ...init }); }
  return r;
}
async function errorOf(r: Response) { return ((await r.json().catch(() => ({}))) as { error?: string }).error ?? "The server could not do that."; }

export type Loaded = { state: "ok"; enabled: boolean; profile: Profile | null } | { state: "signin" };

/** Reads the profile. With `prompt: false` it never asks the wallet, and says "signin" when that is needed. */
export async function loadProfile(wallet: string, prompt = false): Promise<Loaded> {
  const r = await api(wallet, { query: true }, prompt);
  if (r.status === 401) return { state: "signin" };
  if (!r.ok) throw new Error(await errorOf(r));
  const j = (await r.json()) as { enabled: boolean; profile: Profile | null };
  if (!j.enabled) return { state: "ok", enabled: false, profile: cachedProfile(wallet) };
  cache(wallet, j.profile);
  return { state: "ok", enabled: true, profile: j.profile };
}

export type Saved = { where: "database" | "device"; profile: Profile; existed: boolean };

/**
 * Saves the profile. `keepExisting` is for onboarding on a new device: when the database already holds a profile for
 * this wallet, that one is kept and returned instead of being overwritten.
 */
export async function saveProfile(wallet: string, p: Profile, keepExisting = false): Promise<Saved> {
  if (keepExisting) {
    const now = await loadProfile(wallet, true);
    if (now.state === "ok" && now.enabled && now.profile) return { where: "database", profile: now.profile, existed: true };
  }
  const r = await api(wallet, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ wallet, profile: p }) }, true);
  if (!r.ok) throw new Error(await errorOf(r));
  const j = (await r.json()) as { enabled: boolean; profile?: Profile };
  const saved = j.enabled && j.profile ? j.profile : { ...p, updatedAt: new Date().toISOString() };
  cache(wallet, saved);
  return { where: j.enabled ? "database" : "device", profile: saved, existed: false };
}

/** Deletes the saved profile from the database and this browser. */
export async function deleteProfile(wallet: string): Promise<void> {
  const r = await api(wallet, { method: "DELETE", query: true }, true);
  if (!r.ok) throw new Error(await errorOf(r));
  cache(wallet, null);
}
