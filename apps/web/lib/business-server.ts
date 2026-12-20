// Server only. Business records (v5_vendors, v5_invoices, v5_streaming_lines) belong to a vault: only the wallet that
// the vault itself names as sponsor, proven by signature, may read or write them.
import deploy from "../../cli/testnet.json";
import { vaultIsPinned } from "../../../sdk/delegate";
import { read } from "../../../sdk/positions";
import { Refused } from "./orders";
import { signedIn } from "./wallet-auth";

export const ADDRESS = /^[GC][A-Z2-7]{55}$/, VAULT = /^C[A-Z2-7]{55}$/, HEX64 = /^[0-9a-f]{64}$/, UUID = /^[0-9a-f-]{36}$/;

export async function requireSponsor(req: Request, wallet: unknown, vault: unknown): Promise<{ wallet: string; vault: string }> {
  if (typeof wallet !== "string" || !/^G[A-Z2-7]{55}$/.test(wallet)) throw new Refused(400, "wallet must be a Stellar G-address");
  if (!signedIn(req, wallet)) throw new Refused(401, "sign in with the wallet first");
  if (typeof vault !== "string" || !VAULT.test(vault)) throw new Refused(400, "vault must be a contract address");
  const pinned = (await vaultIsPinned(vault, deploy.streaming.wasmHash)) || (await vaultIsPinned(vault, deploy.delegate.wasmHash));
  if (!pinned) throw new Refused(403, "That contract is not a SWITCH vault.");
  const sponsor = (await read<{ sponsor: string }>(vault, "get_config")).value.sponsor;
  if (sponsor !== wallet) throw new Refused(403, "Only the vault's owner can do this.");
  return { wallet, vault };
}
