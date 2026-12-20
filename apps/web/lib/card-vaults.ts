"use client";
// Which card vault is on screen: the wallet's own (found by its fixed address), the shared demo vault, or the vault of
// a card somebody gave this wallet. Also the key that reads a vault's encrypted memos.
import { useCallback, useEffect, useState } from "react";
import { signMessage } from "@stellar/varial-sdk";
import deploy from "../../cli/testnet.json";
import { vaultExists } from "../../../sdk/delegate";
import { fromB64, viewKeyFromSecret, viewKeyFromSignature, viewKeyMessage } from "../../../sdk/memo";
import { NET } from "../../../sdk/positions";
import { privateVaultAddress, readPrivateConfig } from "../../../sdk/private-vault";
import { vaultDeployer } from "./passkey";

const v4 = deploy.private;
const chosenKey = (a: string) => `switch:v4:vault:${a}`;

export interface VaultOption { id: string; label: string }

export function useCardVaults(address: string) {
  const [own, setOwn] = useState<{ wallet: string; vault: string; exists: boolean } | null>(null);
  const [chosen, setChosen] = useState("");
  const [fromCards, setFromCards] = useState<string[]>([]);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!address) return;
    let live = true;
    setChosen(localStorage.getItem(chosenKey(address)) ?? "");
    (async () => {
      const vault = privateVaultAddress(address, await vaultDeployer(address));
      const exists = await vaultExists(vault);
      if (live) setOwn({ wallet: address, vault, exists });
    })().catch(() => live && setOwn({ wallet: address, vault: "", exists: false }));
    return () => { live = false; };
  }, [address, tick]);

  const mine = own?.wallet === address ? own : null;
  const choose = useCallback((vault: string) => { setChosen(vault); if (address) localStorage.setItem(chosenKey(address), vault); }, [address]);
  const remember = useCallback((vaults: string[]) => setFromCards((old) => (vaults.every((v) => old.includes(v)) ? old : [...new Set([...old, ...vaults])])), []);
  const vault = chosen || (mine ? (mine.exists ? mine.vault : v4.vault) : "");
  const label = (id: string) => (mine?.exists && id === mine.vault ? "My vault" : id === v4.vault ? "Shared demo vault" : "Vault from a card");
  const options: VaultOption[] = [...new Set([...(mine?.exists ? [mine.vault] : []), v4.vault, ...fromCards, ...(vault ? [vault] : [])])].map((id) => ({ id, label: label(id) }));

  return { vault, options, choose, remember, own: mine?.vault ?? "", hasOwn: !!mine?.exists, ready: !!mine, reload: () => setTick((t) => t + 1) };
}
export type CardVaults = ReturnType<typeof useCardVaults>;

/** The vault's sponsor: the only wallet that can fund it and issue or revoke its cards. */
export function useSponsor(vault: string) {
  const [s, setS] = useState<{ vault: string; sponsor: string } | null>(null);
  useEffect(() => {
    if (!vault) return;
    let live = true;
    if (vault === v4.vault) setS({ vault, sponsor: v4.sponsor });
    else readPrivateConfig(vault).then((c) => live && setS({ vault, sponsor: c.sponsor }), () => {});
    return () => { live = false; };
  }, [vault]);
  return s?.vault === vault ? s.sponsor : null;
}

/** Passkey wallets cannot sign messages, so their vault's view key is made here and kept in this browser. */
export const storedViewSecret = (vault: string) => localStorage.getItem(`switch:v4:viewsecret:${vault}`);
export const knownViewPublicKey = (vault: string) => (vault === v4.vault ? v4.viewPublicKey : localStorage.getItem(`switch:v4:view:${vault}`));

/** The public key new cards of this vault encrypt their memos to. */
export async function vaultViewPublicKey(vault: string, address: string): Promise<string> {
  const known = knownViewPublicKey(vault);
  if (known) return known;
  let key;
  if (address.startsWith("G")) {
    const r = await signMessage(viewKeyMessage(vault), { networkPassphrase: NET.passphrase, address });
    if (r.error || !r.signedMessage) throw new Error("The wallet did not sign the message.");
    key = await viewKeyFromSignature(typeof r.signedMessage === "string" ? fromB64(r.signedMessage) : new Uint8Array(r.signedMessage));
  } else {
    const secret = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(`switch:v4:viewsecret:${vault}`, secret);
    key = await viewKeyFromSecret(secret);
  }
  localStorage.setItem(`switch:v4:view:${vault}`, key.publicKey);
  return key.publicKey;
}
