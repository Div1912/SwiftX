"use client";
// Testnet Experimental (Unaudited Passkey Kit). Drives the passkey smart wallet from the app: the bundle in
// /passkey/kit.js asks the device to sign, /api/passkey pays the fee. Nothing secret is stored in the browser.
import { Address, Networks, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import type { ContractWallet } from "../../../sdk/tx";

export interface PasskeySession { contractId: string; keyId: string }
const KEY = "switch:passkey-session";
export const loadSession = (): PasskeySession | null => {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? "null"); return v?.contractId && v?.keyId ? v : null; } catch { return null; }
};
const saveSession = (s: PasskeySession) => localStorage.setItem(KEY, JSON.stringify(s));
export const clearSession = () => localStorage.removeItem(KEY);

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a static bundle built from apps/web/passkey, not a module of this app
const kit = (): Promise<any> => { const url = "/passkey/kit.js"; return import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url); };

async function call(path: string, init?: RequestInit) {
  const r = await fetch(path, { cache: "no-store", ...init });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? "The server could not do that.");
  return j;
}
const submit = (func: xdr.HostFunction, auth: (xdr.SorobanAuthorizationEntry | string)[]): Promise<{ hash: string }> =>
  call("/api/passkey", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ func: func.toXDR("base64"), auth: auth.map((a) => (typeof a === "string" ? a : a.toXDR("base64"))) }) });

export async function relayer(): Promise<string> {
  const j = await call("/api/passkey");
  if (!j.available) throw new Error("Passkey wallets are not set up on this server yet.");
  return j.relayer;
}

/** Create a passkey and deploy the smart wallet it controls. `where` picks this device or a phone. */
export async function createPasskeyWallet(userName: string, where: "device" | "phone", step: (s: string) => void): Promise<PasskeySession> {
  await relayer(); // fail before asking for a passkey if the server cannot deploy the wallet
  const k = await kit();
  // The wallet contract needs two passkey ceremonies here: one creates the passkey, the second signs a proof that binds
  // it to this wallet's address (which is only known once the passkey exists). Say so, so the second prompt is expected.
  step("Your device asks twice: first to create the passkey, then to link it to your new wallet…");
  const made = await k.create(userName, where);
  const op = TransactionBuilder.fromXDR(made.tx, Networks.TESTNET).operations[0] as unknown as { func: xdr.HostFunction; auth: xdr.SorobanAuthorizationEntry[] };
  step("Creating your wallet on Testnet…");
  const { hash } = await submit(op.func, op.auth);
  step("Checking the new wallet…");
  const s: PasskeySession = await k.confirm(hash);
  saveSession(s);
  return s;
}

export async function signInPasskey(): Promise<PasskeySession> {
  const k = await kit();
  const s: PasskeySession = await k.signIn((keyId: string) => call(`/api/passkey?keyId=${encodeURIComponent(keyId)}`));
  saveSession(s);
  return s;
}

const b64url = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

/** Signs `challenge` with this wallet's passkey (a plain WebAuthn assertion, no transaction) to prove it to the app's API. */
export async function provePasskey(session: PasskeySession, challenge: Uint8Array) {
  const cred = (await navigator.credentials.get({
    publicKey: { challenge: challenge as BufferSource, allowCredentials: [{ type: "public-key", id: fromB64url(session.keyId) as BufferSource }], userVerification: "preferred", timeout: 60_000 },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error("The passkey request was cancelled or timed out. Nothing changed.");
  const r = cred.response as AuthenticatorAssertionResponse;
  return { keyId: b64url(cred.rawId), authenticatorData: b64url(r.authenticatorData), clientDataJSON: b64url(r.clientDataJSON), signature: b64url(r.signature) };
}

/** Who creates this wallet's credit vault: the server for a passkey wallet, otherwise the wallet itself. */
export const vaultDeployer = async (address: string) => (address.startsWith("C") ? relayer() : undefined);

/** The signed-in passkey as the app's wallet: it signs the one authorization a call needs, the server pays the fee. */
export const passkeyWallet = (session: PasskeySession): ContractWallet => ({
  source: relayer,
  submit: async (func, auth, ledger) => {
    const [entry, ...rest] = auth;
    type Cred = { address: Parameters<typeof Address.fromScAddress>[0] };
    const c = entry?.credentials as unknown as { address?: Cred; addressV2?: Cred } | undefined;
    const cred = c?.address ?? c?.addressV2; // newer networks ask for the address-bound V2 form
    if (!cred && func.type === "hostFunctionTypeCreateContractV2") return submit(func, []); // a credit vault: the server creates it
    if (!entry || rest.length || !cred || Address.fromScAddress(cred.address).toString() !== session.contractId) throw new Error("This action needs a signature this wallet cannot give.");
    const k = await kit();
    const signed: string = await k.signEntry(session, entry.toXDR("base64"), ledger + 60);
    return submit(func, [signed]);
  },
});

/** The passkey signs one authorization, such as an offer on SeatSwap, valid until that ledger. It sends nothing. */
export async function signAuthWithPasskey(session: PasskeySession, entry: xdr.SorobanAuthorizationEntry, until: number): Promise<xdr.SorobanAuthorizationEntry> {
  const signed: string = await (await kit()).signEntry(session, entry.toXDR("base64"), until);
  return xdr.SorobanAuthorizationEntry.fromXDR(signed, "base64");
}

/** A short message for a passkey or network failure. */
export function friendly(e: unknown, table?: Record<number, string>): string {
  const m = (e as Error)?.message ?? String(e);
  const code = /Error\(Contract, #(\d+)\)/.exec(m)?.[1];
  if (code && table?.[Number(code)]) return table[Number(code)];
  if ((e as Error)?.name === "NotAllowedError" || /NotAllowedError|timed out or was not allowed/i.test(m)) return "The passkey request was cancelled or timed out. Nothing changed.";
  if (/resulting balance is not within|Error\(Contract, #10\)/i.test(m)) return "Not enough balance for this.";
  return m.split("\n")[0].slice(0, 200);
}
