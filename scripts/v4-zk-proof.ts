// Testnet proofs for PrivateCreditVault (V4). Spends go through the real /api/relay route of a running web app.
//   npx tsx scripts/v4-zk-proof.ts p1        deploy the vault on Pool B2, deposit XLM, commit the card set  (then build and start the web app)
//   npx tsx scripts/v4-zk-proof.ts p2|p3     gasless private spend #1, chained spend #2
//   npx tsx scripts/v4-zk-proof.ts p4        refusals at zero gas, then real on-chain reverts (#4 and #1)
//   npx tsx scripts/v4-zk-proof.ts p5        sponsor revokes the card; its next spend is refused and reverts (#2)
//   npx tsx scripts/v4-zk-proof.ts repay     direct vault.repay
// Keys are stellar-cli Testnet identities (sponsor sw-payer, relayer sw-relayer, merchant sw-merchant); secrets are never printed.
// Card secrets and spend state for this demo are kept outside the repository (D:\tools\switch-v4-demo.json).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Address, Asset, Contract, Keypair, Operation, TransactionBuilder, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { readRisk, tokenBalance } from "../sdk/credit";
import { NET, addr, fmt, read, server } from "../sdk/positions";
import { i128, scStruct, u256, zkSpendArgs, type RelayPayload } from "../sdk/private";
import { executeOp, waitForTx } from "../sdk/tx";
import { ACTIVE_DEPTH, MerkleTree, ZK_ERRORS, buildSpend, cardLeaf, frBytes, loadStateTree, prove, randomField, sorobanProof, type Card } from "../sdk/zk";

const mode = process.argv[2];
const RELAY = process.env.RELAY_URL ?? "http://localhost:3100";
const STATE = process.env.V4_STATE ?? "D:/tools/switch-v4-demo.json";
const CONFIG = "apps/cli/testnet.json";
const HORIZON = "https://horizon-testnet.stellar.org";
const USDC1 = 10_000_000n;

const deploy = JSON.parse(readFileSync(CONFIG, "utf8"));
const pool: string = deploy.pools.B, { USDC, XLM } = deploy.assets;
const cli = (...a: string[]) => execFileSync("D:/tools/stellar/stellar.exe", a, { env: { ...process.env, STELLAR_CONFIG_HOME: "D:\\tools\\stellar-config" } }).toString().trim();
const key = (name: string) => Keypair.fromSecret(cli("keys", "secret", name));
const sponsor = key("sw-payer"), relayer = key("sw-relayer"), merchant = cli("keys", "address", "sw-merchant");
const signer = (kp: Keypair) => async (x: string) => { const t = TransactionBuilder.fromXDR(x, NET.passphrase); t.sign(kp); return t.toXDR(); };
const ERRORS = Object.fromEntries(Object.entries(ZK_ERRORS).map(([k, v]) => [k, `${v.name}: ${v.message}`]));
const hex = (v: bigint) => Buffer.from(frBytes(v)).toString("hex");
const link = (h: string) => NET.explorer + h;

interface CardState { secret: string; limit: string; expiryLedger: number; slot: number; spent?: string; salt?: string; index?: number; pending?: { spent: string; salt: string; commit: string } }
interface Demo { cards: { A: CardState; B: CardState }; spender: string; revoked: string[]; replay?: { payload: RelayPayload; sorobanData: string } }
const loadDemo = (): Demo => JSON.parse(readFileSync(STATE, "utf8"));
const saveDemo = (d: Demo) => writeFileSync(STATE, JSON.stringify(d, null, 2));
const card = (c: CardState): Card => ({ secret: BigInt(c.secret), limit: BigInt(c.limit), expiryLedger: c.expiryLedger, slot: c.slot });
function activeTree(d: Demo): MerkleTree {
  const t = new MerkleTree(ACTIVE_DEPTH);
  for (const [name, c] of Object.entries(d.cards)) if (!d.revoked.includes(name)) t.set(c.slot, cardLeaf(card(c)));
  return t;
}
function saveConfig(patch: (p: any) => void) {
  const all = JSON.parse(readFileSync(CONFIG, "utf8"));
  all.private ??= { proofs: {} };
  patch(all.private);
  writeFileSync(CONFIG, JSON.stringify(all, null, 2) + "\n");
}
const record = (name: string, hash: string) => saveConfig((p) => { p.proofs[name] = hash; });
const vaultId = (): string => { const v = JSON.parse(readFileSync(CONFIG, "utf8")).private?.vault; if (!v) throw new Error("run p1 first"); return v; };

/** Sign, submit and wait for one ordinary (authorised) transaction. */
async function send(label: string, op: xdr.Operation, kp: Keypair) {
  const r = await executeOp(op, kp.publicKey(), signer(kp), undefined, undefined, undefined, ERRORS);
  console.log(`${label}: ${r.status} ${link(r.hash)}`);
  if (r.status !== "confirmed") throw new Error(`${label} failed: ${r.error}`);
  return { ...r, result: (await server().getTransaction(r.hash)) as rpc.Api.GetSuccessfulTransactionResponse };
}
const call = (contract: string, fn: string, ...args: xdr.ScVal[]) => new Contract(contract).call(fn, ...args);

async function snapshot() {
  const vault = vaultId(), risk = await readRisk(pool, vault);
  return {
    debt: risk.lines.find((l) => l.asset === USDC)?.debt ?? 0n, coll: risk.lines.find((l) => l.asset === XLM)?.collateral ?? 0n, hf: risk.health.hf,
    vaultUsdc: await tokenBalance(USDC, vault), merchant: await tokenBalance(USDC, merchant), leaves: (await read<number>(vault, "leaf_count")).value,
  };
}
type Snap = Awaited<ReturnType<typeof snapshot>>;
const show = (t: string, s: Snap) => console.log(`${t}: debt ${fmt(s.debt, 7)} USDC | collateral ${fmt(s.coll, 7)} XLM | HF ${s.hf === null ? "none" : fmt(s.hf, 7)} | vault USDC ${fmt(s.vaultUsdc, 7)} | merchant ${fmt(s.merchant, 7)} | leaves ${s.leaves}`);
function unchanged(before: Snap, after: Snap) {
  const interest = after.debt - before.debt; // Blend accrues interest every ledger
  const same = interest >= 0n && interest < 10_000n && before.coll === after.coll && before.merchant === after.merchant && before.vaultUsdc === after.vaultUsdc && before.leaves === after.leaves;
  console.log(`collateral, merchant, vault USDC and tree unchanged, debt only accrued interest (${interest} stroops): ${same}`);
  if (!same) throw new Error("state changed");
}
const xlmOf = async (a: string) => (await (await fetch(`${HORIZON}/accounts/${a}`)).json()).balances.find((b: any) => b.asset_type === "native").balance as string;

/** A proof for `amount` from card A's current state, on the state tree read back from the vault. */
async function makeSpend(amount: bigint, opts: { newSalt?: bigint } = {}) {
  const d = loadDemo(), c = d.cards.A, vault = vaultId();
  const stateTree = await loadStateTree(vault);
  const onChain = (await read<bigint>(vault, "get_state_root")).value;
  if (stateTree.root() !== BigInt(onChain)) throw new Error("rebuilt state tree does not match the vault's root");
  const ledger = (await server().getLatestLedger()).sequence, bound = ledger + 720, maxFinalDebt = 200n * USDC1;
  const memo = Buffer.from(`switch v4 testnet demo ${ledger}`);
  const memoHash = createHash("sha256").update(memo).digest();
  const state = c.index === undefined ? undefined : { spent: BigInt(c.spent!), salt: BigInt(c.salt!), index: c.index };
  const s = buildSpend({ card: card(c), activeTree: activeTree(d), stateTree, state, amount, recipient: merchant, vault, networkPassphrase: NET.passphrase, memoHash, maxFinalDebt, minLedgerBound: bound, newSalt: opts.newSalt ?? randomField() });
  const started = performance.now();
  const { proof, publicSignals: p } = await prove(s.input, { wasm: "zk/build/private_spend.wasm", zkey: "zk/build/private_spend.zkey" });
  const ms = Math.round(performance.now() - started);
  const payload: RelayPayload = {
    vaultId: vault, proof: sorobanProof(proof), recipient: merchant, maxFinalDebt: maxFinalDebt.toString(), txExpiry: bound,
    memoHash: memoHash.toString("hex"), encryptedMemo: memo.toString("base64"),
    publicInputs: { active_cards_root: hex(p[0]), state_root: hex(p[1]), nullifier: hex(p[2]), new_state_commit: hex(p[3]), amount: p[4].toString(), min_ledger_bound: Number(p[5]), recipient_hash: hex(p[6]), vault_context_hash: hex(p[7]) },
  };
  return { payload, next: s.next, ms };
}

async function relay(payload: RelayPayload) {
  const res = await fetch(`${RELAY}/api/relay`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  return { status: res.status, body: await res.json() };
}

/** The relayer must refuse with this code and pay nothing. */
async function refused(label: string, payload: RelayPayload, code: number) {
  const before = await xlmOf(relayer.publicKey());
  const r = await relay(payload);
  const after = await xlmOf(relayer.publicKey());
  console.log(`relay refuses ${label}: HTTP ${r.status} #${r.body.error?.code} ${r.body.error?.name} | relayer XLM ${before} -> ${after}`);
  if (r.status !== 422 || r.body.error?.code !== code || before !== after) throw new Error(`expected a free refusal #${code}, got ${JSON.stringify(r.body)}`);
}

const zkOp = (p: RelayPayload) => call(p.vaultId, "zk_spend", ...zkSpendArgs(p));
/** Resource footprint of a spend that is valid right now, so that a later, invalid version can still be put on chain. */
async function footprint(p: RelayPayload): Promise<string> {
  const tx = new TransactionBuilder(await server().getAccount(relayer.publicKey()), { fee: "100000", networkPassphrase: NET.passphrase }).addOperation(zkOp(p)).setTimeout(120).build();
  const sim = await server().simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`reference spend does not simulate: ${sim.error.split("\n")[0]}`);
  return sim.transactionData.build().toXDR("base64");
}
/** Skip simulation and force the call into a ledger, where the contract itself must reject it. */
async function forced(name: string, label: string, p: RelayPayload, sorobanData: string, code: number) {
  const before = await snapshot();
  const tx = new TransactionBuilder(await server().getAccount(relayer.publicKey()), { fee: "100000", networkPassphrase: NET.passphrase, sorobanData: xdr.SorobanTransactionData.fromXDR(sorobanData, "base64") })
    .addOperation(zkOp(p)).setTimeout(120).build();
  tx.sign(relayer);
  const sent = await server().sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error(`${label}: RPC refused the transaction`);
  const r = await waitForTx({ hash: sent.hash, validUntil: Number(tx.timeBounds?.maxTime ?? 0) }, undefined, ERRORS);
  console.log(`${label}: ${r.status} ${link(sent.hash)}\n  ${r.error ?? ""}`);
  if (r.status !== "reverted" || !r.error?.startsWith(ZK_ERRORS[code].name)) throw new Error(`expected an on-chain revert with #${code}`);
  unchanged(before, await snapshot());
  record(name, sent.hash);
}

/** What the confirmed transaction really cost. */
async function cost(hash: string) {
  const got = (await server().getTransaction(hash)) as rpc.Api.GetSuccessfulTransactionResponse;
  const metrics: Record<string, string> = {};
  for (const e of rpc.inspectDiagnosticEvents(got)) {
    const topics = e.topics as unknown[];
    if (String(topics[0]) === "core_metrics") metrics[String(topics[1])] = String(e.data);
  }
  const h = await (await fetch(`${HORIZON}/transactions/${hash}`)).json();
  console.log(`cost on Testnet: cpu_insn ${metrics.cpu_insn ?? "n/a"} | mem_byte ${metrics.mem_byte ?? "n/a"} | read_entry ${metrics.read_entry ?? "n/a"} write_entry ${metrics.write_entry ?? "n/a"} | ledger_write_byte ${metrics.ledger_write_byte ?? "n/a"} | fee charged ${h.fee_charged} stroops`);
  console.log(`transaction source ${h.source_account} | fee account ${h.fee_account} | signatures ${h.signatures.length}`);
}

async function spend(label: string, proofName: string, amount: bigint, keepReplay: boolean) {
  const d = loadDemo();
  const acct = await fetch(`${HORIZON}/accounts/${d.spender}`);
  const positions = (await read<{ collateral: object; liabilities: object; supply: object }>(pool, "get_positions", addr(d.spender))).value;
  console.log(`spender ${d.spender}: account on ledger ${acct.status === 404 ? "does not exist (0 XLM, no USDC trustline so 0 USDC)" : "EXISTS"} | Blend collateral entries ${Object.keys(positions.collateral).length}`);
  if (acct.status !== 404) throw new Error("the spender must not have an account");
  const before = await snapshot();
  show("before", before);
  const m = await makeSpend(amount);
  console.log(`proved ${fmt(amount, 7)} USDC in ${m.ms} ms; spender holds only the card secret`);
  if (keepReplay) saveDemo({ ...loadDemo(), replay: { payload: m.payload, sorobanData: await footprint(m.payload) } });
  const pending = loadDemo();
  pending.cards.A.pending = { spent: m.next.spent.toString(), salt: m.next.salt.toString(), commit: m.next.commit.toString() };
  saveDemo(pending);
  const r = await relay(m.payload);
  if (r.status !== 200) throw new Error(`relay: HTTP ${r.status} ${JSON.stringify(r.body)}`);
  console.log(`${label}: ${r.body.status} ledger ${r.body.ledger} ${link(r.body.hash)}`);
  const index = (await loadStateTree(vaultId()));
  const after = await snapshot();
  const slot = after.leaves - 1;
  if (index.get(slot) !== m.next.commit) throw new Error("the new commitment is not the last leaf");
  const done = loadDemo();
  Object.assign(done.cards.A, { spent: m.next.spent.toString(), salt: m.next.salt.toString(), index: slot, pending: undefined });
  saveDemo(done);
  show("after ", after);
  console.log(`merchant +${fmt(after.merchant - before.merchant, 7)} USDC | vault USDC ${fmt(after.vaultUsdc, 7)} | card A spent ${fmt(m.next.spent, 7)} of ${fmt(BigInt(done.cards.A.limit), 7)}`);
  await cost(r.body.hash);
  record(proofName, r.body.hash);
}

async function p1() {
  if (JSON.parse(readFileSync(CONFIG, "utf8")).private?.vault) throw new Error("a V4 vault is already recorded in testnet.json");
  const wasm = readFileSync("target/wasm32v1-none/release/private_credit_vault.wasm");
  const wasmHash = createHash("sha256").update(wasm).digest();
  console.log(`wasm ${wasm.length} bytes sha256 ${wasmHash.toString("hex")}`);
  const up = await send("upload wasm", Operation.uploadContractWasm({ wasm }), sponsor);
  const vk = JSON.parse(readFileSync("zk/build/vk.soroban.json", "utf8"));
  const bytes = (h: string) => xdr.ScVal.scvBytes(Buffer.from(h, "hex"));
  const u64 = (v: number) => nativeToScVal(v, { type: "u64" });
  const settings = { maxOracleAge: 1800, maxDeviationBps: 100, vaultMinStressHf: "13000000", shockBps: "2000" };
  const config = scStruct({
    sponsor: addr(sponsor.publicKey()), pool: addr(pool), debt_asset: addr(USDC), coll_asset: addr(XLM), ref_oracle: addr(deploy.oracle.adapter),
    max_oracle_age: u64(settings.maxOracleAge), max_deviation_bps: i128(BigInt(settings.maxDeviationBps)), vault_min_stress_hf: i128(BigInt(settings.vaultMinStressHf)), shock_bps: i128(BigInt(settings.shockBps)),
  });
  const verifyingKey = scStruct({ alpha: bytes(vk.alpha), beta: bytes(vk.beta), gamma: bytes(vk.gamma), delta: bytes(vk.delta), ic: xdr.ScVal.scvVec(vk.ic.map(bytes)) });
  const created = await send("deploy vault", Operation.createCustomContract({ address: new Address(sponsor.publicKey()), wasmHash, constructorArgs: [config, verifyingKey] }), sponsor);
  const vault = Address.fromScVal(created.result.returnValue!).toString();
  console.log(`vault ${vault}`);
  saveConfig((p) => Object.assign(p, { wasmHash: wasmHash.toString("hex"), pool: "B", vault, sponsor: sponsor.publicKey(), relayer: relayer.publicKey(), merchant, ...settings, uploadTx: up.hash, deployTx: created.hash }));

  const dep = await send("deposit 1200 XLM collateral", call(vault, "deposit_collateral", i128(1_200n * USDC1)), sponsor);
  record("deposit", dep.hash);
  const ledger = (await server().getLatestLedger()).sequence;
  const newCard = (limit: bigint, slot: number): CardState => ({ secret: randomField().toString(), limit: limit.toString(), expiryLedger: ledger + 500_000, slot });
  const d: Demo = { cards: { A: newCard(100n * USDC1, 1), B: newCard(20n * USDC1, 2) }, spender: Keypair.random().publicKey(), revoked: [] };
  saveDemo(d);
  const root = await send("commit active_cards_root", call(vault, "set_active_cards_root", u256(activeTree(d).root())), sponsor);
  record("cardsRoot", root.hash);
  show("vault", await snapshot());
}

async function p4() {
  const d = loadDemo();
  if (!d.replay) throw new Error("run p3 first");
  const spent = d.replay.payload; // the spend #2 that has already happened
  await refused("a replayed spend", spent, 4);
  const fresh = (await makeSpend(1n * USDC1)).payload;
  const tampered = { ...fresh, publicInputs: { ...fresh.publicInputs, amount: (10n * USDC1).toString() } };
  await refused("a tampered amount", tampered, 1);
  const r = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001n;
  const alias = (BigInt("0x" + spent.publicInputs.nullifier) + r).toString(16).padStart(64, "0");
  await refused("nullifier + r", { ...spent, publicInputs: { ...spent.publicInputs, nullifier: alias } }, 13);
  await refused("a changed debt cap", { ...fresh, maxFinalDebt: (500n * USDC1).toString() }, 16);
  await refused("a spend past the stress floor", (await makeSpend(55n * USDC1)).payload, 10);
  await forced("replayRevert", "P4a on-chain replay (#4)", spent, d.replay.sorobanData, 4);
  await forced("tamperedRevert", "P4b on-chain tampered amount (#1)", tampered, await footprint(fresh), 1);
}

async function p5() {
  const vault = vaultId(), m = await makeSpend(3n * USDC1);
  const data = await footprint(m.payload); // valid right now
  const d = loadDemo();
  d.revoked = ["A"];
  const rv = await send("sponsor revokes card A (new active_cards_root)", call(vault, "set_active_cards_root", u256(activeTree(d).root())), sponsor);
  console.log(`  ledger ${rv.ledger}`);
  saveDemo(d);
  record("revoke", rv.hash);
  await refused("the revoked card", m.payload, 2);
  await forced("revokedRevert", "P5 revoked card's spend on chain (#2)", m.payload, data, 2);
}

async function repay() {
  const vault = vaultId(), amount = 8n * USDC1;
  const code = deploy.assets.USDC as string; // the pools' test USDC is a classic asset; its issuer is our test key
  if (code !== new Asset("USDC", cli("keys", "address", "sw-issuer")).contractId(NET.passphrase)) throw new Error("sw-issuer is not this USDC's issuer");
  if ((await tokenBalance(USDC, sponsor.publicKey())) < amount) { // a classic payment: no Soroban simulation
    const issuer = key("sw-issuer");
    const tx = new TransactionBuilder(await server().getAccount(issuer.publicKey()), { fee: "100000", networkPassphrase: NET.passphrase })
      .addOperation(Operation.payment({ destination: sponsor.publicKey(), asset: new Asset("USDC", issuer.publicKey()), amount: "8" })).setTimeout(120).build();
    tx.sign(issuer);
    const sent = await server().sendTransaction(tx);
    const r = await waitForTx({ hash: sent.hash, validUntil: Number(tx.timeBounds?.maxTime ?? 0) });
    console.log(`test USDC to sponsor: ${r.status} ${link(sent.hash)}`);
    if (r.status !== "confirmed") throw new Error("could not fund the sponsor with test USDC");
  }
  const before = await snapshot();
  show("before", before);
  const r = await send(`repay ${fmt(amount, 7)} USDC`, call(vault, "repay", addr(sponsor.publicKey()), i128(amount)), sponsor);
  const after = await snapshot();
  show("after ", after);
  console.log(`debt ${fmt(before.debt, 7)} -> ${fmt(after.debt, 7)} | HF ${fmt(before.hf!, 7)} -> ${fmt(after.hf!, 7)}`);
  if (!(after.debt < before.debt && after.hf! > before.hf!)) throw new Error("repay did not improve the vault");
  record("repay", r.hash);
}

if (!existsSync(STATE) && mode !== "p1") throw new Error("run p1 first");
if (mode === "p1") await p1();
else if (mode === "p2") await spend("V4-P2 gasless private spend #1", "spend1", 5n * USDC1, false);
else if (mode === "p3") await spend("V4-P3 chained variable spend #2", "spend2", 7n * USDC1, true);
else if (mode === "p4") await p4();
else if (mode === "p5") await p5();
else if (mode === "repay") await repay();
else throw new Error("usage: v4-zk-proof.ts p1 | p2 | p3 | p4 | p5 | repay");
process.exit(0);
