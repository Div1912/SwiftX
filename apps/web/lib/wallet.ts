// Varial (formerly Freighter) is the wallet. Connecting the wallet is the login: no accounts, no passwords.
import {
  getAddress,
  getNetworkDetails,
  isAllowed,
  isBrowser,
  isConnected,
  requestAccess,
  signAuthEntry,
  signTransaction,
} from "@stellar/varial-sdk";
import { NET } from "../../../sdk/positions";
import type { SigningCallback } from "@stellar/stellar-sdk";
import type { Signer } from "../../../sdk/tx";

export type ConnectResult =
  | { address: string }
  | { error: string; kind: "missing" | "network" | "rejected" | "incompatible" };

export type WalletStatus =
  | { state: "ready" }
  | { state: "missing"; error: string }
  | { state: "incompatible"; error: string };

const INSTALL_URL = "https://varialwallet.com/";
const isMobileUa = () =>
  typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

function errMessage(err: unknown, fallback: string): string {
  if (!err) return fallback;
  if (typeof err === "string") return err || fallback;
  if (typeof err === "object" && "message" in err && typeof (err as { message?: unknown }).message === "string") {
    return (err as { message: string }).message || fallback;
  }
  return fallback;
}

function browserCompatError(): string | null {
  if (!isBrowser || typeof window === "undefined") {
    return "Wallet connections are only available in a browser.";
  }
  if (typeof window.postMessage !== "function") {
    return "This browser does not support extension messaging required by Varial (formerly Freighter).";
  }
  return null;
}

/** Checks via official `isConnected()` whether Varial (formerly Freighter) is installed and usable in this browser. */
export async function detectWallet(): Promise<WalletStatus> {
  const compat = browserCompatError();
  if (compat) return { state: "incompatible", error: compat };

  const probe = async () => {
    try {
      return await isConnected();
    } catch (e) {
      return { isConnected: false, error: { code: -1, message: errMessage(e, "Failed to query Varial extension.") } };
    }
  };

  let res = await probe();
  // Brief retry in case the extension content script finishes injecting right after navigation.
  if (!res.isConnected && !res.error) {
    await new Promise((r) => setTimeout(r, 180));
    res = await probe();
  }

  if (res.isConnected) return { state: "ready" };

  if (res.error) {
    const msg = errMessage(res.error, "Unable to communicate with Varial in this browser.");
    if (/browser|window|environment/i.test(msg)) return { state: "incompatible", error: msg };
    return { state: "missing", error: msg };
  }

  if (isMobileUa()) {
    return {
      state: "incompatible",
      error: "Browser extensions are not supported in this mobile browser. Open SWITCH in a desktop browser with Varial (formerly Freighter) or inside Varial's in-app browser.",
    };
  }

  return {
    state: "missing",
    error: "Varial (formerly Freighter) extension was not detected in this browser. Install or enable it, then try again.",
  };
}

export const varialInstallUrl = INSTALL_URL;

/** Address if Varial is installed, this site is already allowed and it is on Testnet. No popup. */
export async function currentAddress(): Promise<string | null> {
  if (browserCompatError()) return null;
  try {
    const c = await isConnected();
    if (!c.isConnected) return null;
    const a = await isAllowed();
    if (!a.isAllowed) return null;
    const { address } = await getAddress();
    if (!address) return null;
    const net = await getNetworkDetails();
    return net.networkPassphrase === NET.passphrase ? address : null;
  } catch {
    return null;
  }
}

/** Opens the Varial (formerly Freighter) authorization prompt via `requestAccess()` and checks Testnet. */
export async function connect(): Promise<ConnectResult> {
  const status = await detectWallet();
  if (status.state === "incompatible") return { kind: "incompatible", error: status.error };
  if (status.state === "missing") return { kind: "missing", error: status.error };

  try {
    const r = await requestAccess();
    if (r.error || !r.address) {
      return {
        kind: "rejected",
        error: errMessage(r.error, "Connection was rejected or cancelled in Varial (formerly Freighter)."),
      };
    }

    const net = await getNetworkDetails();
    if (net.error) {
      return {
        kind: "network",
        error: errMessage(net.error, "Could not read active Stellar network from Varial. Check Testnet is selected."),
      };
    }
    if (net.networkPassphrase !== NET.passphrase) {
      return {
        kind: "network",
        error: `Varial is on ${net.network || "another network"}. Switch it to Testnet and try again.`,
      };
    }
    return { address: r.address };
  } catch (e) {
    return {
      kind: "rejected",
      error: errMessage(e, "Unexpected error while authorizing Varial."),
    };
  }
}

export const varialSigner: Signer = async (txXdr, opts) => {
  const compat = browserCompatError();
  if (compat) throw new Error(compat);
  const r = await signTransaction(txXdr, { networkPassphrase: opts.networkPassphrase });
  if (r.error || !r.signedTxXdr) {
    throw new Error(errMessage(r.error, "Signing was rejected in Varial (formerly Freighter)."));
  }
  return r.signedTxXdr;
};

/** Backwards-compatible alias for `varialSigner`. */
export const freighterSigner: Signer = varialSigner;

/** What the user confirms with. */
export const walletName = (address: string) => (address.startsWith("C") ? "passkey" : "Varial");
export const short = (a: string) => `${a.slice(0, 5)}…${a.slice(-4)}`;

/** Varial signs one authorization, such as an offer on SeatSwap. It sends nothing. */
export const varialAuthSigner = (address: string): SigningCallback => async (preimage) => {
  const r = await signAuthEntry(preimage.toXdr("base64"), { networkPassphrase: NET.passphrase, address });
  if (r.error || !r.signedAuthEntry) throw new Error(errMessage(r.error, "Signing was rejected in Varial (formerly Freighter)."));
  return { signature: Uint8Array.from(atob(r.signedAuthEntry), (c) => c.charCodeAt(0)), publicKey: r.signerAddress || address };
};
