// Build MigrationIntent -> simulate (auth tree) -> sign (Freighter or any signer) -> submit -> receipt.
import { Address, BASE_FEE, Contract, TransactionBuilder, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { NET, server } from "./positions";

export interface MigrationIntent {
  borrower: string;
  source_pool: string;
  dest_pool: string;
  repay_cap: bigint; // R
  withdraw_cap: bigint; // W
  deposit: bigint; // S
  expiry_ledger: number; // router reverts (Expired) after this ledger
  min_hf: bigint; // user floor for B health factor after, 7 decimals
  max_dest_debt: bigint; // user cap for debt-asset liability on B after
}

export const DEFAULT_MIN_HF = 1_1000000n; // 1.10
export const EXPIRY_LEDGERS = 120; // ~10 minutes at ~5s per ledger

/** Adds the user guardrails to R/W/S. maxDestDebt defaults to R plus 10 stroops of rounding slack. */
export function withGuards(
  base: Omit<MigrationIntent, "expiry_ledger" | "min_hf" | "max_dest_debt">,
  ledger: number,
  g: { minHf?: bigint; maxDestDebt?: bigint } = {},
): MigrationIntent {
  return { ...base, expiry_ledger: ledger + EXPIRY_LEDGERS, min_hf: g.minHf ?? DEFAULT_MIN_HF, max_dest_debt: g.maxDestDebt ?? base.repay_cap + 10n };
}
export type Status = "simulating" | "signing" | "submitted" | "confirmed" | "reverted";
/** Freighter: (xdr, { networkPassphrase }) => (await signTransaction(xdr, opts)).signedTxXdr */
export type Signer = (txXdr: string, opts: { networkPassphrase: string }) => Promise<string>;
export interface Receipt { hash: string; status: "confirmed" | "reverted"; ledger: number; explorer: string; error?: string }

/** Soroban struct = ScMap with symbol keys in sorted order. */
export function intentToScVal(i: MigrationIntent): xdr.ScVal {
  const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
  const fields: [string, xdr.ScVal][] = [
    ["borrower", new Address(i.borrower).toScVal()],
    ["deposit", i128(i.deposit)],
    ["dest_pool", new Address(i.dest_pool).toScVal()],
    ["expiry_ledger", nativeToScVal(i.expiry_ledger, { type: "u32" })],
    ["max_dest_debt", i128(i.max_dest_debt)],
    ["min_hf", i128(i.min_hf)],
    ["repay_cap", i128(i.repay_cap)],
    ["source_pool", new Address(i.source_pool).toScVal()],
    ["withdraw_cap", i128(i.withdraw_cap)],
  ];
  return xdr.ScVal.scvMap(fields.map(([k, v]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: v })));
}

/** Auth tree from simulation as indented lines, e.g. "CBBJ…BMQ.migrate". For the review step. */
export function authTree(entries: xdr.SorobanAuthorizationEntry[]): string[] {
  const out: string[] = [];
  const walk = (n: xdr.SorobanAuthorizedInvocation, d: number) => {
    const f = n.function;
    const c = f.type === "sorobanAuthorizedFunctionTypeContractFn" ? f.contractFn : null;
    const id = c ? Address.fromScAddress(c.contractAddress).toString() : "create_contract";
    out.push(`${"  ".repeat(d)}${id.slice(0, 4)}…${id.slice(-4)}.${c ? c.functionName.toString() : ""}`);
    n.subInvocations.forEach((s) => walk(s, d + 1));
  };
  entries.forEach((e) => walk(e.rootInvocation, 0));
  return out;
}

/** Build + simulate. Returns the assembled tx (ready to sign) and the auth tree to show the user. */
export async function prepareMigrate(router: string, intent: MigrationIntent) {
  const s = server();
  const source = await s.getAccount(intent.borrower);
  const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: NET.passphrase })
    .addOperation(new Contract(router).call("migrate", intentToScVal(intent)))
    .setTimeout(120)
    .build();
  const sim = await s.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`simulation failed: ${sim.error}`);
  const prepared = rpc.assembleTransaction(tx, sim).build();
  return { prepared, auth: authTree(sim.result?.auth ?? []), minFee: sim.minResourceFee };
}

/** Full flow. `onStatus` drives the UI's execute-status row. */
export async function executeMigrate(
  router: string,
  intent: MigrationIntent,
  sign: Signer,
  onStatus: (s: Status) => void = () => {},
): Promise<Receipt> {
  onStatus("simulating");
  const { prepared } = await prepareMigrate(router, intent);
  onStatus("signing");
  const signedXdr = await sign(prepared.toXDR(), { networkPassphrase: NET.passphrase });
  const s = server();
  const sent = await s.sendTransaction(TransactionBuilder.fromXDR(signedXdr, NET.passphrase));
  if (sent.status === "ERROR") {
    onStatus("reverted");
    return { hash: sent.hash, status: "reverted", ledger: 0, explorer: NET.explorer + sent.hash, error: "send rejected" };
  }
  onStatus("submitted");
  for (let i = 0; i < 60; i++) {
    const r = await s.getTransaction(sent.hash);
    if (r.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      onStatus("confirmed");
      return { hash: sent.hash, status: "confirmed", ledger: r.ledger, explorer: NET.explorer + sent.hash };
    }
    if (r.status === rpc.Api.GetTransactionStatus.FAILED) {
      onStatus("reverted");
      return { hash: sent.hash, status: "reverted", ledger: r.ledger, explorer: NET.explorer + sent.hash, error: "tx failed" };
    }
    await new Promise((res) => setTimeout(res, 2000));
  }
  throw new Error(`tx ${sent.hash} not confirmed after 120s`);
}
