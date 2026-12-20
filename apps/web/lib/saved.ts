"use client";
// Private settings live in the database. The browser only keeps a value while the database could not take it, and drops
// it as soon as it can. Values an older version saved in the browser are moved across the first time they are read.
import { signMessage } from "@stellar/varial-sdk";
import { NET } from "../../../sdk/positions";
import { cardKeyMessage, signInMessage } from "./saved-message";

const unsent = (wallet: string, key: string) => `switch:unsent:${wallet}:${key}`;

async function sign(wallet: string, message: string): Promise<Uint8Array> {
  const r = await signMessage(message, { networkPassphrase: NET.passphrase, address: wallet });
  if (r.error || !r.signedMessage) throw new Error("The wallet did not sign the message.");
  return typeof r.signedMessage === "string" ? Uint8Array.from(atob(r.signedMessage), (c) => c.charCodeAt(0)) : new Uint8Array(r.signedMessage);
}
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));

/** One wallet signature that proves ownership to the app's own API (kept 30 days in an HttpOnly cookie). */
export async function signIn(wallet: string): Promise<void> {
  const until = Math.floor(Date.now() / 1000) + 30 * 86400;
  const signature = b64(await sign(wallet, signInMessage(wallet, until)));
  const r = await fetch("/api/data", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ wallet, until, signature }) });
  if (!r.ok) throw new Error("The server did not accept the wallet signature.");
}

async function read(wallet: string): Promise<Record<string, string> | null> {
  if (wallet.startsWith("C")) return null; // a passkey wallet cannot sign a message: its settings stay in this browser
  const get = () => fetch(`/api/data?wallet=${wallet}`, { cache: "no-store" });
  let r = await get();
  if (r.status === 401) { await signIn(wallet); r = await get(); }
  const j = (await r.json()) as { enabled?: boolean; items?: Record<string, string> };
  return r.ok && j.enabled ? j.items ?? {} : null;
}

// One load (and at most one wallet prompt) per page visit. A refused prompt is not asked again until reload.
const loads = new Map<string, Promise<Record<string, string> | null>>();
const load = (wallet: string) => {
  let p = loads.get(wallet);
  if (!p) loads.set(wallet, (p = read(wallet).catch(() => null)));
  return p;
};

/** Returns true when the database has it; otherwise it stays in this browser until the next try. */
export async function putSaved(wallet: string, key: string, value: string): Promise<boolean> {
  const items = await load(wallet);
  if (items) {
    items[key] = value;
    const ok = await fetch("/api/data", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ wallet, key, value }) })
      .then(async (r) => r.ok && ((await r.json()) as { ok?: boolean }).ok === true).catch(() => false);
    if (ok) { localStorage.removeItem(unsent(wallet, key)); return true; }
  }
  localStorage.setItem(unsent(wallet, key), value);
  return false;
}

/** `oldKey` is where an earlier version kept this value in the browser. */
export async function getSaved(wallet: string, key: string, oldKey: string): Promise<string | null> {
  const items = await load(wallet);
  const waiting = localStorage.getItem(unsent(wallet, key)), old = localStorage.getItem(oldKey);
  if (!items) return waiting ?? old;
  const move = waiting ?? (items[key] === undefined ? old : null);
  if (move !== null) { if (await putSaved(wallet, key, move)) localStorage.removeItem(oldKey); return move; }
  localStorage.removeItem(oldKey);
  return items[key] ?? null;
}

export const getList = async (wallet: string, key: string, oldKey: string): Promise<string[]> => {
  try { const v = JSON.parse((await getSaved(wallet, key, oldKey)) ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; }
};

// The card file holds a spending secret, so only an encrypted copy leaves the browser.
const cardKeys = new Map<string, Promise<CryptoKey>>();
const cardKey = (wallet: string) => {
  let p = cardKeys.get(wallet);
  if (!p) {
    p = sign(wallet, cardKeyMessage(wallet)).then(async (s) => crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", s as BufferSource), "AES-GCM", false, ["encrypt", "decrypt"]));
    cardKeys.set(wallet, p);
    p.catch(() => cardKeys.delete(wallet)); // a refused prompt can be tried again with another click
  }
  return p;
};
export async function sealCard(wallet: string, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await cardKey(wallet), new TextEncoder().encode(text)));
  return `${b64(iv)}.${b64(ct)}`;
}
export async function openCard(wallet: string, sealed: string): Promise<string> {
  const [iv, ct] = sealed.split(".").map((p) => Uint8Array.from(atob(p), (c) => c.charCodeAt(0)));
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, await cardKey(wallet), ct));
}
