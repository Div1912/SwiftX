// Mint an attested EVM to Stellar transfer with the relayer's XLM, so a wallet with nothing can still receive it.
// The message and Circle's signatures fix the recipient and amount; the relayer only pays the fee. Anything the chain
// would reject (bad attestation, already minted, no trustline) stops at simulation and costs nothing.
import { BASE_FEE, Contract, Keypair, Networks, TransactionBuilder, nativeToScVal, rpc } from "@stellar/stellar-sdk";
import deploy from "../../../../../cli/testnet.json";
import { forwarderMintCall } from "../../../../../../sdk/cctp";
import { NET, read, server } from "../../../../../../sdk/positions";
import { waitForTx } from "../../../../../../sdk/tx";
import { readHoldings } from "../../../../../../sdk/swap";
import { fail, inboundToStellar } from "../../../../lib/cctp-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_FEE = 30_000_000n; // 3 XLM
const WINDOW_MS = 10 * 60 * 1000, PER_IP = 10, ALL = 40; // per window, in memory
const hits = new Map<string, number[]>();
const busy = new Set<string>();
const recent = (k: string) => { const now = Date.now(); const v = (hits.get(k) ?? []).filter((t) => now - t < WINDOW_MS); hits.set(k, v); return v; };

export async function POST(req: Request) {
  let key: Keypair;
  try { key = Keypair.fromSecret(process.env.SWITCH_RELAYER_SECRET ?? ""); } catch { return fail(503, "The relayer is not set up on this server. Claim with your wallet instead."); }
  const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
  if (recent(ip).length >= PER_IP || recent("all").length >= ALL) return fail(429, "Too many requests. Try again later, or claim with your wallet.");
  recent(ip).push(Date.now()); recent("all").push(Date.now());

  const text = await req.text();
  if (text.length > 8_192) return fail(413, "body too large");
  let body: { message?: unknown; attestation?: unknown };
  try { body = JSON.parse(text); } catch { return fail(400, "body must be JSON"); }
  const { message, attestation } = body ?? {};
  if (typeof message !== "string" || typeof attestation !== "string" || !/^0x[0-9a-fA-F]+$/.test(attestation)) return fail(400, "message and attestation are required");
  const checked = inboundToStellar(message);
  if (typeof checked === "string") return fail(422, checked);

  const nonce = [...checked.message.nonce].join(",");
  if (busy.has(nonce)) return fail(409, "This transfer is already being minted.");
  busy.add(nonce);
  try {
    const used = (await read<boolean>(deploy.cctp.stellar.messageTransmitter, "is_nonce_used", nativeToScVal(Buffer.from(checked.message.nonce), { type: "bytes" }))).value;
    if (used) return fail(409, "This transfer has already been minted.");
    if (checked.recipient.startsWith("G") && (await readHoldings(checked.recipient)).balances.CUSDC === undefined) return fail(409, "The recipient has no trustline for Circle USDC yet. Add it, then claim.");

    const s = server();
    const call = forwarderMintCall(deploy.cctp.stellar.forwarder, message, attestation);
    const tx = new TransactionBuilder(await s.getAccount(key.publicKey()), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }).addOperation(new Contract(call.contract).call(call.fn, ...call.args)).setTimeout(60).build();
    const sim = await s.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) return fail(422, "Stellar would reject this mint, so it was not sent.");
    const prepared = rpc.assembleTransaction(tx, sim).build();
    if (BigInt(prepared.fee) > MAX_FEE) return fail(422, "The network fee for this mint is above the relayer's cap.");
    prepared.sign(key);
    const sent = await s.sendTransaction(prepared);
    if (sent.status !== "PENDING" && sent.status !== "DUPLICATE") return fail(502, "The network was busy. Try again in a moment.");
    const r = await waitForTx({ hash: sent.hash, validUntil: Number(prepared.timeBounds?.maxTime ?? 0) });
    if (r.status !== "confirmed") return fail(502, "The mint did not confirm. Check the transaction before trying again.");
    return Response.json({ hash: sent.hash, explorer: NET.explorer + sent.hash });
  } catch (e) {
    return fail(502, (e as Error).message.split("\n")[0]);
  } finally {
    busy.delete(nonce);
  }
}
