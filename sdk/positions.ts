// Read a Blend V2 position for an owner. Raw i128 as bigint everywhere, no floats.
import { Account, Address, BASE_FEE, Contract, Networks, TransactionBuilder, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
export const NET = {
  rpcUrl: env.SWITCH_RPC ?? "https://soroban-testnet.stellar.org",
  passphrase: env.SWITCH_PASSPHRASE ?? Networks.TESTNET,
  explorer: "https://stellar.expert/explorer/testnet/tx/",
};
export const server = () => new rpc.Server(NET.rpcUrl);
export type Net = { rpcUrl: string; passphrase: string; explorer: string };
/** Stellar Mainnet, for read only views. Nothing in SWITCH sends a Mainnet transaction. */
export const MAINNET: Net = {
  rpcUrl: env.SWITCH_MAINNET_RPC ?? "https://mainnet.sorobanrpc.com",
  passphrase: Networks.PUBLIC,
  explorer: "https://stellar.expert/explorer/public/tx/",
};

const NULL_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
export const SCALAR_7 = 10_000_000n;
export const SCALAR_12 = 1_000_000_000_000n;

/** Read-only contract call via simulation. Returns the native value and the ledger it was read at. */
export function read<T>(contractId: string, fn: string, ...args: xdr.ScVal[]): Promise<{ value: T; ledger: number }> {
  return readOn<T>(NET, contractId, fn, ...args);
}

/** The same read on a given network (used for the Mainnet views). */
export async function readOn<T>(net: Net, contractId: string, fn: string, ...args: xdr.ScVal[]): Promise<{ value: T; ledger: number }> {
  const tx = new TransactionBuilder(new Account(NULL_ACCOUNT, "0"), { fee: BASE_FEE, networkPassphrase: net.passphrase })
    .addOperation(new Contract(contractId).call(fn, ...args))
    .setTimeout(30)
    .build();
  const sim = await new rpc.Server(net.rpcUrl).simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`${contractId.slice(0, 6)}.${fn}: ${sim.error}`);
  return { value: scValToNative(sim.result!.retval) as T, ledger: sim.latestLedger };
}

export const addr = (a: string) => new Address(a).toScVal();
export const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

export interface ReserveConfig { c_factor: number; decimals: number; index: number; l_factor: number; max_util: number }
export interface ReserveData { b_rate: bigint; b_supply: bigint; d_rate: bigint; d_supply: bigint }
export interface Reserve { asset: string; config: ReserveConfig; data: ReserveData }
interface RawPositions { collateral: Record<string, bigint>; liabilities: Record<string, bigint>; supply: Record<string, bigint> }

export interface Line {
  asset: string;
  index: number;
  decimals: number;
  collateral: bigint; // underlying, rounded down (b-tokens * b_rate)
  debt: bigint; // underlying, rounded up (d-tokens * d_rate)
  cFactor: number;
  lFactor: number;
}
export interface Position { pool: string; owner: string; ledger: number; lines: Line[] }

export async function getReserve(pool: string, asset: string): Promise<Reserve> {
  return (await read<Reserve>(pool, "get_reserve", addr(asset))).value;
}

/** Position of `owner` on `pool`, converted to underlying amounts using on-chain rates (as of last accrual). */
export async function getPosition(pool: string, owner: string): Promise<Position> {
  const [{ value: list }, { value: raw, ledger }] = await Promise.all([
    read<string[]>(pool, "get_reserve_list"),
    read<RawPositions>(pool, "get_positions", addr(owner)),
  ]);
  const used = new Set([...Object.keys(raw.collateral), ...Object.keys(raw.liabilities)].map(Number));
  const lines: Line[] = [];
  for (const index of [...used].sort((a, b) => a - b)) {
    const r = await getReserve(pool, list[index]);
    const b = BigInt(raw.collateral[index] ?? 0n);
    const d = BigInt(raw.liabilities[index] ?? 0n);
    lines.push({
      asset: r.asset,
      index,
      decimals: r.config.decimals,
      collateral: (b * BigInt(r.data.b_rate)) / SCALAR_12,
      debt: ceilDiv(d * BigInt(r.data.d_rate), SCALAR_12),
      cFactor: r.config.c_factor,
      lFactor: r.config.l_factor,
    });
  }
  return { pool, owner, ledger, lines };
}

/** Integer to decimal string, e.g. fmt(3010000000n, 7) = "301.0000000". */
export function fmt(v: bigint, decimals: number): string {
  const neg = v < 0n;
  const s = (neg ? -v : v).toString().padStart(decimals + 1, "0");
  return `${neg ? "-" : ""}${s.slice(0, -decimals)}.${s.slice(-decimals)}`;
}

/** "1.25" -> 12500000n for 7 decimals. Integer string math only; returns null for bad input. */
export function parseUnits(text: string, decimals: number): bigint | null {
  const m = text.trim().match(/^(\d+)(?:\.(\d*))?$/);
  if (!m || (m[2] ?? "").length > decimals) return null;
  return BigInt(m[1]) * 10n ** BigInt(decimals) + BigInt((m[2] ?? "").padEnd(decimals, "0") || "0");
}
