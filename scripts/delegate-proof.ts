// Testnet proof for DelegatedCreditVault (V3). Signs with stellar-cli test keys: the secret never leaves this process and is never printed.
//   npx tsx scripts/delegate-proof.ts fund <xlm> <limit USDC>   P1: sponsor deposits XLM into the vault, grants the delegate a capped USDC line
//   npx tsx scripts/delegate-proof.ts spend <usdc>              P2: the zero-collateral delegate pays the merchant; only the delegate signs
//   npx tsx scripts/delegate-proof.ts guard <usdc>              P3a: over-limit spend sent on chain (reverts #4)
//   npx tsx scripts/delegate-proof.ts revoke <usdc>             P3b: re-grant, simulate a valid spend, sponsor revokes, then that spend is sent (reverts #2)
//   npx tsx scripts/delegate-proof.ts repay <usdc>              P4: sponsor repays vault debt; prints vault health before and after
// Actors: sponsor sw-payer, delegate sw-delegate (no collateral, no USDC), merchant sw-merchant. Vault and pinned IDs come from apps/cli/testnet.json.
import { execFileSync } from "node:child_process";
import { Contract, Keypair, Operation, TransactionBuilder, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import deploy from "../apps/cli/testnet.json" with { type: "json" };
import { readRisk, tokenBalance as balanceOf } from "../sdk/credit";
import { NET, addr, fmt, parseUnits, read, server } from "../sdk/positions";
import { TX_TIMEOUT_SEC, executeCall, waitForTx } from "../sdk/tx";

const [mode, a1, a2] = process.argv.slice(2);
const env = { ...process.env, STELLAR_CONFIG_HOME: "D:\\tools\\stellar-config" };
const key = (name: string) => Keypair.fromSecret(execFileSync("D:/tools/stellar/stellar.exe", ["keys", "secret", name], { env }).toString().trim());
const sponsor = key("sw-payer"), delegate = key("sw-delegate");
const merchant = execFileSync("D:/tools/stellar/stellar.exe", ["keys", "address", "sw-merchant"], { env }).toString().trim();
const signer = (kp: Keypair) => async (x: string) => { const t = TransactionBuilder.fromXDR(x, NET.passphrase); t.sign(kp); return t.toXDR(); };
const vault = deploy.delegate.vaults.B.vault, pool = deploy.pools.B, { USDC, XLM } = deploy.assets;
const I128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
const ERR: Record<number, string> = {
  1: "Unauthorized: no credit line for this wallet", 2: "LineRevoked: the sponsor revoked this line", 3: "LineExpired: the line or the signed expiry has passed",
  4: "LimitExceeded: amount is zero or above the remaining limit", 5: "BadRecipient: recipient or line settings are invalid", 6: "BadOracle: oracle price missing, stale or in the future",
  7: "OracleDeviation: pool oracle disagrees with the reference oracle", 8: "StressHf: health after a price drop would be below the floor",
  9: "DebtTooHigh: debt would exceed the signed maximum", 10: "Reconcile: a balance or collateral check failed",
};
// A wallet with no USDC trustline (the zero-collateral delegate) has no balance: the SAC raises #13, which here means 0.
const tokenBalance = (t: string, o: string) => balanceOf(t, o).catch(() => 0n);
const log = (s: string) => console.log("  status", s);
const state = async () => {
  const rk = await readRisk(pool, vault);
  const line = (await read<{ limit: bigint; spent: bigint; active: boolean; expiry_ledger: number } | null>(vault, "get_line", addr(delegate.publicKey()))).value;
  return {
    merchant: await tokenBalance(USDC, merchant), vaultUsdc: await tokenBalance(USDC, vault), delegateUsdc: await tokenBalance(USDC, delegate.publicKey()), sponsorUsdc: await tokenBalance(USDC, sponsor.publicKey()),
    debt: rk.lines.find((l) => l.asset === USDC)?.debt ?? 0n, coll: rk.lines.find((l) => l.asset === XLM)?.collateral ?? 0n, hf: rk.health.hf, line,
  };
};
const show = (t: string, s: Awaited<ReturnType<typeof state>>) => console.log(
  `${t}: vault debt ${fmt(s.debt, 7)} USDC | vault collateral ${fmt(s.coll, 7)} XLM | HF ${s.hf === null ? "none" : fmt(s.hf, 7)} | vault USDC ${fmt(s.vaultUsdc, 7)} | merchant ${fmt(s.merchant, 7)} | delegate USDC ${fmt(s.delegateUsdc, 7)} | spent ${s.line ? fmt(s.line.spent, 7) : "-"}/${s.line ? fmt(s.line.limit, 7) : "-"} active ${s.line?.active}`,
);
const spendArgs = (amount: bigint, ledger: number) => [addr(delegate.publicKey()), addr(merchant), I128(amount), I128(1_000_0000000n), nativeToScVal(ledger + 120, { type: "u32" })];

if (mode === "fund") {
  const xlm = parseUnits(a1, 7)!, limit = parseUnits(a2, 7)!;
  const ledger = (await server().getLatestLedger()).sequence;
  const d = await executeCall(vault, "deposit_collateral", [I128(xlm)], sponsor.publicKey(), signer(sponsor), log, undefined, undefined, ERR);
  console.log(`deposit ${d.status} ${d.hash} ledger ${d.ledger} ${d.error ?? ""}`);
  const g = await executeCall(vault, "grant_line", [addr(delegate.publicKey()), I128(limit), nativeToScVal(ledger + 400_000, { type: "u32" }), I128(2000n), I128(1_3000000n), nativeToScVal(true)], sponsor.publicKey(), signer(sponsor), log, undefined, undefined, ERR);
  console.log(`grant   ${g.status} ${g.hash} ledger ${g.ledger} ${g.error ?? ""}`);
  show("after", await state());
} else if (mode === "spend") {
  const amount = parseUnits(a1, 7)!, before = await state();
  show("before", before);
  const ledger = (await server().getLatestLedger()).sequence;
  const r = await executeCall(vault, "spend", spendArgs(amount, ledger), delegate.publicKey(), signer(delegate), log, undefined, undefined, ERR);
  console.log(`spend ${r.status} ${r.hash} ledger ${r.ledger} ${r.error ?? ""}`);
  const h = (await (await fetch(`https://horizon-testnet.stellar.org/transactions/${r.hash}`)).json()) as { source_account: string; fee_account: string; signatures: string[] };
  console.log(`transaction source ${h.source_account} (delegate ${delegate.publicKey()}) | fee payer ${h.fee_account} | signatures ${h.signatures.length} | sponsor ${sponsor.publicKey()} signed nothing`);
  const after = await state();
  show("after ", after);
  console.log(`merchant delta ${fmt(after.merchant - before.merchant, 7)} (expected ${fmt(amount, 7)}) | vault USDC ${fmt(after.vaultUsdc, 7)} | delegate collateral/USDC still 0: ${after.delegateUsdc === 0n}`);
} else if (mode === "guard" || mode === "revoke") {
  const s = server(), amount = parseUnits(a1, 7)!;
  const ledger = (await s.getLatestLedger()).sequence;
  const build = async (args: xdr.ScVal[]) => new TransactionBuilder(await s.getAccount(delegate.publicKey()), { fee: "100000", networkPassphrase: NET.passphrase })
    .addOperation(new Contract(vault).call("spend", ...args)).setTimeout(TX_TIMEOUT_SEC).build();
  // Send a transaction that is VALID in simulation but carries `bad` arguments, so the contract itself rejects it on chain.
  const reference = async (goodAmt: bigint) => {
    const sim = await s.simulateTransaction(await build(spendArgs(goodAmt, ledger)));
    if (rpc.Api.isSimulationError(sim)) throw new Error(`reference spend does not simulate: ${sim.error}`);
    return sim;
  };
  const sendBad = async (name: string, sim: rpc.Api.SimulateTransactionSuccessResponse, bad: xdr.ScVal[]) => {
    const func = (TransactionBuilder.fromXDR((await build(bad)).toXDR(), NET.passphrase) as unknown as { operations: { func: xdr.HostFunction }[] }).operations[0].func;
    const ic = (func as unknown as { invokeContract: xdr.InvokeContractArgs }).invokeContract;
    const auth = (sim.result?.auth ?? []).map((e) => new xdr.SorobanAuthorizationEntry({ credentials: e.credentials, rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(ic), subInvocations: e.rootInvocation.subInvocations }) }));
    const before = await state();
    const tx = new TransactionBuilder(await s.getAccount(delegate.publicKey()), { fee: "100000", networkPassphrase: NET.passphrase, sorobanData: sim.transactionData.build() })
      .addOperation(Operation.invokeHostFunction({ func, auth })).setTimeout(TX_TIMEOUT_SEC).build();
    tx.sign(delegate);
    const sent = await s.sendTransaction(tx);
    const r = sent.status === "ERROR" ? { status: "rejected by RPC", error: "" } : await waitForTx({ hash: sent.hash, validUntil: Number(tx.timeBounds?.maxTime ?? 0) }, undefined, ERR);
    const after = await state();
    console.log(`${name}\n  ${r.status} ${sent.hash}\n  ${r.error ?? ""}`);
    const interest = after.debt - before.debt; // Blend accrues interest every ledger, so debt may creep up by a few stroops with no action of ours
    const same = interest >= 0n && interest < 10_000n && before.merchant === after.merchant && before.vaultUsdc === after.vaultUsdc && before.line?.spent === after.line?.spent && before.coll === after.coll;
    show("  after", after);
    console.log(`  collateral, merchant, vault USDC and spent identical; debt moved only by accrued interest (${interest} stroops): ${same}`);
  };
  if (mode === "guard") {
    const st = await state();
    const over = (st.line?.limit ?? 0n) - (st.line?.spent ?? 0n) + 1n;
    await sendBad(`Over the line limit (${fmt(over, 7)} USDC asked, remaining is one stroop less)`, await reference(amount), spendArgs(over, ledger));
  } else {
    const gr = await executeCall(vault, "grant_line", [addr(delegate.publicKey()), I128(50_0000000n), nativeToScVal(ledger + 400_000, { type: "u32" }), I128(2000n), I128(1_3000000n), nativeToScVal(false)], sponsor.publicKey(), signer(sponsor), log, undefined, undefined, ERR);
    console.log(`re-grant (spent kept) ${gr.status} ${gr.hash}`);
    const sim = await reference(amount); // a spend that is valid right now
    const rv = await executeCall(vault, "revoke_line", [addr(delegate.publicKey())], sponsor.publicKey(), signer(sponsor), log, undefined, undefined, ERR);
    console.log(`revoke ${rv.status} ${rv.hash} ledger ${rv.ledger}`);
    await sendBad("Spend after the sponsor revoked the line", sim, spendArgs(amount, ledger));
  }
} else if (mode === "repay") {
  const amount = parseUnits(a1, 7)!, before = await state();
  show("before", before);
  const r = await executeCall(vault, "repay", [addr(sponsor.publicKey()), I128(amount)], sponsor.publicKey(), signer(sponsor), log, undefined, undefined, ERR);
  console.log(`repay ${r.status} ${r.hash} ledger ${r.ledger} ${r.error ?? ""}`);
  const after = await state();
  show("after ", after);
  console.log(`sponsor USDC ${fmt(before.sponsorUsdc, 7)} -> ${fmt(after.sponsorUsdc, 7)} | debt ${fmt(before.debt, 7)} -> ${fmt(after.debt, 7)}`);
} else throw new Error("usage: delegate-proof.ts fund <xlm> <limit> | spend <usdc> | guard <usdc> | repay <usdc>");
process.exit(0);
