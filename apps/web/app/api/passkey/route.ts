// Passkey wallet fee payer: see lib/passkey-relay.ts. The secret is read server-side only and never returned or logged.
import { Keypair } from "@stellar/stellar-sdk";
import deploy from "../../../../cli/testnet.json";
import { server } from "../../../../../sdk/positions";
import { readVaultState, vaultConfigScVal } from "../../../../../sdk/delegate";
import { createPasskeyRelay } from "../../../lib/passkey-relay";
import { relaySessionCookie } from "../../../lib/wallet-auth";
import { privateVaultArgs } from "../../../../../sdk/private-vault";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function key(): Keypair | null {
  const s = process.env.SWITCH_RELAYER_SECRET;
  if (!s) return null;
  try { return Keypair.fromSecret(s); } catch { return null; }
}
// The app's own contracts. Credit line vaults are per wallet, so they are recognised by their pinned WASM instead.
const apps = [
  deploy.assets.USDC, deploy.assets.XLM, deploy.names.contract, deploy.pools.A, deploy.pools.B, deploy.private.vault, deploy.streaming.vault,
  deploy.router, ...deploy.routes.map((r) => r.router), ...Object.values(deploy.credit.routers),
];
// A new vault copies the limits of the published Pool B demo vault; only the owner differs.
const vaultConfig = async (sponsor: string) => vaultConfigScVal({ ...(await readVaultState(deploy.delegate.vaults.B.vault)).config, sponsor }).toXDR("base64");
// A private card vault copies the demo vault's pool, limits and verifying key; only the sponsor differs.
const privateVault = { wasm: deploy.private.wasmHash, args: async (sponsor: string) => (await privateVaultArgs(deploy.private.vault, sponsor)).map((a) => a.toXDR("base64")).join() };
const relay = createPasskeyRelay({ key, server: server(), apps, vaultWasm: deploy.delegate.wasmHash, alsoWasm: deploy.streaming.wasmHash, vaultConfig, privateVault, signedBy: relaySessionCookie });

export const GET = (req: Request) => relay.get(req);
export const POST = (req: Request) => relay.post(req);
