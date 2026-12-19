// Gasless relayer for PrivateCreditVault.zk_spend (Testnet only). The proof is the authorisation: the relayer holds no
// user funds and cannot change recipient, amount, debt cap or memo. It simulates first, so a request the vault would
// reject costs no gas. The secret is read server-side only and never returned or logged.
import { BASE_FEE, Contract, Keypair, Networks, TransactionBuilder, rpc } from "@stellar/stellar-sdk";
import deploy from "../../../../cli/testnet.json";
import { parseRelayPayload, zkSpendArgs } from "../../../../../sdk/private";
import { errorOrigin, explainFrom } from "../../../../../sdk/tx";
import { decodeZkError, type ZkError } from "../../../../../sdk/zk-errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const RPC = "https://soroban-testnet.stellar.org";
const VAULT = (deploy as { private?: { vault?: string } }).private?.vault; // the only contract the relayer ever pays for
const MAX_FEE = 30_000_000n; // 3 XLM hard cap per submission (rent re-extensions can cost more than a normal spend)
const MAX_BODY = 8_192;
const WINDOW_MS = 10 * 60 * 1000;
const REQUESTS_PER_IP = 60, SPENDS_PER_IP = 20, SPENDS_PER_VAULT = 100; // per window, in memory (resets on restart)

const hits = new Map<string, number[]>();
const inFlight = new Set<string>(); // nullifiers being submitted right now
let queue: Promise<unknown> = Promise.resolve(); // one submission at a time: they share the relayer's sequence number

const recent = (k: string) => { const now = Date.now(); const v = (hits.get(k) ?? []).filter((t) => now - t < WINDOW_MS); hits.set(k, v); return v; };

function relayerKey(): Keypair | null {
  const s = process.env.SWITCH_RELAYER_SECRET;
  if (!s) return null;
  try { return Keypair.fromSecret(s); } catch { return null; }
}
const fail = (status: number, error: ZkError & { source: "relay" | "vault" | "external" }, extra: object = {}) => Response.json({ error, ...extra }, { status });
const refuse = (status: number, name: string, message: string) => fail(status, { code: null, name, message, source: "relay" }, { gasCharged: "0" });

/** Name the error from the contract that raised it first: the vault, or something it called (Blend, a token). */
function explain(raw: string, events: unknown): ZkError & { source: "vault" | "external" } {
  const origin = errorOrigin(events);
  if (origin && origin !== VAULT) return { code: null, name: "ExternalContractError", message: explainFrom(raw, origin, VAULT!), source: "external" };
  return { ...decodeZkError(raw), source: "vault" };
}

export async function GET() {
  const k = relayerKey();
  return Response.json(k && VAULT ? { available: true, relayer: k.publicKey(), vaultId: VAULT, maxFeeStroops: MAX_FEE.toString() } : { available: false });
}

export async function POST(req: Request) {
  const k = relayerKey();
  if (!k || !VAULT) return refuse(503, "NotConfigured", "the relayer is not configured on this server");
  const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
  if (recent(ip).length >= REQUESTS_PER_IP) return refuse(429, "RateLimited", "too many requests from this address");
  recent(ip).push(Date.now());

  const text = await req.text();
  if (text.length > MAX_BODY) return refuse(413, "BadRequest", "body too large");
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return refuse(400, "BadRequest", "body must be JSON"); }
  const p = parseRelayPayload(raw);
  if (typeof p === "string") return refuse(400, "BadRequest", p);
  if (p.vaultId !== VAULT) return refuse(403, "UnknownVault", "this relayer only serves the pinned PrivateCreditVault");

  const nullifier = p.publicInputs.nullifier;
  if (inFlight.has(nullifier)) return refuse(409, "AlreadySubmitting", "a spend with this nullifier is being submitted");
  if (recent("ip:" + ip).length >= SPENDS_PER_IP || recent("vault:" + p.vaultId).length >= SPENDS_PER_VAULT)
    return refuse(429, "RateLimited", "too many spends for this address or vault, try later");

  const s = new rpc.Server(RPC);
  const op = new Contract(VAULT).call("zk_spend", ...zkSpendArgs(p));
  const build = async () => new TransactionBuilder(await s.getAccount(k.publicKey()), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }).addOperation(op).setTimeout(60).build();

  inFlight.add(nullifier);
  try {
    // 1. Simulate. Anything the vault or Blend would reject stops here, before a stroop is spent.
    const sim = await s.simulateTransaction(await build());
    if (rpc.Api.isSimulationError(sim)) return fail(422, explain(sim.error, sim.events), { gasCharged: "0" });
    if (rpc.Api.isSimulationRestore(sim)) return refuse(503, "StateArchived", "a ledger entry must be restored before this spend");
    if (sim.result?.auth?.length) return refuse(500, "UnexpectedAuth", "zk_spend must not need any authorization");

    // 2. Sign and submit, one at a time.
    const turn = queue.then(async () => {
      const tx = rpc.assembleTransaction(await build(), sim).build();
      if (BigInt(tx.fee) > MAX_FEE) return refuse(422, "FeeTooHigh", `fee ${tx.fee} stroops is above the relayer cap`);
      tx.sign(k);
      let sent = await s.sendTransaction(tx);
      for (let i = 1; i <= 3 && sent.status === "TRY_AGAIN_LATER"; i++) {
        await new Promise((r) => setTimeout(r, 2000 * i));
        sent = await s.sendTransaction(tx);
      }
      if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") return refuse(502, "NetworkRefused", `the network refused the transaction (${sent.status})`);
      recent("ip:" + ip).push(Date.now());
      recent("vault:" + p.vaultId).push(Date.now());
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        const got = await s.getTransaction(sent.hash);
        if (got.status === "SUCCESS") return Response.json({ hash: sent.hash, status: "SUCCESS", ledger: got.ledger, relayer: k.publicKey() });
        if (got.status === "FAILED") return fail(502, { code: null, name: "RevertedOnChain", message: "the state changed after simulation and the transaction reverted", source: "vault" }, { hash: sent.hash });
      }
      return Response.json({ hash: sent.hash, status: "PENDING", relayer: k.publicKey() }, { status: 202 });
    });
    queue = turn.catch(() => {});
    return await turn;
  } catch (e) {
    console.error("relay failed:", e instanceof Error ? e.message.slice(0, 200) : "unknown error");
    return refuse(502, "RelayFailed", "the relayer could not reach the network; check the vault before retrying");
  } finally {
    inFlight.delete(nullifier);
  }
}
