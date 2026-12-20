// Server only: which PrivateCreditVaults this app serves (relayer, records, x402 feed). The demo vault, and any vault
// that runs the same uploaded WASM on the same pool, assets and price oracle, so the same tested rules hold its money.
import { StrKey } from "@stellar/stellar-sdk";
import { vaultIsPinned } from "../../../sdk/delegate";
import { readPrivateConfig } from "../../../sdk/private-vault";
import deploy from "../../cli/testnet.json";

const known = new Set<string>([deploy.private.vault]);

export async function isPrivateVault(id: string): Promise<boolean> {
  if (known.has(id)) return true;
  if (!StrKey.isValidContract(id) || !(await vaultIsPinned(id, deploy.private.wasmHash))) return false;
  const c = await readPrivateConfig(id).catch(() => null);
  if (!c || c.pool !== deploy.pools.B || c.debt_asset !== deploy.assets.USDC || c.coll_asset !== deploy.assets.XLM || c.ref_oracle !== deploy.oracle.adapter) return false;
  known.add(id);
  return true;
}
