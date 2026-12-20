// Testnet proof for StreamingCreditVault (V5). Signs with stellar-cli test keys: the secret never leaves this process and is never printed.
//   npx tsx scripts/streaming-proof.ts <vault>
// deposit -> create stream (half vested) -> partial draw -> over-vested draw sent on chain (reverts #4)
// -> soft termination (earned stays, vesting stops) -> payday repay. Sponsor sw-lender, employee sw-delegate (zero collateral), shop sw-merchant.
import { execFileSync } from "node:child_process";
import { Contract, Keypair, Operation, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import deploy from "../apps/cli/testnet.json" with { type: "json" };
import { readRisk, tokenBalance } from "../sdk/credit";
import { NET, fmt, parseUnits, server } from "../sdk/positions";
import {
  STREAM_ERRORS, createStreamCall, drawCall, drawInput, readStreamQuote, streamDepositCall, streamRepayCall, terminateStreamCall, type StreamCall,
} from "../sdk/streaming";
import { TX_TIMEOUT_SEC, executeCall, waitForTx } from "../sdk/tx";

const vault = process.argv[2];
if (!vault) throw new Error("usage: streaming-proof.ts <vault>");
const env = { ...process.env, STELLAR_CONFIG_HOME: "D:\\tools\\stellar-config" };
const key = (name: string) => Keypair.fromSecret(execFileSync("D:/tools/stellar/stellar.exe", ["keys", "secret", name], { env }).toString().trim());
const sponsor = key("sw-lender"), employee = key("sw-delegate");
const shop = execFileSync("D:/tools/stellar/stellar.exe", ["keys", "address", "sw-merchant"], { env }).toString().trim();
const signer = (kp: Keypair) => async (x: string) => { const t = TransactionBuilder.fromXDR(x, NET.passphrase); t.sign(kp); return t.toXDR(); };
const pool = deploy.pools.B, { USDC, XLM } = deploy.assets;
const proofs: Record<string, string> = {};

async function send(name: string, c: StreamCall, kp: Keypair) {
  const r = await executeCall(c.contract, c.fn, c.args, kp.publicKey(), signer(kp), () => {}, undefined, undefined, STREAM_ERRORS);
  console.log(`${name}: ${r.status} ${r.hash} ledger ${r.ledger} ${r.error ?? ""}`);
  if (r.status !== "confirmed") throw new Error(`${name} failed`);
  proofs[name] = r.hash;
}
const state = async () => {
  const [rk, q, shopUsdc, vaultUsdc] = await Promise.all([readRisk(pool, vault), readStreamQuote(vault, employee.publicKey()), tokenBalance(USDC, shop), tokenBalance(USDC, vault)]);
  return { debt: rk.lines.find((l) => l.asset === USDC)?.debt ?? 0n, coll: rk.lines.find((l) => l.asset === XLM)?.collateral ?? 0n, hf: rk.health.hf, q, shopUsdc, vaultUsdc };
};
const show = (t: string, s: Awaited<ReturnType<typeof state>>) => console.log(
  `  ${t}: debt ${fmt(s.debt, 7)} | collateral ${fmt(s.coll, 7)} XLM | HF ${s.hf === null ? "none" : fmt(s.hf, 7)} | vault USDC ${fmt(s.vaultUsdc, 7)} | shop ${fmt(s.shopUsdc, 7)} | vested ${fmt(s.q.vestedNow, 7)} drawn ${fmt(s.q.line.drawn, 7)} available ${fmt(s.q.availableNow, 7)} | vault can still borrow ${fmt(s.q.vaultSafeCapacity, 7)}`);

const usdc = (s: string) => parseUnits(s, 7)!;
await send("deposit", streamDepositCall(vault, usdc("2000")), sponsor);
const now = (await server().getLatestLedger()).sequence;
await send("createStream", createStreamCall(vault, employee.publicKey(), { allocation: usdc("40"), start: now - 1000, cliff: now - 1000, end: now + 1000 }), sponsor);
let s0 = await state();
show("after create", s0);

await send("draw", drawCall(vault, await drawInput(vault, employee.publicKey(), shop, usdc("5"), "V5 streaming proof draw")), employee);
let s1 = await state();
show("after draw  ", s1);
console.log(`  shop received ${fmt(s1.shopUsdc - s0.shopUsdc, 7)} USDC, vault holds ${fmt(s1.vaultUsdc, 7)}`);

{ // over-vested draw, sent on chain: simulate a valid draw, then submit the same call with a larger amount
  const s = server();
  const good = drawCall(vault, await drawInput(vault, employee.publicKey(), shop, usdc("1"), "V5 over-vested"));
  const over = (await readStreamQuote(vault, employee.publicKey())).availableNow + usdc("10");
  const bad = drawCall(vault, { ...(await drawInput(vault, employee.publicKey(), shop, over, "V5 over-vested")) });
  const build = async (c: StreamCall) => new TransactionBuilder(await s.getAccount(employee.publicKey()), { fee: "100000", networkPassphrase: NET.passphrase })
    .addOperation(new Contract(vault).call(c.fn, ...c.args)).setTimeout(TX_TIMEOUT_SEC).build();
  const sim = await s.simulateTransaction(await build(good));
  if (rpc.Api.isSimulationError(sim)) throw new Error(`reference draw does not simulate: ${sim.error}`);
  const refused = await s.simulateTransaction(await build(bad));
  console.log(`over-vested ${fmt(over, 7)} USDC, simulation says: ${rpc.Api.isSimulationError(refused) ? refused.error.split("\n")[0] : "OK?!"}`);
  const func = (TransactionBuilder.fromXDR((await build(bad)).toXDR(), NET.passphrase) as unknown as { operations: { func: xdr.HostFunction }[] }).operations[0].func;
  const ic = (func as unknown as { invokeContract: xdr.InvokeContractArgs }).invokeContract;
  const auth = (sim.result?.auth ?? []).map((e) => new xdr.SorobanAuthorizationEntry({ credentials: e.credentials, rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(ic), subInvocations: e.rootInvocation.subInvocations }) }));
  const before = await state();
  const tx = new TransactionBuilder(await s.getAccount(employee.publicKey()), { fee: "100000", networkPassphrase: NET.passphrase, sorobanData: sim.transactionData.build() })
    .addOperation(Operation.invokeHostFunction({ func, auth })).setTimeout(TX_TIMEOUT_SEC).build();
  tx.sign(employee);
  const sent = await s.sendTransaction(tx);
  const r = sent.status === "ERROR" ? { status: "rejected by RPC", error: "" } : await waitForTx({ hash: sent.hash, validUntil: Number(tx.timeBounds?.maxTime ?? 0) }, undefined, STREAM_ERRORS);
  console.log(`overVested: ${r.status} ${sent.hash} ${r.error ?? ""}`);
  proofs.overVestedRevert = sent.hash;
  const after = await state();
  console.log(`  drawn and shop unchanged: ${before.q.line.drawn === after.q.line.drawn && before.shopUsdc === after.shopUsdc}`);
}

await send("softTerminate", terminateStreamCall(vault, employee.publicKey(), true), sponsor);
const t1 = await state();
show("terminated  ", t1);
await new Promise((r) => setTimeout(r, 15_000));
const t2 = await state();
console.log(`  15s later vested is still ${fmt(t2.q.vestedNow, 7)} (frozen: ${t1.q.vestedNow === t2.q.vestedNow && t2.q.line.frozen_cap === t2.q.vestedNow})`);

const owed = (await state()).debt;
await send("repay", streamRepayCall(vault, sponsor.publicKey(), owed + usdc("0.1")), sponsor);
show("after repay ", await state());
console.log(JSON.stringify(proofs));
process.exit(0);
