// Fee payer for passkey smart wallets (Testnet only). A C-address cannot be a transaction source, so this pays the fee
// for exactly three things: deploying the canonical passkey wallet, a USDC/XLM transfer out of such a wallet, and
// claiming its universal ID. The wallet authorizes with its own passkey signature; the relayer authorizes nothing.
import { Address, BASE_FEE, Keypair, Networks, Operation, StrKey, TransactionBuilder, hash, rpc, xdr } from "@stellar/stellar-sdk";

export const WALLET_WASM = "97ce047884106b1c6c3bb40b8973cc48db1c4dad95c9e20462bf2c701daa764e";
/** Passkey Kit's shared public deployer: it only salts wallet addresses, it controls nothing. */
export const DEPLOYER = Keypair.fromRawEd25519Seed(hash(Buffer.from("kalepail"))).publicKey();
const HORIZON = "https://horizon-testnet.stellar.org";
const MAX_FEE = 30_000_000n; // 3 XLM
const MAX_BODY = 24_000;
const WINDOW_MS = 10 * 60 * 1000, PER_IP = 30, DEPLOYS_PER_IP = 5;

export interface PasskeyRelayDeps { key: () => Keypair | null; server: rpc.Server; tokens: string[]; names: string }

const fail = (status: number, error: string) => Response.json({ error }, { status });
const hex = (b: { toBytes?: () => Uint8Array } | Uint8Array) => Buffer.from("toBytes" in b && b.toBytes ? b.toBytes() : (b as Uint8Array)).toString("hex"); // SDK 17 wraps XDR opaques
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- decoded XDR unions, checked field by field
const who = (a: Any) => Address.fromScAddress(a).toString();

/** Why this call will not be paid for, or null. */
export function refusal(func: Any, auth: Any[], deps: { tokens: string[]; names: string; relayer: string }): string | null {
  if (auth.length !== 1) return "exactly one authorization is expected";
  const entry = auth[0];
  const cred = entry.credentials.address ?? entry.credentials.addressV2; // source-account credentials have neither
  const signer = cred ? who(cred.address) : null;
  if (!signer || signer === deps.relayer) return "the relayer does not authorize anything";
  const root = entry.rootInvocation;
  if (root.subInvocations.length) return "nested authorizations are not allowed";

  if (func.type === "hostFunctionTypeCreateContractV2") {
    const c = func.createContractV2;
    if (signer !== DEPLOYER || c.contractIdPreimage.type !== "contractIdPreimageFromAddress" || who(c.contractIdPreimage.fromAddress.address) !== DEPLOYER) return "only the passkey wallet deployer is allowed";
    if (c.executable.type !== "contractExecutableWasm" || hex(c.executable.wasmHash) !== WALLET_WASM) return "only the canonical passkey wallet can be deployed";
    return null;
  }
  if (func.type !== "hostFunctionTypeInvokeContract") return "unsupported host function";
  const call = func.invokeContract;
  const contract = who(call.contractAddress), fn = String(call.functionName);
  if (!(deps.tokens.includes(contract) && fn === "transfer") && !(contract === deps.names && fn === "claim")) return "only a transfer or an ID claim is paid for";
  const from = call.args[0]?.type === "scvAddress" ? who(call.args[0].address) : "";
  if (!StrKey.isValidContract(from) || signer !== from) return "the passkey wallet itself must be the sender and the signer";
  const signed = root.function.contractFn;
  const same = (a: Any) => xdr.HostFunction.hostFunctionTypeInvokeContract(a).toXDR("base64");
  if (!signed || same(signed) !== same(call)) return "the signature is for a different call";
  return null;
}

export function createPasskeyRelay(deps: PasskeyRelayDeps) {
  const s = deps.server;
  const hits = new Map<string, number[]>();
  const recent = (k: string) => { const now = Date.now(); const v = (hits.get(k) ?? []).filter((t) => now - t < WINDOW_MS); hits.set(k, v); return v; };
  let queue: Promise<unknown> = Promise.resolve(); // one submission at a time: they share the relayer's sequence number

  /** The deployment of the wallet that belongs to `keyId`, found in the relayer's own transaction history. */
  async function lookup(relayer: string, keyId: string): Promise<Response> {
    const salt = hex(hash(Buffer.from(keyId, "base64url")));
    const latest = (await s.getLatestLedger()).sequence;
    let url: string | null = `${HORIZON}/accounts/${relayer}/transactions?order=desc&limit=200`;
    for (let page = 0; url && page < 10; page++) {
      const r: Response = await fetch(url, { cache: "no-store" });
      if (!r.ok) return fail(502, "could not read the wallet history");
      const j = (await r.json()) as { _links: { next: { href: string } }; _embedded: { records: { hash: string; ledger: number; envelope_xdr: string }[] } };
      for (const t of j._embedded.records) {
        const op = (TransactionBuilder.fromXDR(t.envelope_xdr, Networks.TESTNET) as Any).operations?.[0];
        const c = op?.func?.type === "hostFunctionTypeCreateContractV2" ? op.func.createContractV2 : null;
        if (!c || hex(c.contractIdPreimage.fromAddress.salt) !== salt) continue;
        const contractId = StrKey.encodeContract(hash(xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
          networkId: hash(Buffer.from(Networks.TESTNET)), contractIdPreimage: c.contractIdPreimage,
        })).toXDR()));
        return Response.json({ schema: 2, complete: true, indexedThroughLedger: latest, candidates: [{ contractId, birthWasmHash: WALLET_WASM, creationTransactionHash: t.hash, creationLedger: t.ledger }] });
      }
      url = j._embedded.records.length === 200 ? j._links.next.href : null;
    }
    return Response.json({ schema: 2, complete: true, indexedThroughLedger: latest, candidates: [] });
  }

  async function get(req: Request) {
    const k = deps.key();
    if (!k) return Response.json({ available: false });
    const keyId = new URL(req.url).searchParams.get("keyId");
    if (keyId === null) return Response.json({ available: true, relayer: k.publicKey() });
    if (!/^[A-Za-z0-9_-]{8,400}$/.test(keyId)) return fail(400, "invalid keyId");
    return lookup(k.publicKey(), keyId).catch(() => fail(502, "could not look up the wallet"));
  }

  async function post(req: Request): Promise<Response> {
    const k = deps.key();
    if (!k) return fail(503, "Passkey wallets are not set up on this server.");
    const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
    if (recent(ip).length >= PER_IP) return fail(429, "Too many requests, try again in a few minutes.");
    recent(ip).push(Date.now());

    const text = await req.text();
    if (text.length > MAX_BODY) return fail(413, "body too large");
    let func: Any, auth: Any[];
    try {
      const b = JSON.parse(text) as { func?: string; auth?: string[] };
      func = xdr.HostFunction.fromXDR(String(b.func), "base64");
      auth = (b.auth ?? []).map((a) => xdr.SorobanAuthorizationEntry.fromXDR(a, "base64"));
    } catch { return fail(400, "invalid transaction data"); }
    const why = refusal(func, auth, { tokens: deps.tokens, names: deps.names, relayer: k.publicKey() });
    if (why) return fail(403, why);
    const deploy = func.type === "hostFunctionTypeCreateContractV2";
    if (deploy && recent("deploy:" + ip).length >= DEPLOYS_PER_IP) return fail(429, "Too many new wallets from this address, try again later.");

    const turn = queue.then(async () => {
      const tx = new TransactionBuilder(await s.getAccount(k.publicKey()), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
        .addOperation(Operation.invokeHostFunction({ func, auth })).setTimeout(60).build();
      const sim = await s.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(sim)) return Response.json({ error: "The network would reject this. Nothing was sent.", detail: sim.error.slice(0, 400) }, { status: 422 });
      const ready = rpc.assembleTransaction(tx, sim).build();
      if (BigInt(ready.fee) > MAX_FEE) return fail(422, "The fee is above the relayer's cap.");
      ready.sign(k);
      const sent = await s.sendTransaction(ready);
      if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") return fail(502, "The network refused the transaction. Try again.");
      if (deploy) recent("deploy:" + ip).push(Date.now());
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        const got = await s.getTransaction(sent.hash);
        if (got.status === "SUCCESS") return Response.json({ hash: sent.hash });
        if (got.status === "FAILED") return Response.json({ error: "The transaction failed on the network.", hash: sent.hash }, { status: 502 });
      }
      return Response.json({ error: "Still pending. Check again in a minute.", hash: sent.hash }, { status: 504 });
    });
    queue = turn.catch(() => {});
    try { return await turn; } catch (e) {
      console.error("passkey relay failed:", e instanceof Error ? e.message.slice(0, 200) : "unknown error");
      return fail(502, "Could not reach the network. Check your balance before retrying.");
    }
  }
  return { get, post };
}
