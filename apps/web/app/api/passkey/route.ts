// Passkey wallet fee payer: see lib/passkey-relay.ts. The secret is read server-side only and never returned or logged.
import { Keypair } from "@stellar/stellar-sdk";
import deploy from "../../../../cli/testnet.json";
import { server } from "../../../../../sdk/positions";
import { createPasskeyRelay } from "../../../lib/passkey-relay";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function key(): Keypair | null {
  const s = process.env.SWITCH_RELAYER_SECRET;
  if (!s) return null;
  try { return Keypair.fromSecret(s); } catch { return null; }
}
const relay = createPasskeyRelay({ key, server: server(), tokens: [deploy.assets.USDC, deploy.assets.XLM], names: deploy.names.contract });

export const GET = (req: Request) => relay.get(req);
export const POST = (req: Request) => relay.post(req);
