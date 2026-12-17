// Build MigrationIntent -> simulate (auth tree) -> sign (Freighter or any signer) -> submit -> receipt.
import { Address, BASE_FEE, Contract, FeeBumpTransaction, TransactionBuilder, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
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
/** Freighter: (xdr, { networkPassphrase }) => (await signTransaction(xdr, opts)).signedTxXdr */
export type Signer = (txXdr: string, opts: { networkPassphrase: string }) => Promise<string>;
/** confirmed/reverted: on chain. expired: never landed and can no longer land (past its time bound).
 *  rejected: the RPC refused it before it reached a ledger. */
/** Who actually paid the network fee, read from the confirmed transaction (not assumed). */
export interface FeeInfo { payer: string; charged: bigint; sponsored: boolean }
export interface Receipt { hash: string; status: Final; ledger: number; explorer: string; error?: string; fee?: FeeInfo }
/** Sends a borrower-signed tx somewhere other than the RPC (e.g. a fee-bump sponsor). Throws if nothing was sent. */
export type Submitter = (signedXdr: string) => Promise<{ hash: string }>;
/** Enough to resume watching a submitted tx after a page reload. */
export interface Pending { hash: string; validUntil: number /* unix seconds, tx max time */ }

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
  8: "Blend: negative amount", 10: "Blend: balance too low for this action", 1200: "Blend: bad request",
  1205: "Blend: InvalidHf, the health factor after this action would be below Blend's minimum",
  1206: "Blend: the pool status does not allow this action", 1207: "Blend: pool utilization would exceed its maximum",
  1210: "Blend: invalid or missing oracle price", 1220: "Blend: the reserve supply cap would be exceeded",
};

/** Turn "Error(Contract, #7)" (simulation or diagnostics) into a readable reason. */
export function explainError(raw: string): string {
  const m = raw.match(/Error\(Contract, #(\d+)\)/);
  if (m) return ROUTER_ERRORS[Number(m[1])] ?? BLEND_ERRORS[Number(m[1])] ?? `contract error #${m[1]}`;
  if (/trustline entry is missing/i.test(raw)) return "your account has no trustline for this token: add it in Freighter (Manage assets) first";
  if (/Budget, ExceededLimit/.test(raw)) return "transaction exceeded the network resource limit";
  if (/Auth, /.test(raw) || /Unauthorized/.test(raw)) return "authorization failed (signature does not match the simulated call)";
  return raw.split("\n")[0].slice(0, 200);
}

/** First contract error code found in a failed tx's diagnostic events, if the RPC returned any. */
function errorFromDiagnostics(r: rpc.Api.GetTransactionResponse): string | undefined {
  for (const e of rpc.inspectDiagnosticEvents(r)) {
    const text = JSON.stringify([e.topics, e.data], (_, v) => (typeof v === "bigint" ? v.toString() : v));
    const m = text.match(/Error\(Contract, #(\d+)\)/) ?? text.match(/"type":"contract","code":(\d+)/) ?? text.match(/"?contractCode"?\D{0,3}(\d+)/);
    if (m) return explainError(`Error(Contract, #${m[1]})`);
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

/** Build + simulate any contract call. Returns the assembled tx (ready to sign) and the auth tree to show the user. */
export async function prepareCall(contract: string, fn: string, args: xdr.ScVal[], sourceAccount: string) {
  const s = server();
  const source = await s.getAccount(sourceAccount);
  const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: NET.passphrase })
    .addOperation(new Contract(contract).call(fn, ...args))
    .setTimeout(TX_TIMEOUT_SEC)
    .build();
  const sim = await s.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`simulation failed: ${explainError(sim.error)}`);
  const prepared = rpc.assembleTransaction(tx, sim).build();
  const validUntil = Number(prepared.timeBounds?.maxTime ?? 0);
  return { prepared, auth: authTree(sim.result?.auth ?? []), minFee: sim.minResourceFee, validUntil };
}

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
export async function executeCall(
  contract: string,
  fn: string,
  args: xdr.ScVal[],
  sourceAccount: string,
  sign: Signer,
  onStatus: (s: Status) => void = () => {},
  onSubmitted: (p: Pending) => void = () => {},
  submit?: Submitter,
): Promise<Receipt> {
  onStatus("simulating");
  const { prepared, validUntil } = await prepareCall(contract, fn, args, sourceAccount);
  onStatus("signing");
  const signedXdr = await sign(prepared.toXDR(), { networkPassphrase: NET.passphrase });
  if (submit) {
    const { hash } = await submit(signedXdr); // throws before anything is sent: caller can fall back
    onSubmitted({ hash, validUntil });
    onStatus("submitted");
    return waitForTx({ hash, validUntil }, onStatus);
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
  onSubmitted({ hash, validUntil });
  onStatus("submitted");
  return waitForTx({ hash, validUntil }, onStatus);
}

/** Poll until the tx lands, or until it is past its time bound (then it can never land: "expired"). */
export async function waitForTx(p: Pending, onStatus: (s: Status) => void = () => {}): Promise<Receipt> {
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
      return { hash: p.hash, status: "reverted", ledger: r.ledger, explorer, error: errorFromDiagnostics(r) ?? "transaction failed on chain", fee: feeFrom(r) };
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
