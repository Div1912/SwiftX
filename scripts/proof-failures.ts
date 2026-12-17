// Public Testnet proof: send migrations that MUST revert on chain, so each guard has a real failed tx hash.
// Each variant is simulated as a valid migration first (to get the footprint and resources), then sent with one
// intent field changed, so the router's own check rejects it on chain. Nothing moves; only the network fee is spent.
// Usage: npx tsx scripts/proof-failures.ts <stellar-cli key name of a test borrower with a position on pool A>
import { execFileSync } from "node:child_process";
import { Contract, Keypair, Operation, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import deploy from "../apps/cli/testnet.json" with { type: "json" };
import { NET, getPosition, server } from "../sdk/positions";
import { quoteFromPosition } from "../sdk/risk";
import { TX_TIMEOUT_SEC, intentToScVal, waitForTx, withGuards, type MigrationIntent } from "../sdk/tx";

const keyName = process.argv[2];
if (!keyName) throw new Error("usage: proof-failures.ts <key name>");
const env = { ...process.env, STELLAR_CONFIG_HOME: "D:\\tools\\stellar-config" };
const kp = Keypair.fromSecret(execFileSync("D:/tools/stellar/stellar.exe", ["keys", "secret", keyName], { env }).toString().trim());
const W = kp.publicKey();

async function baseIntent(): Promise<MigrationIntent> {
  const a = await getPosition(deploy.pools.A, W);
  const q = quoteFromPosition(a);
  if (typeof q === "string") throw new Error(q);
  return withGuards({ borrower: W, source_pool: deploy.pools.A, dest_pool: deploy.pools.B, repay_cap: q.repay, withdraw_cap: q.withdraw, deposit: q.deposit }, a.ledger, { minHf: 1_1000000n });
}

/** Simulate `good`, then send the same tx with the migrate argument replaced by `bad` (auth rewritten to match). */
async function sendVariant(good: MigrationIntent, bad: MigrationIntent) {
  const s = server();
  const acc = await s.getAccount(W);
  const build = (i: MigrationIntent) => new TransactionBuilder(acc, { fee: "100000", networkPassphrase: NET.passphrase })
    .addOperation(new Contract(deploy.router).call("migrate", intentToScVal(i))).setTimeout(TX_TIMEOUT_SEC).build();
  const sim = await s.simulateTransaction(build(good));
  if (rpc.Api.isSimulationError(sim)) throw new Error(`good intent does not simulate: ${sim.error}`);
  const func = (TransactionBuilder.fromXDR(build(bad).toXDR(), NET.passphrase) as unknown as { operations: { func: xdr.HostFunction }[] }).operations[0].func;
  const ic = (func as unknown as { invokeContract: xdr.InvokeContractArgs }).invokeContract;
  const auth = (sim.result?.auth ?? []).map((e) => new xdr.SorobanAuthorizationEntry({
    credentials: e.credentials,
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(ic),
      subInvocations: e.rootInvocation.subInvocations,
    }),
  }));
  const tx = new TransactionBuilder(await s.getAccount(W), { fee: "100000", networkPassphrase: NET.passphrase, sorobanData: sim.transactionData.build() })
    .addOperation(Operation.invokeHostFunction({ func, auth })).setTimeout(TX_TIMEOUT_SEC).build();
  tx.sign(kp);
  const sent = await s.sendTransaction(tx);
  if (sent.status === "ERROR") return { hash: sent.hash, status: "rejected by RPC", error: JSON.stringify(sent.errorResult, (_, v) => (typeof v === "bigint" ? v.toString() : v)).slice(0, 400) };
  const r = await waitForTx({ hash: sent.hash, validUntil: Number(tx.timeBounds?.maxTime ?? 0) });
  return { hash: sent.hash, status: r.status, error: r.error ?? "" };
}

const g = await baseIntent();
const cases: [string, MigrationIntent][] = [
  ["HfTooLow (#7): min_hf 5.0", { ...g, min_hf: 5_0000000n }],
  ["DestDebtTooHigh (#8): max_dest_debt 1 stroop", { ...g, max_dest_debt: 1n }],
  ["Expired (#6): expiry_ledger in the past", { ...g, expiry_ledger: g.expiry_ledger - 200 }],
];
for (const [name, bad] of cases) {
  const r = await sendVariant(g, bad);
  console.log(`${name}\n  ${r.status} ${r.hash}\n  ${r.error}`);
}
