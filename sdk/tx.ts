// Build MigrationIntent -> simulate (auth tree) -> sign (Varial or any signer) -> submit -> receipt.
import { Address, BASE_FEE, Contract, FeeBumpTransaction, Operation, StrKey, TransactionBuilder, nativeToScVal, rpc, xdr, type Asset } from "@stellar/stellar-sdk";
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
export type Status = "simulating" | "signing" | "submitted" | "confirmed" | "reverted" | "expired" | "rejected";
export type Final = "confirmed" | "reverted" | "expired" | "rejected";
/** Varial (formerly Freighter): (xdr, { networkPassphrase }) => (await signTransaction(xdr, opts)).signedTxXdr */
export type Signer = (txXdr: string, opts: { networkPassphrase: string }) => Promise<string>;
/** confirmed/reverted: on chain. expired: never landed and can no longer land (past its time bound).
 *  rejected: the RPC refused it before it reached a ledger. */
/** Who actually paid the network fee, read from the confirmed transaction (not assumed). */
export interface FeeInfo { payer: string; charged: bigint; sponsored: boolean }
export interface Receipt { hash: string; status: Final; ledger: number; explorer: string; error?: string; fee?: FeeInfo }
/** Sends a borrower-signed tx somewhere other than the RPC (e.g. a fee-bump sponsor). Throws if nothing was sent. */
export type Submitter = (signedXdr: string) => Promise<{ hash: string }>;
/** Enough to resume watching a submitted tx after a page reload. */
export interface Pending { hash: string; validUntil: number /* unix seconds, tx max time */; contract?: string /* the contract the user called, to attribute errors */ }

export const TX_TIMEOUT_SEC = 120;

const ROUTER_ERRORS: Record<number, string> = {
  1: "BadPool: source/destination pool not pinned in the router",
  2: "BadAmount: repay, withdraw or deposit amount invalid",
  3: "BadOracle: destination oracle price missing, stale, zero or in the future",
  4: "SourceDebtLeft: source pool debt not fully repaid",
  5: "BalanceDelta: router or receiver kept tokens",
  6: "Expired: intent expiry ledger has passed",
  7: "HfTooLow: health factor on the destination would be below your minimum",
  8: "DestDebtTooHigh: new debt on the destination would exceed your maximum",
  9: "OracleDeviation: destination oracle disagrees with the independent oracle",
  10: "Reconcile: collateral did not reconcile between the pools",
};

// Blend V2 pool errors (from the pinned pool WASM) that a user action can hit.
const BLEND_ERRORS: Record<number, string> = {
  8: "Blend: negative amount", 13: "token transfer failed: the recipient has no trustline for the USDC these pools use (a USDC from another issuer is a different token)", 10: "Blend: balance too low for this action", 1200: "Blend: bad request",
  1205: "Blend: InvalidHf, the health factor after this action would be below Blend's minimum",
  1206: "Blend: the pool status does not allow this action", 1207: "Blend: pool utilization would exceed its maximum",
  1210: "Blend: invalid or missing oracle price", 1220: "Blend: the reserve supply cap would be exceeded",
};

/** Turn "Error(Contract, #7)" (simulation or diagnostics) into a readable reason. */
export const CREDIT_ERRORS: Record<number, string> = {
  1: "BadPool: pool or debt token is not the one this router is pinned to", 2: "BadAmount: payment split, recipient or limits are invalid",
  3: "BadOracle: pool oracle price missing, stale, zero or in the future", 4: "Expired: payment expiry ledger has passed",
  5: "StressHf: after a price drop your health would be below your stress minimum", 6: "DebtTooHigh: total debt would exceed your maximum",
  7: "BalanceDelta: the router kept tokens", 8: "CollateralChanged: collateral moved unexpectedly", 9: "Underpaid: the recipient did not receive the full amount",
  10: "OracleDeviation: pool oracle disagrees with the independent oracle",
};

export function explainError(raw: string, table: Record<number, string> = ROUTER_ERRORS): string {
  const m = raw.match(/Error\(Contract, #(\d+)\)/);
  if (m) return table[Number(m[1])] ?? BLEND_ERRORS[Number(m[1])] ?? `contract error #${m[1]}`;
  if (/trustline entry is missing/i.test(raw)) return "your account has no trustline for this token: add it in Varial (Manage assets) first";
  if (/Budget, ExceededLimit/.test(raw)) return "transaction exceeded the network resource limit";
  if (/Auth, /.test(raw) || /Unauthorized/.test(raw)) return "authorization failed (signature does not match the simulated call)";
  return raw.split("\n")[0].slice(0, 200);
}

const bigintJson = (_: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);

/** The contract that raised the FIRST contract error in a list of diagnostic events (a token, the pool or the called contract). The called
 *  contract re-raises the same code on the way out, so only the first one tells whose error table the number belongs to. */
export function errorOrigin(events: unknown): string | undefined {
  for (const e of Array.isArray(events) ? events : []) {
    const t = JSON.stringify(e, bigintJson);
    if (t && /"error":\{"contract":\d+\}|"type":"contract","code":\d+|Error\(Contract, #\d+\)/.test(t)) return t.match(/"contract_?[iI]d":"(C[A-Z2-7]{55})"/)?.[1];
  }
  return undefined;
}

// A number raised by a token contract (USDC is a Stellar Asset Contract), not by the contract the user called.
const FOREIGN_ERRORS: Record<number, string> = { 10: "token balance too low: the paying wallet does not hold enough of that token" };

/** Like explainError, but when the error came from another contract than `owner` the owner's table is not used. */
export function explainFrom(raw: string, origin: string | undefined, owner: string, table?: Record<number, string>): string {
  return origin && origin !== owner ? explainError(raw, FOREIGN_ERRORS) : explainError(raw, table);
}

/** First contract error code found in a failed tx's diagnostic events, if the RPC returned any. */
function errorFromDiagnostics(r: rpc.Api.GetTransactionResponse, table?: Record<number, string>, owner?: string): string | undefined {
  for (const e of rpc.inspectDiagnosticEvents(r)) {
    const text = JSON.stringify([e.topics, e.data], bigintJson);
    const m = text.match(/Error\(Contract, #(\d+)\)/) ?? text.match(/"type":"contract","code":(\d+)/) ?? text.match(/"?contractCode"?\D{0,3}(\d+)/);
    if (m) return owner ? explainFrom(`Error(Contract, #${m[1]})`, errorOrigin([e]), owner, table) : explainError(`Error(Contract, #${m[1]})`, table);
  }
  return undefined;
}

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

/** A smart wallet (C-address) signs authorizations, never transactions. The app registers who builds and pays for them. */
export interface ContractWallet {
  source: () => Promise<string>; // the account that pays, used to simulate
  submit: (func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[], ledger: number) => Promise<{ hash: string }>;
}
let contractWallet: ContractWallet | null = null;
export const setContractWallet = (w: ContractWallet | null) => { contractWallet = w; };

/** Build + simulate any operation (a contract call or a deploy). Returns the assembled tx (ready to sign) and the auth tree to show the user. */
export async function prepareOp(op: xdr.Operation, sourceAccount: string, errorContract = "", table?: Record<number, string>) {
  const s = server();
  if (StrKey.isValidContract(sourceAccount) && !contractWallet) throw new Error("sign in with your passkey again");
  const source = await s.getAccount(StrKey.isValidContract(sourceAccount) ? await contractWallet!.source() : sourceAccount);
  const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: NET.passphrase })
    .addOperation(op)
    .setTimeout(TX_TIMEOUT_SEC)
    .build();
  const sim = await s.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`simulation failed: ${explainFrom(sim.error, errorOrigin(sim.events), errorContract, table)}`);
  const prepared = rpc.assembleTransaction(tx, sim).build();
  const validUntil = Number(prepared.timeBounds?.maxTime ?? 0);
  return { prepared, auth: authTree(sim.result?.auth ?? []), entries: sim.result?.auth ?? [], ledger: sim.latestLedger, minFee: sim.minResourceFee, validUntil };
}

/** Build + simulate any contract call. */
export const prepareCall = (contract: string, fn: string, args: xdr.ScVal[], sourceAccount: string, table?: Record<number, string>) =>
  prepareOp(new Contract(contract).call(fn, ...args), sourceAccount, contract, table);

/** Build + simulate a migration. */
export const prepareMigrate = (router: string, intent: MigrationIntent) => prepareCall(router, "migrate", [intentToScVal(intent)], intent.borrower);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Full migration flow. `onStatus` drives the UI. `onSubmitted` lets the caller persist the hash before waiting. */
export async function executeMigrate(
  router: string,
  intent: MigrationIntent,
  sign: Signer,
  onStatus: (s: Status) => void = () => {},
  onSubmitted: (p: Pending) => void = () => {},
  submit?: Submitter,
): Promise<Receipt> {
  return executeCall(router, "migrate", [intentToScVal(intent)], intent.borrower, sign, onStatus, onSubmitted, submit);
}

/** Same flow for any call: simulate, sign, submit (RPC or a Submitter), wait for confirmation. */
export const executeCall = (
  contract: string, fn: string, args: xdr.ScVal[], sourceAccount: string, sign: Signer,
  onStatus: (s: Status) => void = () => {}, onSubmitted: (p: Pending) => void = () => {}, submit?: Submitter, table?: Record<number, string>,
): Promise<Receipt> => executeOp(new Contract(contract).call(fn, ...args), sourceAccount, sign, onStatus, onSubmitted, submit, table, contract);

/** The same flow for any single operation, such as deploying a contract. */
export async function executeOp(
  op: xdr.Operation,
  sourceAccount: string,
  sign: Signer,
  onStatus: (s: Status) => void = () => {},
  onSubmitted: (p: Pending) => void = () => {},
  submit?: Submitter,
  table?: Record<number, string>,
  contract?: string,
): Promise<Receipt> {
  onStatus("simulating");
  const { prepared, validUntil, entries, ledger } = await prepareOp(op, sourceAccount, contract ?? "", table);
  onStatus("signing");
  if (StrKey.isValidContract(sourceAccount)) {
    const func = (prepared.operations[0] as unknown as { func: xdr.HostFunction }).func;
    const { hash } = await contractWallet!.submit(func, entries, ledger); // throws if nothing was sent
    const p = { hash, validUntil: Math.floor(Date.now() / 1000) + TX_TIMEOUT_SEC, contract };
    onSubmitted(p);
    onStatus("submitted");
    return waitForTx(p, onStatus, table);
  }
  const signedXdr = await sign(prepared.toXDR(), { networkPassphrase: NET.passphrase });
  if (submit) {
    const { hash } = await submit(signedXdr); // throws before anything is sent: caller can fall back
    onSubmitted({ hash, validUntil, contract });
    onStatus("submitted");
    return waitForTx({ hash, validUntil, contract }, onStatus, table);
  }
  const signed = TransactionBuilder.fromXDR(signedXdr, NET.passphrase);
  const s = server();
  let sent: rpc.Api.SendTransactionResponse | undefined;
  for (let i = 0; i < 4; i++) {
    sent = await s.sendTransaction(signed);
    if (sent.status !== "TRY_AGAIN_LATER") break; // RPC busy: same signed tx is safe to resend
    await sleep(2000 * (i + 1));
  }
  const hash = sent!.hash;
  if (sent!.status === "ERROR" || sent!.status === "TRY_AGAIN_LATER") {
    onStatus("rejected");
    return { hash, status: "rejected", ledger: 0, explorer: NET.explorer + hash, error: `RPC refused the transaction (${sent!.status}); nothing changed on chain` };
  }
  // PENDING or DUPLICATE (already in the queue): both mean "wait for it".
  onSubmitted({ hash, validUntil, contract });
  onStatus("submitted");
  return waitForTx({ hash, validUntil, contract }, onStatus, table);
}

/** Poll until the tx lands, or until it is past its time bound (then it can never land: "expired"). */
export async function waitForTx(p: Pending, onStatus: (s: Status) => void = () => {}, table?: Record<number, string>): Promise<Receipt> {
  const s = server();
  const explorer = NET.explorer + p.hash;
  for (;;) {
    let r: rpc.Api.GetTransactionResponse | undefined;
    try { r = await s.getTransaction(p.hash); } catch { /* RPC hiccup: keep polling */ }
    if (r?.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      onStatus("confirmed");
      return { hash: p.hash, status: "confirmed", ledger: r.ledger, explorer, fee: feeFrom(r) };
    }
    if (r?.status === rpc.Api.GetTransactionStatus.FAILED) {
      onStatus("reverted");
      return { hash: p.hash, status: "reverted", ledger: r.ledger, explorer, error: errorFromDiagnostics(r, table, p.contract) ?? "transaction failed on chain", fee: feeFrom(r) };
    }
    // NOT_FOUND: give the network ~30s of grace after maxTime before calling it expired.
    if (p.validUntil > 0 && Date.now() / 1000 > p.validUntil + 30) {
      onStatus("expired");
      return { hash: p.hash, status: "expired", ledger: 0, explorer, error: "not included before its time limit; nothing changed on chain" };
    }
    await sleep(2500);
  }
}

/** Fee payer and fee charged, from the transaction envelope and result as recorded on chain. */
function feeFrom(r: rpc.Api.GetSuccessfulTransactionResponse | rpc.Api.GetFailedTransactionResponse): FeeInfo | undefined {
  try {
    const env = TransactionBuilder.fromXDR(r.envelopeXdr.toXDR("base64"), NET.passphrase);
    const sponsored = env instanceof FeeBumpTransaction;
    const payer = sponsored ? env.feeSource : env.source;
    return { payer, charged: BigInt(r.resultXdr.feeCharged as unknown as bigint), sponsored };
  } catch { return undefined; }
}

/** A plain Stellar (classic) operation such as a trustline: no Soroban simulation, just build, sign, submit and wait. */
export async function executeClassic(op: xdr.Operation | xdr.Operation[], sourceAccount: string, sign: Signer, onStatus: (s: Status) => void = () => {}): Promise<Receipt> {
  const s = server();
  onStatus("simulating");
  const source = await s.getAccount(sourceAccount);
  const builder = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: NET.passphrase });
  for (const o of [op].flat()) builder.addOperation(o);
  const tx = builder.setTimeout(TX_TIMEOUT_SEC).build();
  onStatus("signing");
  const signedXdr = await sign(tx.toXDR(), { networkPassphrase: NET.passphrase });
  const sent = await s.sendTransaction(TransactionBuilder.fromXDR(signedXdr, NET.passphrase));
  if (sent.status === "ERROR") { onStatus("rejected"); return { hash: sent.hash, status: "rejected", ledger: 0, explorer: NET.explorer + sent.hash, error: "The network refused the transaction. Nothing changed." }; }
  onStatus("submitted");
  return waitForTx({ hash: sent.hash, validUntil: Number(tx.timeBounds?.maxTime ?? 0) }, onStatus);
}
/** Trustline so a wallet can hold an asset (no limit). */
export const trustlineOp = (asset: Asset): xdr.Operation => Operation.changeTrust({ asset });
