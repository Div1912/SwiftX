"use client";
// Testnet Experimental (Unaudited Passkey Kit). Drives the passkey smart wallet from the app: the bundle in
// /passkey/kit.js asks the device to sign, /api/passkey pays the fee. Nothing secret is stored in the browser.
import { Account, Address, BASE_FEE, Networks, Operation, TransactionBuilder, rpc, type xdr } from "@stellar/stellar-sdk";
import { server } from "../../../sdk/positions";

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

async function relayer(): Promise<string> {
  const j = await call("/api/passkey");
  if (!j.available) throw new Error("Passkey wallets are not set up on this server yet.");
  return j.relayer;
}

/** Create a passkey and deploy the smart wallet it controls. `where` picks this device or a phone. */
export async function createPasskeyWallet(userName: string, where: "device" | "phone", step: (s: string) => void): Promise<PasskeySession> {
  await relayer(); // fail before asking for a passkey if the server cannot deploy the wallet
  const k = await kit();
  step("Waiting for your passkey…");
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

/** One contract call made by the passkey wallet: simulate, sign its authorization with the passkey, submit. */
export async function invokeAsPasskey(session: PasskeySession, contract: string, fn: string, args: xdr.ScVal[]): Promise<string> {
  const source = await relayer();
  const s = server();
  const probe = new TransactionBuilder(new Account(source, "0"), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.invokeContractFunction({ contract, function: fn, args })).setTimeout(60).build();
  const sim = await s.simulateTransaction(probe);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  const [entry, ...rest] = sim.result?.auth ?? [];
  type Cred = { address: Parameters<typeof Address.fromScAddress>[0] };
  const c = entry?.credentials as unknown as { address?: Cred; addressV2?: Cred } | undefined;
  const cred = c?.address ?? c?.addressV2; // newer networks ask for the address-bound V2 form
  if (!entry || rest.length || !cred || Address.fromScAddress(cred.address).toString() !== session.contractId) throw new Error("This action needs a signature this wallet cannot give.");
  const k = await kit();
  const signed: string = await k.signEntry(session, entry.toXDR("base64"), sim.latestLedger + 60);
  const func = (probe.operations[0] as unknown as { func: xdr.HostFunction }).func;
  return (await submit(func, [signed])).hash;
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
