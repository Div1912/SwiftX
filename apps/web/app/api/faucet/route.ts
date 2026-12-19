// Test-USDC faucet (Testnet only). Sends a fixed amount of the pools' test USDC from its issuer to a wallet that
// already has the trustline and holds little USDC. The issuer secret is read server-side only and never returned.
import { Asset, Keypair, Networks, Operation, StrKey, TransactionBuilder, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import deploy from "../../../../cli/testnet.json";
import { USDC_CLASSIC, tokenBalance } from "../../../../../sdk/credit";
import { addr } from "../../../../../sdk/positions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RPC = "https://soroban-testnet.stellar.org";
const HORIZON = "https://horizon-testnet.stellar.org";
const AMOUNT = "500"; // USDC per request
const MAX_BALANCE = 500; // no top-up once a wallet already holds this much
const LIMIT_PER_IP = 5, LIMIT_GLOBAL = 100, WINDOW_MS = 60 * 60 * 1000;
const hits = new Map<string, number[]>(); // in-memory rate limit, resets on restart

const fail = (status: number, error: string) => Response.json({ error }, { status });
const issuer = (): Keypair | null => {
  const s = process.env.USDC_FAUCET_SECRET_KEY;
  if (!s) return null;
  try { const k = Keypair.fromSecret(s); return k.publicKey() === USDC_CLASSIC.issuer ? k : null; } catch { return null; }
};
const recent = (k: string) => { const now = Date.now(); const v = (hits.get(k) ?? []).filter((t) => now - t < WINDOW_MS); hits.set(k, v); return v; };

/** GET: is the faucet available, and how much it sends. */
export async function GET() {
  return Response.json({ available: issuer() !== null, amount: AMOUNT });
}

export async function POST(req: Request) {
  const k = issuer();
  if (!k) return fail(503, "The test USDC faucet is not set up on this server.");
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  if (recent(ip).length >= LIMIT_PER_IP || recent("*").length >= LIMIT_GLOBAL) return fail(429, "Too many requests, try again in a while.");
  let wallet = "";
  try { wallet = String(((await req.json()) as { wallet?: unknown }).wallet ?? ""); } catch { return fail(400, "invalid JSON"); }
  if (StrKey.isValidContract(wallet)) return toContract(k, wallet, ip); // passkey wallet: no trustline, paid through the token contract
  if (!/^G[A-Z2-7]{55}$/.test(wallet)) return fail(400, "wallet must be a Stellar address");

  const acc = await fetch(`${HORIZON}/accounts/${wallet}`, { cache: "no-store" });
  if (acc.status === 404) return fail(422, "This wallet is not funded on Testnet yet.");
  if (!acc.ok) return fail(502, "Could not read the wallet.");
  const bal = ((await acc.json()) as { balances: { asset_code?: string; asset_issuer?: string; balance: string }[] }).balances
    .find((b) => b.asset_code === USDC_CLASSIC.code && b.asset_issuer === USDC_CLASSIC.issuer);
  if (!bal) return fail(422, "Add USDC to your wallet first (one click), then ask for test USDC.");
  if (Number(bal.balance) >= MAX_BALANCE) return fail(422, `You already have ${Math.floor(Number(bal.balance))} test USDC, which is plenty.`);

  return send(k, ip, Operation.payment({ destination: wallet, asset: new Asset(USDC_CLASSIC.code, USDC_CLASSIC.issuer), amount: AMOUNT }));
}

async function toContract(k: Keypair, wallet: string, ip: string): Promise<Response> {
  let held: bigint;
  try { held = await tokenBalance(deploy.assets.USDC, wallet); } catch { return fail(502, "Could not read the wallet."); }
  if (held >= BigInt(MAX_BALANCE) * 10_000_000n) return fail(422, `You already have ${held / 10_000_000n} test USDC, which is plenty.`);
  const args = [addr(k.publicKey()), addr(wallet), nativeToScVal(BigInt(AMOUNT) * 10_000_000n, { type: "i128" })];
  return send(k, ip, Operation.invokeContractFunction({ contract: deploy.assets.USDC, function: "transfer", args }), true);
}

/** Sign with the issuer, submit and wait. A contract call is simulated first to get its footprint. */
async function send(k: Keypair, ip: string, op: xdr.Operation, soroban = false): Promise<Response> {
  try {
    const s = new rpc.Server(RPC);
    const source = await s.getAccount(k.publicKey());
    let tx = new TransactionBuilder(source, { fee: "10000", networkPassphrase: Networks.TESTNET }).addOperation(op).setTimeout(60).build();
    if (soroban) tx = await s.prepareTransaction(tx);
    tx.sign(k);
    const sent = await s.sendTransaction(tx);
    if (sent.status === "ERROR") return fail(502, "The network refused the payment.");
    recent(ip).push(Date.now()); recent("*").push(Date.now());
    for (let i = 0; i < 20; i++) {
      const r = await s.getTransaction(sent.hash);
      if (r.status === rpc.Api.GetTransactionStatus.SUCCESS) return Response.json({ hash: sent.hash, amount: AMOUNT });
      if (r.status === rpc.Api.GetTransactionStatus.FAILED) return fail(502, "The payment failed on the network.");
      await new Promise((r2) => setTimeout(r2, 1500));
    }
    return fail(504, "The payment is taking longer than expected. Check your wallet in a minute.");
  } catch { return fail(502, "Could not send test USDC right now."); }
}
