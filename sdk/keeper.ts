// Automatic moves with MoveGuard (contracts/move-guard). The owner of a Passkey Kit smart wallet adds MoveGuard as a
// policy signer limited to the move's contracts and sets a rule; after that any keeper may send SwitchRouter.migrate
// for the wallet with only a Policy signature, and MoveGuard approves it only when the rule holds.
import { Address, Keypair, Operation, StrKey, TransactionBuilder, authorizeEntry, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { NET, addr, getPosition, read, server } from "./positions";
import { quoteFromPosition } from "./risk";
import { intentToScVal, waitForTx, withGuards, type Receipt } from "./tx";

const UNIT = 10_000_000n;
const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const vec = (...v: xdr.ScVal[]) => xdr.ScVal.scvVec(v);
const contractBytes = (c: string) => Buffer.from(StrKey.decodeContract(c));
const struct = (fields: [string, xdr.ScVal][]) =>
  xdr.ScVal.scvMap([...fields].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => new xdr.ScMapEntry({ key: sym(k), val: v })));

export interface Rule { trigger_hf: bigint; min_hf_after: bigint; cooldown: bigint } // health values have 7 decimals
export interface GuardRoute { guard: string; router: string; poolA: string; poolB: string; debt: string; collateral: string }

/** Passkey Kit `SignerKey::Policy(guard)`. */
export const policyKey = (guard: string) => vec(sym("Policy"), addr(guard));
/** Passkey Kit `Signer::Policy(guard, no expiry, limited to these contracts, persistent)`. */
export function policySigner(guard: string, contracts: string[]): xdr.ScVal {
  const limits = vec(xdr.ScVal.scvMap([...new Set(contracts)].sort((a, b) => Buffer.compare(contractBytes(a), contractBytes(b)))
    .map((c) => new xdr.ScMapEntry({ key: addr(c), val: xdr.ScVal.scvVoid() }))));
  return vec(sym("Policy"), addr(guard), vec(xdr.ScVal.scvVoid()), limits, vec(sym("Persistent")));
}
/** The contracts a move touches: the policy signer is limited to exactly these. */
export const moveContracts = (r: GuardRoute) => [r.router, r.poolA, r.poolB, r.collateral];
export const ruleScVal = (r: Rule) => struct([
  ["cooldown", nativeToScVal(r.cooldown, { type: "u64" })],
  ["min_hf_after", nativeToScVal(r.min_hf_after, { type: "i128" })],
  ["trigger_hf", nativeToScVal(r.trigger_hf, { type: "i128" })],
]);
export const DEFAULT_RULE: Rule = { trigger_hf: 12n * UNIT / 10n, min_hf_after: 11n * UNIT / 10n, cooldown: 86_400n };

export interface GuardState { installed: boolean; rule: Rule | null; triggered: boolean }
/** Whether MoveGuard is a signer on the wallet, the wallet's rule, and whether the rule holds right now. */
export async function guardState(guard: string, wallet: string): Promise<GuardState> {
  const [signer, rule, trig] = await Promise.all([
    read<unknown>(wallet, "get_signer", policyKey(guard)).then((r) => r.value !== undefined && r.value !== null).catch(() => false),
    read<{ trigger_hf: bigint; min_hf_after: bigint; cooldown: bigint } | undefined>(guard, "rule", addr(wallet)).then((r) => r.value ?? null).catch(() => null),
    read<boolean>(guard, "triggered", addr(wallet)).then((r) => !!r.value).catch(() => false),
  ]);
  return {
    installed: signer,
    rule: rule ? { trigger_hf: BigInt(rule.trigger_hf), min_hf_after: BigInt(rule.min_hf_after), cooldown: BigInt(rule.cooldown) } : null,
    triggered: trig,
  };
}

/**
 * Sends the move for `wallet` as a keeper: builds the intent from the wallet's position on pool A (the cap on pool B's
 * debt counts what the wallet already owes there), signs the wallet's authorization with only a Policy signature, and
 * pays the fee from `payer`. Throws with the reason when MoveGuard or the router refuses; nothing is sent then.
 */
export async function keeperMove(r: GuardRoute, wallet: string, payer: Keypair): Promise<Receipt> {
  const state = await guardState(r.guard, wallet);
  if (!state.rule) throw new Error("this wallet has no MoveGuard rule");
  if (!state.installed) throw new Error("MoveGuard is not a signer on this wallet");
  if (!state.triggered) throw new Error("the rule does not hold now: health on pool A is above the trigger and the pool is Active");
  const pos = await getPosition(r.poolA, wallet);
  const q = quoteFromPosition(pos);
  if (typeof q === "string") throw new Error(q);
  const onB = (await getPosition(r.poolB, wallet)).lines.find((l) => l.asset === r.debt)?.debt ?? 0n;
  const intent = withGuards({ borrower: wallet, source_pool: r.poolA, dest_pool: r.poolB, repay_cap: q.repay, withdraw_cap: q.withdraw, deposit: q.deposit },
    pos.ledger, { minHf: state.rule.min_hf_after, maxDestDebt: onB + q.repay + 10n });

  const s = server();
  const op = (auth: xdr.SorobanAuthorizationEntry[] = []) => Operation.invokeHostFunction({
    func: xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({ contractAddress: new Address(r.router).toScAddress(), functionName: "migrate", args: [intentToScVal(intent)] })),
    auth,
  });
  const build = async (o: xdr.Operation) => new TransactionBuilder(await s.getAccount(payer.publicKey()), { fee: "1000000", networkPassphrase: NET.passphrase }).addOperation(o).setTimeout(120).build();
  const sim1 = await s.simulateTransaction(await build(op()));
  if (rpc.Api.isSimulationError(sim1)) throw new Error(`the router would refuse: ${sim1.error.slice(0, 200)}`);
  const until = sim1.latestLedger + 100;
  const policy = vec(xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: policyKey(r.guard), val: vec(sym("Policy")) })]));
  const auth = await Promise.all((sim1.result?.auth ?? []).map((e) =>
    e.credentials.type === "sorobanCredentialsSourceAccount" ? e : authorizeEntry(e, async () => ({ signatureScVal: policy }), until, NET.passphrase)));
  const tx = await build(op(auth));
  const sim2 = await s.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim2)) {
    const code = /"contract call failed","policy__"[\s\S]*?"code":(\d+)/.exec(JSON.stringify((sim2.events ?? []).map((ev) => { try { return scValToNative((ev.event.body as xdr.ContractEventBodyV0).v0.data); } catch { return null; } }), (_k, v) => (typeof v === "bigint" ? v.toString() : v)))?.[1];
    throw new Error(code ? `MoveGuard refused: ${GUARD_ERRORS[Number(code)] ?? `error ${code}`}` : `the move would fail: ${sim2.error.slice(0, 200)}`);
  }
  const ready = rpc.assembleTransaction(tx, sim2).build();
  ready.sign(payer);
  const sent = await s.sendTransaction(ready);
  if (sent.status === "ERROR") throw new Error("the network refused the transaction");
  return waitForTx({ hash: sent.hash, validUntil: Number(ready.timeBounds?.maxTime ?? 0) });
}

export const GUARD_ERRORS: Record<number, string> = {
  1: "no rule is set for this wallet", 2: "the rule is out of range", 3: "the signature is not this MoveGuard's",
  4: "the authorization is not exactly one move", 5: "the move does not move the whole loan with enough health after",
  6: "the rule does not hold now", 7: "a move already happened within the cooldown", 8: "the wallet still has MoveGuard as a signer",
};

/**
 * The smart wallets that turned on automatic moves through the app: the passkey relay pays the fee for every call a
 * passkey wallet makes, so the relayer's own transaction history on Horizon lists each `add_signer` of this
 * MoveGuard and each `remove_signer` of it. Returns the wallets whose latest such call added it. Read only.
 */
export async function walletsWithGuard(relayer: string, guard: string, horizon = "https://horizon-testnet.stellar.org", maxPages = 20): Promise<string[]> {
  const latest = new Map<string, boolean>(); // wallet -> on, newest call first
  let url: string | null = `${horizon}/accounts/${relayer}/transactions?order=desc&limit=200`;
  for (let page = 0; url && page < maxPages; page++) {
    const r: Response = await fetch(url, { cache: "no-store" });
    if (!r.ok) throw new Error(`Horizon ${r.status}`);
    const j = (await r.json()) as { _links: { next: { href: string } }; _embedded: { records: { successful: boolean; envelope_xdr: string }[] } };
    for (const t of j._embedded.records) {
      if (!t.successful) continue;
      let op: { func?: xdr.HostFunction } | undefined;
      try { op = (TransactionBuilder.fromXDR(t.envelope_xdr, NET.passphrase) as unknown as { operations: { func?: xdr.HostFunction }[] }).operations[0]; } catch { continue; }
      if (op?.func?.type !== "hostFunctionTypeInvokeContract") continue;
      const call = (op.func as unknown as { invokeContract: { contractAddress: Parameters<typeof Address.fromScAddress>[0]; functionName: string | Buffer; args: xdr.ScVal[] } }).invokeContract;
      const fn = String(call.functionName), arg = call.args[0];
      const wallet = Address.fromScAddress(call.contractAddress).toString();
      if (latest.has(wallet)) continue;
      if ((fn === "add_signer" || fn === "remove_signer") && isGuardPolicy(arg, guard)) latest.set(wallet, fn === "add_signer");
    }
    url = j._embedded.records.length === 200 ? j._links.next.href : null;
  }
  return [...latest].filter(([, on]) => on).map(([w]) => w);
}

/** Whether `v` is `Signer::Policy(guard, ...)` or `SignerKey::Policy(guard)`: a vector that starts with the symbol Policy and this address. */
function isGuardPolicy(v: xdr.ScVal | undefined, guard: string): boolean {
  try {
    const items = (v as unknown as { vec?: xdr.ScVal[] | null } | undefined)?.vec;
    if (!Array.isArray(items) || items.length < 2) return false;
    return scValToNative(items[0]) === "Policy" && Address.fromScVal(items[1]).toString() === guard;
  } catch { return false; }
}
