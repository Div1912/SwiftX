// Fee-bump sponsorship (Testnet only). The borrower signs the inner migrate tx; this route checks it and wraps it
// in a fee-bump signed by the sponsor, so the sponsor pays the network fee. The secret is read server-side only.
import { FeeBumpTransaction, Keypair, Networks, Transaction, TransactionBuilder, rpc } from "@stellar/stellar-sdk";
import { Address } from "@stellar/stellar-sdk";
import deploy from "../../../../cli/testnet.json";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RPC = "https://soroban-testnet.stellar.org";
const ROUTERS = new Set(deploy.routes.map((r) => r.router)); // pinned SwitchRouter contracts only
const MAX_FEE = 10_000_000n; // 1 XLM: hard cap on what the sponsor pays for one migration (a migration costs ~0.35 XLM)
const MAX_XDR = 20_000;
const MAX_VALID_SEC = 300; // inner tx must expire within 5 minutes
const LIMIT_PER_IP = 5, LIMIT_GLOBAL = 50, WINDOW_MS = 60 * 60 * 1000;
const hits = new Map<string, number[]>(); // in-memory rate limit, resets on restart

function sponsorKey(): Keypair | null {
  const s = process.env.SPONSOR_SECRET_KEY;
  if (!s) return null;
  try { return Keypair.fromSecret(s); } catch { return null; }
}
const fail = (status: number, error: string) => Response.json({ error }, { status });

// Counts only transactions the sponsor actually submits (refused requests cost the sponsor nothing).
const recent = (k: string) => { const now = Date.now(); const v = (hits.get(k) ?? []).filter((t) => now - t < WINDOW_MS); hits.set(k, v); return v; };
const limited = (ip: string) => recent(ip).length >= LIMIT_PER_IP || recent("*").length >= LIMIT_GLOBAL;
const record = (ip: string) => { recent(ip).push(Date.now()); recent("*").push(Date.now()); };

/** Returns null if the inner tx is acceptable, else the reason. */
function checkInner(tx: Transaction, sponsor: string): string | null {
  if (tx.networkPassphrase !== Networks.TESTNET) return "not a Testnet transaction";
  if (tx.source === sponsor) return "sponsor cannot be the transaction source";
  if (tx.operations.length !== 1) return "transaction must have exactly one operation";
  const op = tx.operations[0];
  if (op.type !== "invokeHostFunction") return "operation must be invokeHostFunction";
  if (op.source && op.source !== tx.source) return "operation source must be the transaction source";
  const f = op.func as unknown as { type: string; invokeContract?: { contractAddress: unknown; functionName: { toString(): string } } };
  if (f.type !== "hostFunctionTypeInvokeContract" || !f.invokeContract) return "host function must be a contract call";
  const contract = Address.fromScAddress(f.invokeContract.contractAddress as Parameters<typeof Address.fromScAddress>[0]).toString();
  if (!ROUTERS.has(contract)) return "contract is not a pinned SwitchRouter";
  if (f.invokeContract.functionName.toString() !== "migrate") return "only SwitchRouter.migrate can be sponsored";
  // The signature must be over the Testnet hash: proves the borrower signed this exact tx for Testnet.
  const src = Keypair.fromPublicKey(tx.source);
  const hash = tx.hash();
  if (!tx.signatures.some((sig) => src.verify(hash, Buffer.from(sig.signature.toXdrObject())))) return "inner transaction is not signed by its source for Testnet";
  const maxTime = Number(tx.timeBounds?.maxTime ?? 0);
  if (!maxTime || maxTime > Date.now() / 1000 + MAX_VALID_SEC) return `inner transaction must expire within ${MAX_VALID_SEC}s`;
  if (BigInt(tx.fee) > MAX_FEE) return "inner fee above the sponsor cap";
  return null;
}

/** GET: is sponsorship available, who pays, and the cap. Never returns the secret. */
export async function GET() {
  const k = sponsorKey();
  return Response.json(k ? { available: true, sponsor: k.publicKey(), maxFeeStroops: MAX_FEE.toString() } : { available: false });
}

export async function POST(req: Request) {
  const k = sponsorKey();
  if (!k) return fail(503, "sponsorship is not configured on this server");
  const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
  if (limited(ip)) return fail(429, "rate limit: too many sponsored transactions, try later or pay the fee yourself");

  let xdr: unknown;
  try { xdr = (await req.json())?.xdr; } catch { return fail(400, "body must be JSON {xdr}"); }
  if (typeof xdr !== "string" || xdr.length > MAX_XDR) return fail(400, "missing or oversized xdr");

  let inner: Transaction;
  try {
    const parsed = TransactionBuilder.fromXDR(xdr, Networks.TESTNET);
    if (parsed instanceof FeeBumpTransaction) return fail(400, "already a fee-bump transaction");
    inner = parsed;
  } catch { return fail(400, "invalid transaction XDR"); }
  const why = checkInner(inner, k.publicKey());
  if (why) return fail(403, why);

  // Fee-bump: outer fee = inclusion fee x (ops + 1) + inner Soroban resource fee (the SDK keeps sorobanData intact).
  let bump: FeeBumpTransaction;
  try { bump = TransactionBuilder.buildFeeBumpTransaction(k, "100", inner, Networks.TESTNET); }
  catch { bump = TransactionBuilder.buildFeeBumpTransaction(k, inner.fee, inner, Networks.TESTNET); }
  if (BigInt(bump.fee) > MAX_FEE) return fail(403, `fee ${bump.fee} stroops is above the sponsor cap ${MAX_FEE}`);
  bump.sign(k);
  record(ip);

  const s = new rpc.Server(RPC);
  let sent: rpc.Api.SendTransactionResponse | undefined;
  for (let i = 0; i < 4; i++) {
    sent = await s.sendTransaction(bump);
    if (sent.status !== "TRY_AGAIN_LATER") break;
    await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
  }
  if (!sent || sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER")
    return fail(502, `network refused the sponsored transaction (${sent?.status ?? "no response"}); nothing changed on chain`);
  return Response.json({ hash: sent.hash, status: sent.status, sponsor: k.publicKey(), fee: bump.fee });
}
