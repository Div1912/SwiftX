// Encrypted spend and repayment records of the pinned vault. A record is accepted only after the chain confirms it:
// a memo must hash to the memo_hash inside that spend, so nobody can attach a different one.
import { rpc, scValToNative } from "@stellar/stellar-sdk";
import { contractEvents, decodeCall, decodeZkSpend, fetchTx } from "../../../sdk/private";
import { fromB64, parseEnvelope, sha256Hex } from "../../../sdk/memo";
import { read, addr, server } from "../../../sdk/positions";
import { poolRates } from "../../../sdk/discover";
import deploy from "../../cli/testnet.json";
import { serverStore, type Store, type StoredSpend } from "./store";

export const VAULT = (deploy as { private?: { vault?: string } }).private?.vault;
const USDC = deploy.assets.USDC, XLM = deploy.assets.XLM, POOL = deploy.pools.B;

/** Debt, rate and health at confirmation time. RPC forgets events after about 7 days, so keep them with the record. */
export async function snapshot(row: StoredSpend, result: rpc.Api.GetSuccessfulTransactionResponse): Promise<StoredSpend> {
  const spend = contractEvents(result, row.vaultId, "private_spend")[0]?.data as { new_debt?: bigint; stressed_hf?: bigint } | undefined;
  const out = { ...row, newDebt: spend?.new_debt?.toString(), stressedHf: spend?.stressed_hf?.toString() };
  try {
    const [rates, reserve] = await Promise.all([poolRates(POOL, USDC, XLM), read<{ data: { d_rate: bigint } }>(POOL, "get_reserve", addr(USDC))]);
    return { ...out, borrowApy: rates.borrowApy.toString(), dRate: reserve.value.data.d_rate.toString() };
  } catch { return out; }
}
export const saveSpend = async (row: StoredSpend, result: rpc.Api.GetSuccessfulTransactionResponse) => serverStore().putSpend(await snapshot(row, result));

export interface RecordsDeps { vaultId: string | undefined; store: Store; server: rpc.Server; fetchTx: typeof fetchTx }

export async function registerRecord(body: unknown, d: RecordsDeps): Promise<{ status: number; body: object }> {
  const no = (status: number, error: string) => ({ status, body: { error } });
  const { kind, hash, memo } = (body ?? {}) as { kind?: unknown; hash?: unknown; memo?: unknown };
  if (!d.vaultId) return no(503, "no vault is configured");
  if ((kind !== "spend" && kind !== "repay") || typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) return no(400, "kind must be spend or repay, with a 64 hex character hash");
  if (memo !== undefined && (typeof memo !== "string" || memo.length > 4096)) return no(400, "memo must be a base64 envelope of at most 4096 characters");
  const tx = await d.fetchTx(d.server, hash);
  if (!tx) return no(404, "transaction not found on Testnet");
  const call = decodeCall(tx.envelope);
  if (!tx.successful || !call || call.contract !== d.vaultId) return no(422, "not a successful call to this vault");
  const result = tx.via === "rpc" ? await d.server.getTransaction(hash) : null;
  const ok = result && result.status === "SUCCESS" ? result : null;

  if (kind === "spend") {
    const spend = decodeZkSpend(tx.envelope);
    if (!spend) return no(422, "not a zk_spend");
    if (memo !== undefined) {
      try { const bytes = fromB64(memo as string); parseEnvelope(bytes); if ((await sha256Hex(bytes)) !== spend.memoHash) throw new Error(); }
      catch { return no(422, "memo does not match the on-chain memo_hash"); }
    }
    const row: StoredSpend = { hash, vaultId: d.vaultId, memoHash: spend.memoHash, memo: memo as string | undefined, ledger: tx.ledger };
    const spendEvent = ok ? (contractEvents(ok, d.vaultId, "private_spend")[0]?.data as { new_debt?: bigint; stressed_hf?: bigint } | undefined) : undefined;
    // Rates read now would not be the rates at spend time, so only the event's own figures are recorded here.
    await d.store.putSpend({ ...row, newDebt: spendEvent?.new_debt?.toString(), stressedHf: spendEvent?.stressed_hf?.toString() });
    return { status: 200, body: { ok: true } };
  }
  if (call.fn !== "repay" || call.args.length !== 2) return no(422, "not a vault repay");
  const payer = String(scValToNative(call.args[0])), asked = BigInt(scValToNative(call.args[1]) as bigint);
  // Blend refunds anything above the debt, so count the USDC that actually stayed in the pool.
  let amount = asked;
  if (ok) {
    let net = 0n;
    for (const e of contractEvents(ok, USDC, "transfer")) {
      const [from, to] = e.topics as [string, string];
      const v = typeof e.data === "bigint" ? e.data : BigInt((e.data as { amount: bigint }).amount);
      if (from === payer && to === POOL) net += v;
      if (from === POOL && to === payer) net -= v;
    }
    if (net > 0n && net <= asked) amount = net;
  }
  await d.store.putRepay({ hash, vaultId: d.vaultId, payer, amount: amount.toString(), ledger: tx.ledger });
  return { status: 200, body: { ok: true, amount: amount.toString() } };
}

export const recordsDeps = (): RecordsDeps => ({ vaultId: VAULT, store: serverStore(), server: server(), fetchTx });
