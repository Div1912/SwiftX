// Passkey wallet fee payer: see lib/passkey-relay.ts. The secret is read server-side only and never returned or logged.
import { Keypair } from "@stellar/stellar-sdk";
import deploy from "../../../../cli/testnet.json";
import { server } from "../../../../../sdk/positions";
import { readVaultState, vaultConfigScVal } from "../../../../../sdk/delegate";
import { createPasskeyRelay } from "../../../lib/passkey-relay";
import { relaySessionCookie } from "../../../lib/wallet-auth";
import { privateVaultArgs } from "../../../../../sdk/private-vault";
import { moveContracts, policyKey, policySigner } from "../../../../../sdk/keeper";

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
  deploy.router, ...deploy.routes.map((r) => r.router), ...Object.values(deploy.credit.routers), deploy.moveGuard.contract,
];
// A new vault copies the limits of the published Pool B demo vault; only the owner differs.
const vaultConfig = async (sponsor: string) => vaultConfigScVal({ ...(await readVaultState(deploy.delegate.vaults.B.vault)).config, sponsor }).toXDR("base64");
// A private card vault copies the demo vault's pool, limits and verifying key; only the sponsor differs.
const privateVault = { wasm: deploy.private.wasmHash, args: async (sponsor: string) => (await privateVaultArgs(deploy.private.vault, sponsor)).map((a) => a.toXDR("base64")).join() };
// A wallet may add the app's MoveGuard as a policy signer limited to the move's contracts, or remove it. Nothing else
// that changes the wallet's own signers is paid for.
const guardRoute = { guard: deploy.moveGuard.contract, router: deploy.router, poolA: deploy.pools.A, poolB: deploy.pools.B, debt: deploy.assets.USDC, collateral: deploy.assets.XLM };
const addGuard = policySigner(guardRoute.guard, moveContracts(guardRoute)).toXDR("base64");
const guardKey = policyKey(guardRoute.guard).toXDR("base64");
const selfCalls = (fn: string, args: string[]) =>
  args.length === 1 && ((fn === "add_signer" && args[0] === addGuard) || (fn === "remove_signer" && args[0] === guardKey));
const relay = createPasskeyRelay({ selfCalls, key, server: server(), apps, vaultWasm: deploy.delegate.wasmHash, alsoWasm: deploy.streaming.wasmHash, vaultConfig, privateVault, signedBy: relaySessionCookie });

export const GET = (req: Request) => relay.get(req);
export const POST = (req: Request) => relay.post(req);
