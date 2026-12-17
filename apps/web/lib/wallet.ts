// Freighter is the only wallet. Connecting the wallet is the login: no accounts, no passwords.
import { getAddress, getNetworkDetails, isAllowed, isConnected, requestAccess, signTransaction } from "@stellar/freighter-api";
import { NET } from "../../../sdk/positions";
import type { Signer } from "../../../sdk/tx";

export type ConnectResult = { address: string } | { error: string; kind: "missing" | "network" | "rejected" };

/** Address if Freighter is installed, this site is already allowed and it is on Testnet. No popup. */
export async function currentAddress(): Promise<string | null> {
  const c = await isConnected();
  if (!c.isConnected) return null;
  const a = await isAllowed();
  if (!a.isAllowed) return null;
  const { address } = await getAddress();
  if (!address) return null;
  const net = await getNetworkDetails();
  return net.networkPassphrase === NET.passphrase ? address : null;
}

/** Opens the Freighter popup. */
export async function connect(): Promise<ConnectResult> {
  const c = await isConnected();
  if (!c.isConnected) return { kind: "missing", error: "Freighter is not installed in this browser." };
  const r = await requestAccess();
  if (r.error || !r.address) return { kind: "rejected", error: r.error?.message ?? "Connection was rejected in Freighter." };
  const net = await getNetworkDetails();
  if (net.networkPassphrase !== NET.passphrase)
    return { kind: "network", error: `Freighter is on ${net.network || "another network"}. Switch it to Testnet and try again.` };
  return { address: r.address };
}

export const freighterSigner: Signer = async (txXdr, opts) => {
  const r = await signTransaction(txXdr, { networkPassphrase: opts.networkPassphrase });
  if (r.error || !r.signedTxXdr) throw new Error(r.error?.message ?? "Signing was rejected in Freighter.");
  return r.signedTxXdr;
};

export const short = (a: string) => `${a.slice(0, 5)}…${a.slice(-4)}`;
