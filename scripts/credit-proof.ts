// Testnet proof for CreditPayRouter. Signs with a stellar-cli test key (the secret never leaves this process).
//   npx tsx scripts/credit-proof.ts <payer key> <recipient G-address> A|B pay <payment USDC>
//   npx tsx scripts/credit-proof.ts <payer key> <recipient G-address> A|B rollback <payment USDC>
//   ... repay <target HF>   Cashflow Shield: suggested repayment toward that HF, signed as a standard Blend Repay
//   ... migrate 0            move the position A -> B with the (unchanged) SwitchRouter, to prove a credit-opened position still migrates
// pay: quote -> borrow_and_pay -> receipt. rollback: simulate a valid payment, then send it with one guard changed so the router
// rejects it AFTER the borrow and the transfer ran: the failed tx proves the whole payment rolls back (only the fee is spent).
import { execFileSync } from "node:child_process";
import { Contract, Keypair, Operation, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import deploy from "../apps/cli/testnet.json" with { type: "json" };
import { CREDIT_EXPIRY_LEDGERS, DEFAULT_STRESS, creditPayToScVal, quotePay, quoteRepay, readMarket, readRisk, repayRequests, submitArgs, tokenBalance, type CreditPayIntent } from "../sdk/credit";
import { getPosition } from "../sdk/positions";
import { quoteFromPosition } from "../sdk/risk";
import { executeMigrate, withGuards } from "../sdk/tx";
import { NET, fmt, parseUnits, server } from "../sdk/positions";
import { CREDIT_ERRORS, TX_TIMEOUT_SEC, executeCall, waitForTx } from "../sdk/tx";

const [keyName, recipient, poolLetter, mode, amountText] = process.argv.slice(2);
if (!keyName || !recipient || !(poolLetter in deploy.pools) || !mode || !amountText) throw new Error("usage: credit-proof.ts <key> <recipient> A|B pay|rollback <usdc>");
const env = { ...process.env, STELLAR_CONFIG_HOME: "D:\\tools\\stellar-config" };
const kp = Keypair.fromSecret(execFileSync("D:/tools/stellar/stellar.exe", ["keys", "secret", keyName], { env }).toString().trim());
const W = kp.publicKey();
const pool = deploy.pools[poolLetter as "A" | "B"];
const router = deploy.credit.routers[poolLetter as "A" | "B"];
const { USDC, XLM } = deploy.assets;
const sign = async (x: string) => { const t = TransactionBuilder.fromXDR(x, NET.passphrase); t.sign(kp); return t.toXDR(); };

if (mode === "repay") {
  const rk = await readRisk(pool, W);
  const line = rk.lines.find((l) => l.asset === USDC && l.debt > 0n);
  if (!line) throw new Error("no USDC debt on this pool");
  const cash = await tokenBalance(USDC, W);
  const q = quoteRepay({ debt: line.debt, decimals: line.decimals, price: line.price, lFactor: line.lFactor, C: rk.health.C, targetHf: parseUnits(amountText, 7)!, spendable: cash });
  console.log(`debt ${fmt(line.debt, 7)} | wallet ${fmt(cash, 7)} | suggested repay ${fmt(q.repay, 7)} (needed ${fmt(q.needed, 7)}) -> HF ${q.newHf === null ? "none" : fmt(q.newHf, 7)} | reaches target ${q.reachesTarget}`);
  if (q.repay <= 0n) throw new Error("nothing to repay");
  const r = await executeCall(pool, "submit", submitArgs(W, repayRequests(USDC, q.repay)), W, sign, (st) => console.log("  status", st));
  const after = await readRisk(pool, W);
  console.log(`${r.status} ${r.hash} ledger ${r.ledger} ${r.error ?? ""}\ndebt ${fmt(line.debt, 7)} -> ${fmt(after.lines.find((l) => l.asset === USDC)?.debt ?? 0n, 7)} | HF now ${after.health.hf === null ? "none" : fmt(after.health.hf, 7)}`);
  process.exit(0);
}
if (mode === "migrate") {
  const a = await getPosition(deploy.pools.A, W);
  const q = quoteFromPosition(a);
  if (typeof q === "string") throw new Error(q);
  const existingB = (await getPosition(deploy.pools.B, W)).lines.find((l) => l.asset === USDC)?.debt ?? 0n; // total debt on B after includes what is already there
  const intent = withGuards({ borrower: W, source_pool: deploy.pools.A, dest_pool: deploy.pools.B, repay_cap: q.repay, withdraw_cap: q.withdraw, deposit: q.deposit }, a.ledger, { minHf: 1_1000000n, maxDestDebt: q.repay + existingB + 10n });
  console.log(`migrating A -> B: repay ${fmt(q.repay, 7)} USDC, move ${fmt(q.deposit, 7)} XLM`);
  const r = await executeMigrate(deploy.router, intent, sign, (st) => console.log("  status", st));
  const [pa, pb] = await Promise.all([getPosition(deploy.pools.A, W), getPosition(deploy.pools.B, W)]);
  console.log(`${r.status} ${r.hash} ledger ${r.ledger} ${r.error ?? ""}\nPool A lines ${pa.lines.length} | Pool B debt ${fmt(pb.lines.find((l) => l.asset === USDC)?.debt ?? 0n, 7)}`);
  process.exit(0);
}

const payment = parseUnits(amountText, 7)!;
const [m, rk, cash] = await Promise.all([readMarket(pool, XLM, USDC), readRisk(pool, W), tokenBalance(USDC, W)]);
const q = quotePay(payment, cash, rk.lines, m);
console.log(`wallet USDC ${fmt(cash, 7)} | cash ${fmt(q.split.cash, 7)} + borrow ${fmt(q.split.borrow, 7)} | safe limit ${fmt(q.eligible, 7)} | ok ${q.ok} ${q.reasons.join("; ")}`);
if (!q.ok) throw new Error("quote not ok");
const ledger = (await server().getLatestLedger()).sequence;
const good: CreditPayIntent = {
  borrower: W, recipient, pool, debt_asset: USDC, payment_amount: payment, cash_amount: q.split.cash, borrow_amount: q.split.borrow,
  max_final_debt: q.finalDebt + 10n, shock_bps: DEFAULT_STRESS.shockBps, min_stress_hf: DEFAULT_STRESS.minHf, expiry_ledger: ledger + CREDIT_EXPIRY_LEDGERS,
};
const before = { payer: await tokenBalance(USDC, W), recipient: await tokenBalance(USDC, recipient) };

if (mode === "pay") {
  const r = await executeCall(router, "borrow_and_pay", [creditPayToScVal(good)], W, sign, (s) => console.log("  status", s), undefined, undefined, CREDIT_ERRORS);
  const after = { payer: await tokenBalance(USDC, W), recipient: await tokenBalance(USDC, recipient), routerBal: await tokenBalance(USDC, router) };
  console.log(`${r.status} ${r.hash} ledger ${r.ledger} ${r.error ?? ""}`);
  console.log(`payer USDC ${fmt(before.payer, 7)} -> ${fmt(after.payer, 7)} | recipient ${fmt(before.recipient, 7)} -> ${fmt(after.recipient, 7)} | router ${fmt(after.routerBal, 7)}`);
} else {
  const s = server();
  const build = (i: CreditPayIntent) => new TransactionBuilder(acc, { fee: "100000", networkPassphrase: NET.passphrase })
    .addOperation(new Contract(router).call("borrow_and_pay", creditPayToScVal(i))).setTimeout(TX_TIMEOUT_SEC).build();
  var acc = await s.getAccount(W);
  const sim = await s.simulateTransaction(build(good));
  if (rpc.Api.isSimulationError(sim)) throw new Error(`good payment does not simulate: ${sim.error}`);
  const variants: [string, CreditPayIntent][] = [
    ["DebtTooHigh (#6): max_final_debt below the real debt", { ...good, max_final_debt: 1n }],
    ["StressHf (#5): min_stress_hf 9.0", { ...good, min_stress_hf: 9_0000000n }],
  ];
  for (const [name, bad] of variants) {
    acc = await s.getAccount(W);
    const func = (TransactionBuilder.fromXDR(build(bad).toXDR(), NET.passphrase) as unknown as { operations: { func: xdr.HostFunction }[] }).operations[0].func;
    const ic = (func as unknown as { invokeContract: xdr.InvokeContractArgs }).invokeContract;
    const auth = (sim.result?.auth ?? []).map((e) => new xdr.SorobanAuthorizationEntry({
      credentials: e.credentials,
      rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(ic), subInvocations: e.rootInvocation.subInvocations }),
    }));
    const tx = new TransactionBuilder(await s.getAccount(W), { fee: "100000", networkPassphrase: NET.passphrase, sorobanData: sim.transactionData.build() })
      .addOperation(Operation.invokeHostFunction({ func, auth })).setTimeout(TX_TIMEOUT_SEC).build();
    tx.sign(kp);
    const sent = await s.sendTransaction(tx);
    const r = sent.status === "ERROR" ? { status: "rejected by RPC", error: "" } : await waitForTx({ hash: sent.hash, validUntil: Number(tx.timeBounds?.maxTime ?? 0) }, undefined, CREDIT_ERRORS);
    const after = { payer: await tokenBalance(USDC, W), recipient: await tokenBalance(USDC, recipient) };
    const debt = (await readRisk(pool, W)).lines.find((l) => l.asset === USDC)?.debt ?? 0n;
    console.log(`${name}\n  ${r.status} ${sent.hash}\n  ${r.error ?? ""}\n  payer USDC ${fmt(before.payer, 7)} -> ${fmt(after.payer, 7)} | recipient ${fmt(before.recipient, 7)} -> ${fmt(after.recipient, 7)} | pool debt ${fmt(debt, 7)}`);
  }
}
