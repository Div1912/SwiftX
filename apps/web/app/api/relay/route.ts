// Gasless relayer endpoint: see lib/relay.ts. The secret is read server-side only and never returned or logged.
import { Keypair } from "@stellar/stellar-sdk";
import { server } from "../../../../../sdk/positions";
import { VAULT, saveSpend } from "../../../lib/records";
import { createRelay } from "../../../lib/relay";
import { isPrivateVault } from "../../../lib/private-vaults";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function relayerKey(): Keypair | null {
  const s = process.env.SWITCH_RELAYER_SECRET;
  if (!s) return null;
  try { return Keypair.fromSecret(s); } catch { return null; }
}
const relay = createRelay({ vaultId: VAULT, allows: isPrivateVault, key: relayerKey, server: server(), save: saveSpend });

export const GET = () => relay.get();
export const POST = (req: Request) => relay.post(req);
