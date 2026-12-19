// V3 Delegated Credit Lines: read a sponsor's vault, quote a delegate's spend, build the six vault calls. Pure bigint, no floats.
// The math is sdk/credit.ts (stressedCapacity, quotePay, quoteRepay): nothing is re-derived here.
import { Address, Operation, StrKey, hash, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import {
  DEFAULT_STRESS, quotePay, quoteRepay, readMarket, readRisk, tokenBalance,
  type Market, type PricedLine, type RepayInput, type RepayQuote, type Risk, type Stress,
} from "./credit";
import { NET, addr, parseUnits, read, server } from "./positions";

/** What the vault pins at deploy (get_config). */
export interface VaultConfig {
  sponsor: string; pool: string; debt_asset: string; coll_asset: string; ref_oracle: string;
  max_oracle_age: bigint; max_deviation_bps: bigint; vault_min_stress_hf: bigint;
}
/** One delegate's line (get_line). `limit` is a cumulative USDC borrow cap and `spent` how much of it is used. */
export interface VaultLine { limit: bigint; spent: bigint; expiry_ledger: number; shock_bps: bigint; min_stress_hf: bigint; active: boolean }

export interface VaultState {
  vault: string; config: VaultConfig; risk: Risk; market: Market;
  vaultUsdc: bigint; // idle USDC in the vault: must stay 0 (every borrow goes straight to the recipient)
  ledger: number; // latest ledger at read time, used for line expiry
}

/** Vault error numbers, as in contracts/delegated-credit-vault. */
export const DELEGATE_ERRORS: Record<number, string> = {
  1: "Unauthorized: this wallet has no credit line on this vault",
  2: "LineRevoked: the sponsor revoked this credit line",
  3: "LineExpired: the credit line or the signed expiry has passed",
  4: "LimitExceeded: the amount is zero or above the remaining limit of this line",
  5: "BadRecipient: the recipient or the line settings are not allowed",
  6: "BadOracle: a pool price is missing, stale or in the future",
  7: "OracleDeviation: the pool oracle disagrees with the independent oracle",
  8: "StressHf: after a price drop the vault would be below the safety floor",
  9: "DebtTooHigh: the vault debt would exceed the signed maximum",
  10: "Reconcile: a balance or collateral check on the vault failed",
};

export const DELEGATE_EXPIRY_LEDGERS = 120; // a signed spend is valid for ~10 minutes
export const LINE_DEFAULT_LEDGERS = 400_000; // default life of a new line: ~23 days at 5s/ledger

// ---------- reads ----------
const big = (v: unknown) => BigInt(v as bigint | number | string);
const toConfig = (c: Record<string, unknown>): VaultConfig => ({
  sponsor: String(c.sponsor), pool: String(c.pool), debt_asset: String(c.debt_asset), coll_asset: String(c.coll_asset), ref_oracle: String(c.ref_oracle),
  max_oracle_age: big(c.max_oracle_age), max_deviation_bps: big(c.max_deviation_bps), vault_min_stress_hf: big(c.vault_min_stress_hf),
});
export const toLine = (l: Record<string, unknown> | null | undefined): VaultLine | null =>
  l ? { limit: big(l.limit), spent: big(l.spent), expiry_ledger: Number(l.expiry_ledger), shock_bps: big(l.shock_bps), min_stress_hf: big(l.min_stress_hf), active: Boolean(l.active) } : null;

/** Live vault state: pinned config, the vault's own Blend position and prices, idle USDC, latest ledger. */
export async function readVaultState(vault: string): Promise<VaultState> {
  const config = toConfig((await read<Record<string, unknown>>(vault, "get_config")).value);
  const [risk, market, vaultUsdc, ledger] = await Promise.all([
    readRisk(config.pool, vault), readMarket(config.pool, config.coll_asset, config.debt_asset), tokenBalance(config.debt_asset, vault), server().getLatestLedger(),
  ]);
  return { vault, config, risk, market, vaultUsdc, ledger: ledger.sequence };
}
export async function readLine(vault: string, delegate: string): Promise<VaultLine | null> {
  return toLine((await read<Record<string, unknown> | null>(vault, "get_line", addr(delegate))).value);
}

// ---------- line status and limits ----------
export type LineStatus = "none" | "revoked" | "expired" | "active";
/** Same order the contract checks: no line, then revoked, then expired. */
export function lineStatus(line: VaultLine | null, ledger: number): LineStatus {
  if (!line) return "none";
  if (!line.active) return "revoked";
  return ledger > line.expiry_ledger ? "expired" : "active";
}
export const remainingLimit = (line: VaultLine): bigint => (line.limit > line.spent ? line.limit - line.spent : 0n);

/** The stress test the contract applies to this line: its own shock, and the higher of the line's and the vault's HF floor. */
export const lineStress = (line: VaultLine, cfg: VaultConfig): Stress => ({
  shockBps: line.shock_bps, minHf: line.min_stress_hf > cfg.vault_min_stress_hf ? line.min_stress_hf : cfg.vault_min_stress_hf,
});

/** Extra USDC the vault could still borrow and keep the line's stressed HF floor (credit.ts quotePay: capacity, pool liquidity). */
export const vaultCapacity = (s: VaultState, stress: Stress): bigint => quotePay(0n, 0n, s.risk.lines, s.market, stress, false).eligible;

/** What a delegate can spend right now: the smaller of the line's remaining limit and the vault's stress capacity. 0 when not active. */
export function effectiveLimit(line: VaultLine | null, ledger: number, capacity: bigint): bigint {
  if (!line || lineStatus(line, ledger) !== "active") return 0n;
  const rem = remainingLimit(line);
  return rem < capacity ? rem : capacity;
}

// ---------- spend quote ----------
export type BlockCode = "amount" | "none" | "revoked" | "expired" | "stale" | "limit" | "capacity" | "recipient";
export interface Block { code: BlockCode; text: string }
export interface SpendQuote {
  status: LineStatus; amount: bigint; remaining: bigint; capacity: bigint; effective: bigint;
  finalDebt: bigint; hfAfter: bigint | null; stressedAfter: bigint | null; blocks: Block[]; ok: boolean;
}
/** Estimate only: the contract re-checks everything (line, oracle freshness and deviation, Blend HF, stressed HF, debt cap) when it runs. */
export function quoteDelegatedSpend(amount: bigint, s: VaultState, line: VaultLine | null, recipient?: string): SpendQuote {
  const status = lineStatus(line, s.ledger);
  const stress = line ? lineStress(line, s.config) : DEFAULT_STRESS;
  const q = quotePay(amount, 0n, s.risk.lines, s.market, stress, false); // the vault holds no cash: the whole amount is borrowed
  const remaining = line ? remainingLimit(line) : 0n;
  const effective = effectiveLimit(line, s.ledger, q.eligible);
  const blocks: Block[] = [];
  if (amount <= 0n) blocks.push({ code: "amount", text: "Enter an amount above zero." });
  if (status === "none") blocks.push({ code: "none", text: "This wallet has no credit line on this vault." });
  if (status === "revoked") blocks.push({ code: "revoked", text: "The sponsor revoked this credit line." });
  if (status === "expired") blocks.push({ code: "expired", text: `This credit line expired at ledger ${line!.expiry_ledger}.` });
  const ageSec = s.market.ageSec;
  if (!s.market.usable || (ageSec !== null && ageSec > s.config.max_oracle_age)) blocks.push({ code: "stale", text: `Pool prices are not usable right now (${s.market.why ?? `${ageSec}s old`}).` });
  if (line && status === "active" && amount > remaining) blocks.push({ code: "limit", text: "That is above the remaining limit of this line." });
  else if (amount > 0n && status === "active" && amount > q.eligible) blocks.push({ code: "capacity", text: "The vault cannot safely lend that much: its health after a price drop would fall below the floor." });
  if (recipient !== undefined && (recipient === s.vault || recipient === s.config.pool)) blocks.push({ code: "recipient", text: "The vault and its pool cannot be a recipient." });
  return { status, amount, remaining, capacity: q.eligible, effective, finalDebt: q.finalDebt, hfAfter: q.hfAfter, stressedAfter: q.stressedAfter, blocks, ok: blocks.length === 0 };
}

// ---------- Cashflow Shield on the vault's debt ----------
/** RepayInput for the vault's debt line (target HF, payer's USDC as spendable). null when the vault has no debt priced. */
export function vaultRepayInput(s: VaultState, spendable: bigint, o: { targetHf: bigint; protectedCash?: bigint; limit?: bigint }): RepayInput | null {
  const l: PricedLine | undefined = s.risk.lines.find((x) => x.asset === s.config.debt_asset && x.debt > 0n);
  if (!l) return null;
  return { debt: l.debt, decimals: l.decimals, price: l.price, lFactor: l.lFactor, C: s.risk.health.C, targetHf: o.targetHf, spendable, protectedCash: o.protectedCash, limit: o.limit };
}
export const quoteVaultRepay = (s: VaultState, spendable: bigint, o: { targetHf: bigint; protectedCash?: bigint; limit?: bigint }): RepayQuote | null => {
  const i = vaultRepayInput(s, spendable, o);
  return i ? quoteRepay(i) : null;
};

// ---------- typed transaction builders (each is one vault call, run through executeCall / useTx) ----------
export interface Call { contract: string; fn: string; args: xdr.ScVal[] }
const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
const u32 = (v: number) => nativeToScVal(v, { type: "u32" });

export const depositCall = (vault: string, amount: bigint): Call => ({ contract: vault, fn: "deposit_collateral", args: [i128(amount)] });
export const withdrawCall = (vault: string, amount: bigint): Call => ({ contract: vault, fn: "withdraw_collateral", args: [i128(amount)] });
export interface GrantInput { delegate: string; limit: bigint; expiryLedger: number; shockBps?: bigint; minStressHf?: bigint; resetSpent?: boolean }
export const grantCall = (vault: string, g: GrantInput): Call => ({
  contract: vault, fn: "grant_line",
  args: [addr(g.delegate), i128(g.limit), u32(g.expiryLedger), i128(g.shockBps ?? DEFAULT_STRESS.shockBps), i128(g.minStressHf ?? DEFAULT_STRESS.minHf), nativeToScVal(g.resetSpent ?? false)],
});
export const revokeCall = (vault: string, delegate: string): Call => ({ contract: vault, fn: "revoke_line", args: [addr(delegate)] });
export interface SpendInput { delegate: string; recipient: string; amount: bigint; maxFinalDebt: bigint; txExpiry: number }
export const spendCall = (vault: string, x: SpendInput): Call => ({
  contract: vault, fn: "spend", args: [addr(x.delegate), addr(x.recipient), i128(x.amount), i128(x.maxFinalDebt), u32(x.txExpiry)],
});
export const repayCall = (vault: string, payer: string, amount: bigint): Call => ({ contract: vault, fn: "repay", args: [addr(payer), i128(amount)] });

/** Signed guards for a spend: debt cap = quoted final debt plus 0.1% + 0.0001 USDC (interest accrues until it lands), expiry ~10 minutes. */
export function spendInput(delegate: string, recipient: string, q: SpendQuote, ledger: number): SpendInput {
  return { delegate, recipient, amount: q.amount, maxFinalDebt: q.finalDebt + q.finalDebt / 1000n + 1000n, txExpiry: ledger + DELEGATE_EXPIRY_LEDGERS };
}

// ---------- pay links: /app/cards?vault=C...&to=G...&amount=12.5&label=Coffee ----------
export interface PayLink { vault?: string; to?: string; amount?: string; label?: string }
const validAddr = (a: string) => StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a);
export function payLinkQuery(p: PayLink): string {
  const q = new URLSearchParams();
  if (p.vault) q.set("vault", p.vault);
  if (p.to) q.set("to", p.to);
  if (p.amount) q.set("amount", p.amount);
  if (p.label) q.set("label", p.label.slice(0, 40));
  return q.toString();
}
/** Reads a pay link, dropping anything that is not a valid address or amount: a link can prefill the form but never sends anything. */
export function parsePayLink(search: string): PayLink {
  const q = new URLSearchParams(search);
  const out: PayLink = {};
  const vault = q.get("vault"), to = q.get("to"), amount = q.get("amount"), label = q.get("label");
  if (vault && StrKey.isValidContract(vault)) out.vault = vault;
  if (to && validAddr(to)) out.to = to;
  if (amount && (parseUnits(amount, 7) ?? 0n) > 0n) out.amount = amount;
  if (label) out.label = label.replace(/[\u0000-\u001f<>]/g, "").slice(0, 40);
  return out;
}

// ---------- one vault per owner ----------
/** Fixed salt: a wallet's vault address is always the same, so it can be found again on any device. */
const VAULT_SALT = hash(Buffer.from("SWITCH credit vault v1"));
/** The vault contract's constructor argument, a Soroban struct = ScMap with symbol keys in sorted order. */
export function vaultConfigScVal(c: VaultConfig): xdr.ScVal {
  const fields: [string, xdr.ScVal][] = [
    ["coll_asset", new Address(c.coll_asset).toScVal()],
    ["debt_asset", new Address(c.debt_asset).toScVal()],
    ["max_deviation_bps", nativeToScVal(c.max_deviation_bps, { type: "i128" })],
    ["max_oracle_age", nativeToScVal(c.max_oracle_age, { type: "u64" })],
    ["pool", new Address(c.pool).toScVal()],
    ["ref_oracle", new Address(c.ref_oracle).toScVal()],
    ["sponsor", new Address(c.sponsor).toScVal()],
    ["vault_min_stress_hf", nativeToScVal(c.vault_min_stress_hf, { type: "i128" })],
  ];
  return xdr.ScVal.scvMap(fields.map(([k, v]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: v })));
}
/** The address the owner's vault will have once deployed (computed, nothing is read from the network). */
/** A smart wallet cannot sign a deploy, so the app's fee account (`deployer`) creates its vault at an address fixed by the owner. */
const vaultSlot = (owner: string, deployer?: string) => deployer
  ? { address: new Address(deployer), salt: Buffer.from(hash(Buffer.from(owner))) }
  : { address: new Address(owner), salt: VAULT_SALT };
export function vaultAddressFor(owner: string, deployer?: string): string {
  const { address, salt } = vaultSlot(owner, deployer);
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
    networkId: hash(Buffer.from(NET.passphrase)),
    contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({ address: address.toScAddress(), salt })),
  }));
  return StrKey.encodeContract(hash(preimage.toXDR()));
}
/** Deploy a new instance of the pinned vault WASM for `owner`, with the same pool and limits as `template` but `owner` as sponsor. */
export const deployVaultOp = (owner: string, wasmHash: string, template: VaultConfig, deployer?: string): xdr.Operation =>
  Operation.createCustomContract({ ...vaultSlot(owner, deployer), wasmHash: Buffer.from(wasmHash, "hex"), constructorArgs: [vaultConfigScVal({ ...template, sponsor: owner })] });
/** True when the owner's vault already exists on chain. */
export const vaultExists = (vault: string): Promise<boolean> => read(vault, "get_config").then(() => true, () => false);

// ---------- finding and reading lines from chain events ----------
const EVENT_WINDOW = 9_000;
export interface LineEvent { vault: string; kind: "granted" | "revoked" | "spent"; hash: string; ledger: number; at: string; amount?: bigint; recipient?: string }

/** Vault events about one delegate (granted, revoked, spent), newest first. Topic-filtered, so the node does the searching. */
export async function lineEvents(delegate: string, vaults?: string[], lookbackLedgers = 120_000): Promise<LineEvent[]> {
  const s = server();
  const latest = (await s.getLatestLedger()).sequence;
  const topics = [["*", addr(delegate).toXDR("base64")]];
  const filters = [{ type: "contract" as const, ...(vaults && vaults.length ? { contractIds: vaults.slice(0, 5) } : {}), topics }];
  const starts: number[] = [];
  for (let start = Math.max(1, latest - lookbackLedgers); start <= latest; start += EVENT_WINDOW) starts.push(start);
  const pages = await Promise.all(starts.map((start) =>
    s.getEvents({ startLedger: start, endLedger: Math.min(start + EVENT_WINDOW, latest + 1), filters, limit: 1000 }).catch(() => null)));
  const out: LineEvent[] = [];
  for (const page of pages) for (const e of page?.events ?? []) {
    const name = String(scValToNative(e.topic[0]));
    const kind = name === "line_granted" ? "granted" : name === "line_revoked" ? "revoked" : name === "delegated_spend" ? "spent" : null;
    if (!kind) continue;
    const d = (scValToNative(e.value) ?? {}) as Record<string, unknown>;
    out.push({ vault: String(e.contractId), kind, hash: e.txHash, ledger: e.ledger, at: e.ledgerClosedAt, amount: d.amount !== undefined ? BigInt(d.amount as bigint) : d.limit !== undefined ? BigInt(d.limit as bigint) : undefined, recipient: d.recipient ? String(d.recipient) : undefined });
  }
  return out.sort((a, b) => b.ledger - a.ledger);
}

const hex = (h: any): string => Buffer.from(typeof h?.toXDR === "function" ? h.toXDR() : h).toString("hex"); // eslint-disable-line @typescript-eslint/no-explicit-any
/** True when the contract is an instance of the pinned vault WASM (so a lookalike contract cannot show a fake card). */
export async function vaultIsPinned(vault: string, wasmHash: string): Promise<boolean> {
  try {
    const key = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(vault).toScAddress(), key: xdr.ScVal.scvLedgerKeyContractInstance(), durability: xdr.ContractDataDurability.persistent }));
    const r = await server().getLedgerEntries(key);
    // The SDK exposes these either as getters or as properties depending on the XDR build, so accept both.
    const get = (o: any, k: string): any => (typeof o?.[k] === "function" ? o[k]() : o?.[k]); // eslint-disable-line @typescript-eslint/no-explicit-any
    const ex = get(get(get(get(r.entries[0]?.val, "contractData"), "val"), "instance"), "executable");
    return !!ex && (get(ex, "type") === "contractExecutableWasm" || get(ex, "switch")?.name === "contractExecutableWasm") && hex(get(ex, "wasmHash")) === wasmHash;
  } catch { return false; }
}

/** Vaults that issued a credit line to this wallet, newest first, found from on-chain LineGranted events. */
export async function findVaultsFor(delegate: string, wasmHash: string): Promise<string[]> {
  const seen: string[] = [];
  for (const e of await lineEvents(delegate)) if (e.kind === "granted" && !seen.includes(e.vault)) seen.push(e.vault);
  const ok = await Promise.all(seen.map((v) => vaultIsPinned(v, wasmHash)));
  return seen.filter((_, i) => ok[i]);
}
