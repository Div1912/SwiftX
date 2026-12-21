// Testnet proof for MoveGuard: a keeper moves a smart wallet's Blend loan with no signature from the owner.
// 1. deploy MoveGuard for the pinned route (router v4, pools A and B)
// 2. make a Passkey Kit smart wallet (the app's wallet code) with an Ed25519 admin key standing in for the passkey
// 3. the owner funds it, opens a loan on pool A, adds MoveGuard as a policy signer limited to the move's contracts,
//    and sets a rule: move when health on pool A is below 5.0 (high on purpose, so the demo loan qualifies)
// 4. a separate keeper account submits SwitchRouter.migrate with only a `Signature::Policy` entry: the owner signs nothing
// 5. the keeper tries again at once and MoveGuard refuses (cooldown)
// Usage: npx tsx scripts/move-guard-proof.ts   (run `stellar contract build` first). Keys are fresh and not saved.
import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { authorizeEntry, scValToNative, Address, Keypair, Operation, StrKey, TransactionBuilder, hash, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import deploy from "../apps/cli/testnet.json" with { type: "json" };
import { NET, addr, fmt, getPosition, read, server } from "../sdk/positions";
import { quoteFromPosition } from "../sdk/risk";
import { executeCall, executeOp, intentToScVal, waitForTx, withGuards, type Receipt, type Signer } from "../sdk/tx";
import { openPositionRequests, submitArgs } from "../sdk/credit";

const FRIENDBOT = process.env.SWITCH_FRIENDBOT ?? "https://friendbot.stellar.org";
const WALLET_WASM = "97ce047884106b1c6c3bb40b8973cc48db1c4dad95c9e20462bf2c701daa764e"; // Passkey Kit wallet the app deploys
const UNIT = 10_000_000n;
const { A, B } = deploy.pools;
const XLM = deploy.assets.XLM, USDC = deploy.assets.USDC;

const big = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v instanceof Uint8Array ? Buffer.from(v).toString("hex") : v);
const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const vec = (...v: xdr.ScVal[]) => xdr.ScVal.scvVec(v);
const struct = (fields: [string, xdr.ScVal][]) => xdr.ScVal.scvMap([...fields].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => new xdr.ScMapEntry({ key: sym(k), val: v })));
const contractBytes = (c: string) => Buffer.from(StrKey.decodeContract(c));

// Passkey Kit wallet types (smart-wallet-interface): tuple structs and unions encode as vectors.
const keyEd25519 = (pk: Buffer) => vec(sym("Ed25519"), xdr.ScVal.scvBytes(pk));
const keyPolicy = (c: string) => vec(sym("Policy"), addr(c));
const unlimited = () => vec(xdr.ScVal.scvVoid());
const limitedTo = (contracts: string[]) => vec(xdr.ScVal.scvMap(
  [...contracts].sort((a, b) => Buffer.compare(contractBytes(a), contractBytes(b))).map((c) => new xdr.ScMapEntry({ key: addr(c), val: xdr.ScVal.scvVoid() })),
));
const neverExpires = () => vec(xdr.ScVal.scvVoid());
const persistent = () => vec(sym("Persistent"));
const signerEd25519 = (pk: Buffer) => vec(sym("Ed25519"), xdr.ScVal.scvBytes(pk), neverExpires(), unlimited(), persistent());
const signerPolicy = (c: string, limits: xdr.ScVal) => vec(sym("Policy"), addr(c), neverExpires(), limits, persistent());
const signatures = (entries: [xdr.ScVal, xdr.ScVal][]) => vec(xdr.ScVal.scvMap(entries.map(([k, v]) => new xdr.ScMapEntry({ key: k, val: v }))));

const fundedSigner = async (kp: Keypair) => {
  const fb = await fetch(`${FRIENDBOT}/?addr=${kp.publicKey()}`);
  if (!fb.ok) throw new Error(`Friendbot ${fb.status}`);
  const sign: Signer = async (x, { networkPassphrase }) => { const t = TransactionBuilder.fromXDR(x, networkPassphrase); t.sign(kp); return t.toXDR(); };
  return sign;
};

function contractId(deployer: string, salt: Buffer): string {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
    networkId: Buffer.from(hash(Buffer.from(NET.passphrase))),
    contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({ address: new Address(deployer).toScAddress(), salt })),
  }));
  return StrKey.encodeContract(hash(preimage.toXDR()));
}

/**
 * Call a contract where `wallet` must authorize: simulate, fill the wallet's auth entries with `walletSig(payload)`,
 * simulate again so the footprint covers __check_auth, then the fee payer signs the envelope and sends it.
 */
async function callAsWallet(payer: Keypair, contract: string, fn: string, args: xdr.ScVal[], wallet: string, walletSig: (payload: Buffer) => xdr.ScVal): Promise<Receipt> {
  const s = server();
  const op = (auth: xdr.SorobanAuthorizationEntry[] = []) => Operation.invokeHostFunction({
    func: xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: fn, args })),
    auth,
  });
  const build = async (o: xdr.Operation) => new TransactionBuilder(await s.getAccount(payer.publicKey()), { fee: "1000000", networkPassphrase: NET.passphrase }).addOperation(o).setTimeout(120).build();
  const sim1 = await s.simulateTransaction(await build(op()));
  if (rpc.Api.isSimulationError(sim1)) throw new Error(`${fn}: ${sim1.error.slice(0, 300)}`);
  const until = sim1.latestLedger + 100;
  // authorizeEntry handles every credential shape (address and address v2); the wallet's signature is a custom ScVal.
  const auth = await Promise.all((sim1.result?.auth ?? []).map(async (e) => {
    const c = e.credentials;
    if (c.type === "sorobanCredentialsSourceAccount") return e;
    return authorizeEntry(e, async (_preimage, payload) => ({ signatureScVal: walletSig(Buffer.from(payload)) }), until, NET.passphrase);
  }));
  const tx2 = await build(op(auth));
  const sim2 = await s.simulateTransaction(tx2);
  if (rpc.Api.isSimulationError(sim2)) {
    // The wallet's policy error sits inside the auth failure; keep the diagnostic lines so the caller can see it.
    const why = (sim2.events ?? []).map((ev) => { const b = (ev.event.body as xdr.ContractEventBodyV0).v0; return `${b.topics.map((t) => JSON.stringify(scValToNative(t), big)).join(" ")} ${JSON.stringify(scValToNative(b.data), big)}`; }).filter((d) => d.startsWith('"error"')).join(" ; ");
    throw new Error(`${fn} with wallet auth: ${sim2.error.slice(0, 600)} ; ${why.slice(0, 800)}`);
  }
  const ready = rpc.assembleTransaction(tx2, sim2).build();
  ready.sign(payer);
  const sent = await s.sendTransaction(ready);
  if (sent.status === "ERROR") throw new Error(`${fn}: RPC refused`);
  return waitForTx({ hash: sent.hash, validUntil: Number(ready.timeBounds?.maxTime ?? 0) });
}

const ok = (step: string, r: Receipt) => {
  console.log(`  ${step}: ${r.status} ${r.explorer}`);
  if (r.status !== "confirmed") throw new Error(`${step}: ${r.error}`);
  return r.hash;
};

async function main() {
  const owner = Keypair.random(), keeper = Keypair.random();
  const ownerSign = await fundedSigner(owner);
  await fundedSigner(keeper);
  const ownerPk = Buffer.from(owner.rawPublicKey());
  const asOwner = (payload: Buffer) => signatures([[keyEd25519(ownerPk), vec(sym("Ed25519"), xdr.ScVal.scvBytes(Buffer.from(owner.sign(payload))))]]);
  console.log(`owner ${owner.publicKey()}, keeper ${keeper.publicKey()} (fresh, not saved)`);

  console.log("\n1. Deploy MoveGuard");
  const wasm = readFileSync("target/wasm32v1-none/release/move_guard.wasm");
  ok("upload", await executeOp(Operation.uploadContractWasm({ wasm }), owner.publicKey(), ownerSign));
  const route = struct([
    ["router", addr(deploy.router)], ["receiver", addr(deploy.receiver)], ["pool_a", addr(A)], ["pool_b", addr(B)],
    ["debt_asset", addr(USDC)], ["coll_asset", addr(XLM)],
  ]);
  const gSalt = randomBytes(32);
  const guard = contractId(owner.publicKey(), gSalt);
  const guardDeploy = ok("deploy", await executeOp(Operation.createCustomContract({ address: new Address(owner.publicKey()), wasmHash: createHash("sha256").update(wasm).digest(), salt: gSalt, constructorArgs: [route] }), owner.publicKey(), ownerSign));
  console.log(`  MoveGuard ${guard}`);

  console.log("\n2. Make a smart wallet (Passkey Kit wallet code, Ed25519 admin)");
  const wSalt = randomBytes(32);
  const wallet = contractId(owner.publicKey(), wSalt);
  ok("deploy wallet", await executeOp(Operation.createCustomContract({ address: new Address(owner.publicKey()), wasmHash: Buffer.from(WALLET_WASM, "hex"), salt: wSalt, constructorArgs: [signerEd25519(ownerPk), xdr.ScVal.scvVoid()] }), owner.publicKey(), ownerSign));
  console.log(`  wallet ${wallet}`);

  console.log("\n3. Owner sets it up");
  ok("send 300 XLM to the wallet", await executeCall(XLM, "transfer", [addr(owner.publicKey()), addr(wallet), nativeToScVal(300n * UNIT, { type: "i128" })], owner.publicKey(), ownerSign));
  const open = ok("open loan on pool A (200 XLM in, 5 USDC out)", await callAsWallet(owner, A, "submit", submitArgs(wallet, openPositionRequests(XLM, 200n * UNIT, { asset: USDC, amount: 5n * UNIT })), wallet, asOwner));
  const add = ok("add MoveGuard as a policy signer, limited to the move", await callAsWallet(owner, wallet, "add_signer", [signerPolicy(guard, limitedTo([deploy.router, A, B, XLM]))], wallet, asOwner));
  const rule = struct([["trigger_hf", nativeToScVal(5n * UNIT, { type: "i128" })], ["min_hf_after", nativeToScVal(11n * UNIT / 10n, { type: "i128" })], ["cooldown", nativeToScVal(86_400n, { type: "u64" })]]);
  const setRule = ok("set rule: move when health on A < 5.0, at least 1.1 after, once a day", await callAsWallet(owner, guard, "set_rule", [addr(wallet), rule], wallet, asOwner));
  const { value: trig } = await read<boolean>(guard, "triggered", addr(wallet));
  console.log(`  triggered now: ${trig}`);

  console.log("\n4. Keeper moves the loan. The owner signs nothing.");
  const before = await getPosition(A, wallet);
  const q = quoteFromPosition(before);
  if (typeof q === "string") throw new Error(q);
  const intent = withGuards({ borrower: wallet, source_pool: A, dest_pool: B, repay_cap: q.repay, withdraw_cap: q.withdraw, deposit: q.deposit }, before.ledger);
  const asPolicy = () => signatures([[keyPolicy(guard), vec(sym("Policy"))]]);
  const move = ok("SwitchRouter.migrate sent by the keeper", await callAsWallet(keeper, deploy.router, "migrate", [intentToScVal(intent)], wallet, asPolicy));
  for (const p of [A, B]) {
    const pos = await getPosition(p, wallet);
    console.log(`  ${p === A ? "pool A" : "pool B"}: ${pos.lines.map((l) => `${l.asset === XLM ? "XLM" : "USDC"} coll ${fmt(l.collateral, 7)} debt ${fmt(l.debt, 7)}`).join(", ") || "empty"}`);
  }

  console.log("\n5. Owner opens a new loan on pool A; the keeper tries to move it at once");
  ok("open another loan on pool A (50 XLM in, 1 USDC out)", await callAsWallet(owner, A, "submit", submitArgs(wallet, openPositionRequests(XLM, 50n * UNIT, { asset: USDC, amount: 1n * UNIT })), wallet, asOwner));
  const second = await getPosition(A, wallet);
  const q2 = quoteFromPosition(second);
  if (typeof q2 === "string") throw new Error(q2);
  // The wallet already owes USDC on pool B from step 4, so the cap on B's debt counts it.
  const onB = (await getPosition(B, wallet)).lines.find((l) => l.asset === USDC)?.debt ?? 0n;
  const again = withGuards({ borrower: wallet, source_pool: A, dest_pool: B, repay_cap: q2.repay, withdraw_cap: q2.withdraw, deposit: q2.deposit }, second.ledger, { maxDestDebt: onB + q2.repay + 10n });
  let refused = "";
  try { await callAsWallet(keeper, deploy.router, "migrate", [intentToScVal(again)], wallet, asPolicy); } catch (e) { refused = (e as Error).message; }
  // The wallet's __check_auth fails with MoveGuard's contract error 7 (Cooldown) inside the auth failure.
  const cooldown = refused.split(" ; ").some((d) => d.includes('"contract call failed","policy__"') && d.includes('{"type":"contract","code":7}'));
  console.log(`  refused by MoveGuard cooldown (#7): ${cooldown}`);
  if (!cooldown) throw new Error(`expected the cooldown refusal, got: ${refused.slice(0, 300) || "a move"}`);

  console.log(JSON.stringify({ moveGuard: { contract: guard, deployTx: guardDeploy, wallet, owner: owner.publicKey(), keeper: keeper.publicKey(), proofs: { openLoan: open, addPolicy: add, setRule, keeperMove: move } } }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
