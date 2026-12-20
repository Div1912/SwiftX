"use client";
// The business behind this wallet: which vaults it owns (or the read-only demo), signed calls to the business API,
// and the view key that opens its vendor and invoice records.
import { useCallback, useEffect, useState } from "react";
import { signMessage } from "@stellar/varial-sdk";
import deploy from "../../../../cli/testnet.json";
import { vaultAddressFor, vaultExists } from "../../../../../sdk/delegate";
import { streamVaultAddress } from "../../../../../sdk/streaming";
import { viewKeyFromSignature, viewKeyMessage, fromB64, type ViewKey } from "../../../../../sdk/memo";
import { NET } from "../../../../../sdk/positions";
import { signIn } from "../../../lib/saved";

export const LEDGERS_PER_DAY = 17_280;
export interface BizVault { kind: "V5 salary" | "V3 cards" | "V4 private"; vault: string; sponsor: string }
export interface Business {
  owner: boolean; vaults: BizVault[]; salaryVault: string | null; recordsVault: string | null; loading: boolean; reload: () => void;
}
const DEMO: BizVault[] = [
  { kind: "V5 salary", vault: deploy.streaming.vault, sponsor: deploy.streaming.sponsor },
  { kind: "V3 cards", vault: deploy.delegate.vaults.B.vault, sponsor: deploy.delegate.vaults.B.sponsor },
  { kind: "V4 private", vault: deploy.private.vault, sponsor: deploy.private.sponsor },
];

export function useBusiness(address: string): Business {
  const [mine, setMine] = useState<BizVault[] | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!address) return;
    let live = true;
    (async () => {
      const own: BizVault[] = DEMO.filter((v) => v.sponsor === address);
      if (address.startsWith("G")) {
        const salary = streamVaultAddress(address), cards = vaultAddressFor(address);
        const [s, c] = await Promise.all([vaultExists(salary), vaultExists(cards)]);
        if (s && !own.some((v) => v.vault === salary)) own.push({ kind: "V5 salary", vault: salary, sponsor: address });
        if (c && !own.some((v) => v.vault === cards)) own.push({ kind: "V3 cards", vault: cards, sponsor: address });
      }
      if (live) setMine(own);
    })().catch(() => live && setMine([]));
    return () => { live = false; };
  }, [address, tick]);
  const owner = !!mine?.length, vaults = owner ? mine! : DEMO;
  const salaryVault = vaults.find((v) => v.kind === "V5 salary")?.vault ?? null;
  return {
    owner, vaults, salaryVault, loading: mine === null, reload: useCallback(() => setTick((t) => t + 1), []),
    recordsVault: owner ? salaryVault ?? vaults.find((v) => v.kind === "V3 cards")?.vault ?? null : null,
  };
}

/** Calls the business API, asking for one wallet signature when the server does not know this wallet yet. */
export async function bizApi<T>(wallet: string, path: string, method = "GET", body?: object): Promise<T> {
  const call = () => fetch(path, { method, cache: "no-store", ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  let r = await call();
  if (r.status === 401) { await signIn(wallet); r = await call(); }
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? "The server refused the request.");
  return j;
}

/** The sponsor's view key, derived from a wallet signature. It stays in this tab. */
export async function unlockView(wallet: string, vault: string): Promise<ViewKey> {
  const r = await signMessage(viewKeyMessage(vault), { networkPassphrase: NET.passphrase, address: wallet });
  if (r.error || !r.signedMessage) throw new Error("The wallet did not sign the message.");
  return viewKeyFromSignature(typeof r.signedMessage === "string" ? fromB64(r.signedMessage) : new Uint8Array(r.signedMessage));
}
export const why = (e: unknown) => (e as Error).message.split("\n")[0];
