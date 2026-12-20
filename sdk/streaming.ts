// V5 Streaming Salary Credit: an employee's borrow limit on the sponsor's vault vests ledger by ledger.
// Reads, the same vesting formula as contracts/streaming-credit-vault (bigint, rounds down), a draw quote and the calls.
import { Address, Operation, StrKey, hash, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { readRisk } from "./credit";
import { NET, addr, read, server } from "./positions";

/** What the vault pins at deploy (get_config). */
export interface StreamConfig {
  sponsor: string; pool: string; debt_asset: string; coll_asset: string; ref_oracle: string;
  max_oracle_age: bigint; max_deviation_bps: bigint; vault_min_stress_hf: bigint; shock_bps: bigint;
}
export interface StreamingLine {
  employee: string; total_allocation: bigint; start_ledger: number; cliff_ledger: number; end_ledger: number;
  drawn: bigint; cycle_id: number; active: boolean; frozen_cap: bigint | null;
}
/** Vault error numbers, as in contracts/streaming-credit-vault. */
export const STREAM_ERRORS: Record<number, string> = {
  1: "StreamNotFound: there is no salary stream for this address on this vault",
  2: "LineRevoked: the sponsor ended this salary stream",
  3: "BadParams: the amount or the pay cycle dates are not allowed",
  4: "ExceedsVested: that is more than has been earned so far",
  5: "Expired: the signed request has expired",
  6: "BadRecipient: the vault and its pool cannot be paid",
  7: "BadOracle: a price is missing, stale or in the future",
  8: "OracleDeviation: the pool oracle disagrees with the independent oracle",
  9: "StressHf: after a price drop the vault would be below the safety floor",
  10: "Reconcile: a balance, collateral or debt check on the vault failed",
};
export const DRAW_EXPIRY_LEDGERS = 120; // a signed draw is valid for ~10 minutes

/** Exactly compute_vested in the contract: nothing before the cliff, linear after it, capped by a soft termination. */
export function computeVested(l: StreamingLine, now: number): bigint {
  if (!l.active) return 0n;
  const raw = now < l.cliff_ledger || now <= l.start_ledger ? 0n
    : now >= l.end_ledger ? l.total_allocation
    : (l.total_allocation * BigInt(now - l.start_ledger)) / BigInt(l.end_ledger - l.start_ledger);
  return l.frozen_cap !== null && l.frozen_cap < raw ? l.frozen_cap : raw;
}
export function availableNow(l: StreamingLine, now: number): bigint {
  const left = computeVested(l, now) - l.drawn;
  return left > 0n ? left : 0n;
}

const big = (v: unknown) => BigInt(v as bigint | number | string);
const toLine = (l: Record<string, unknown>): StreamingLine => ({
  employee: String(l.employee), total_allocation: big(l.total_allocation), start_ledger: Number(l.start_ledger), cliff_ledger: Number(l.cliff_ledger),
  end_ledger: Number(l.end_ledger), drawn: big(l.drawn), cycle_id: Number(l.cycle_id), active: Boolean(l.active),
  frozen_cap: l.frozen_cap === null || l.frozen_cap === undefined ? null : big(l.frozen_cap),
});

export async function readStreamConfig(vault: string): Promise<StreamConfig> {
  const c = (await read<Record<string, unknown>>(vault, "get_config")).value;
  return {
    sponsor: String(c.sponsor), pool: String(c.pool), debt_asset: String(c.debt_asset), coll_asset: String(c.coll_asset), ref_oracle: String(c.ref_oracle),
    max_oracle_age: big(c.max_oracle_age), max_deviation_bps: big(c.max_deviation_bps), vault_min_stress_hf: big(c.vault_min_stress_hf), shock_bps: big(c.shock_bps),
  };
}
export async function readStream(vault: string, employee: string): Promise<StreamingLine | null> {
  const v = (await read<Record<string, unknown> | null>(vault, "get_stream", addr(employee))).value;
  return v ? toLine(v) : null;
}
export interface StreamQuote { line: StreamingLine; vestedNow: bigint; availableNow: bigint; vaultSafeCapacity: bigint; ledger: number }
/** quote_available from the contract: earned, takeable and what the vault can still safely borrow (max_util included). */
export async function readStreamQuote(vault: string, employee: string): Promise<StreamQuote> {
  const [q, ledger] = await Promise.all([read<Record<string, unknown>>(vault, "quote_available", addr(employee)), server().getLatestLedger()]);
  const v = q.value;
  return { line: toLine(v.line as Record<string, unknown>), vestedNow: big(v.vested_now), availableNow: big(v.available_now), vaultSafeCapacity: big(v.vault_safe_capacity), ledger: ledger.sequence };
}

export interface DrawInput { employee: string; recipient: string; amount: bigint; maxFinalDebt: bigint; txExpiry: number; memoHash: Uint8Array }
export const memoHash = (memo: string): Uint8Array => hash(Buffer.from(memo));
/** Signed guards for a draw: debt cap = debt now plus the amount plus 0.1% (interest accrues until it lands), expiry ~10 minutes. */
export async function drawInput(vault: string, employee: string, recipient: string, amount: bigint, memo: string): Promise<DrawInput> {
  const c = await readStreamConfig(vault);
  const [risk, ledger] = await Promise.all([readRisk(c.pool, vault), server().getLatestLedger()]);
  const debt = (risk.lines.find((l) => l.asset === c.debt_asset)?.debt ?? 0n) + amount;
  return { employee, recipient, amount, maxFinalDebt: debt + debt / 1000n + 1000n, txExpiry: ledger.sequence + DRAW_EXPIRY_LEDGERS, memoHash: memoHash(memo) };
}

// ---------- typed calls (each is one vault call, run through executeCall / useTx) ----------
export interface StreamCall { contract: string; fn: string; args: xdr.ScVal[] }
const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
const u32 = (v: number) => nativeToScVal(v, { type: "u32" });
export interface Cycle { allocation: bigint; start: number; cliff: number; end: number }
const cycle = (c: Cycle) => [i128(c.allocation), u32(c.start), u32(c.cliff), u32(c.end)];

export const streamDepositCall = (vault: string, amount: bigint): StreamCall => ({ contract: vault, fn: "deposit_collateral", args: [i128(amount)] });
export const streamWithdrawCall = (vault: string, amount: bigint): StreamCall => ({ contract: vault, fn: "withdraw_collateral", args: [i128(amount)] });
export const createStreamCall = (vault: string, employee: string, c: Cycle): StreamCall => ({ contract: vault, fn: "create_stream", args: [addr(employee), ...cycle(c)] });
export const rollCycleCall = (vault: string, employee: string, c: Cycle): StreamCall => ({ contract: vault, fn: "roll_cycle", args: [addr(employee), ...cycle(c)] });
/** freezeEarned true keeps what was earned drawable and stops vesting; false revokes at once. */
export const terminateStreamCall = (vault: string, employee: string, freezeEarned: boolean): StreamCall => ({
  contract: vault, fn: "terminate_stream", args: [addr(employee), nativeToScVal(freezeEarned)],
});
export const drawCall = (vault: string, x: DrawInput): StreamCall => ({
  contract: vault, fn: "draw",
  args: [addr(x.employee), addr(x.recipient), i128(x.amount), i128(x.maxFinalDebt), u32(x.txExpiry), xdr.ScVal.scvBytes(Buffer.from(x.memoHash))],
});
export const streamRepayCall = (vault: string, payer: string, amount: bigint): StreamCall => ({ contract: vault, fn: "repay", args: [addr(payer), i128(amount)] });

// ---------- one salary vault per sponsor ----------
/** The constructor argument: a Soroban struct = ScMap with symbol keys in sorted order. */
export function streamConfigScVal(c: StreamConfig): xdr.ScVal {
  const i = (v: bigint) => nativeToScVal(v, { type: "i128" }), a = (v: string) => new Address(v).toScVal();
  const fields: [string, xdr.ScVal][] = [
    ["coll_asset", a(c.coll_asset)], ["debt_asset", a(c.debt_asset)], ["max_deviation_bps", i(c.max_deviation_bps)],
    ["max_oracle_age", nativeToScVal(c.max_oracle_age, { type: "u64" })], ["pool", a(c.pool)], ["ref_oracle", a(c.ref_oracle)],
    ["shock_bps", i(c.shock_bps)], ["sponsor", a(c.sponsor)], ["vault_min_stress_hf", i(c.vault_min_stress_hf)],
  ];
  return xdr.ScVal.scvMap(fields.map(([k, v]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: v })));
}
/** Fixed salt: a wallet's salary vault address is always the same, so it is found again on any device. */
const SALT = hash(Buffer.from("SWITCH salary vault v1"));
export function streamVaultAddress(sponsor: string): string {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
    networkId: hash(Buffer.from(NET.passphrase)),
    contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({ address: new Address(sponsor).toScAddress(), salt: SALT })),
  }));
  return StrKey.encodeContract(hash(preimage.toXDR()));
}
/** Deploy the pinned streaming WASM with the same pool and limits as `template`, `sponsor` as owner. G wallets only. */
export const deployStreamVaultOp = (sponsor: string, wasmHash: string, template: StreamConfig): xdr.Operation =>
  Operation.createCustomContract({ address: new Address(sponsor), salt: SALT, wasmHash: Buffer.from(wasmHash, "hex"), constructorArgs: [streamConfigScVal({ ...template, sponsor })] });

/** Transactions that emitted an event from any of these vaults, within the RPC's recent window (about 7 days). One read, no watcher. */
export async function vaultTxHashes(vaults: string[], lookbackLedgers = 120_000): Promise<string[]> {
  const s = server(), latest = (await s.getLatestLedger()).sequence, window = 9_000;
  const filters = [{ type: "contract" as const, contractIds: vaults.slice(0, 5) }];
  const starts: number[] = [];
  for (let start = Math.max(1, latest - lookbackLedgers); start <= latest; start += window) starts.push(start);
  const pages = await Promise.all(starts.map((start) => s.getEvents({ startLedger: start, endLedger: Math.min(start + window, latest + 1), filters, limit: 1000 }).catch(() => null)));
  return [...new Set(pages.flatMap((p) => p?.events ?? []).sort((a, b) => b.ledger - a.ledger).map((e) => e.txHash))];
}
