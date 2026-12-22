// The SWITCH tools for AI agents. Card tools: the agent holds only a card file (card secret), no XLM, no USDC, no sponsor
// key; a revenue key is optional and only needed to repay from the agent's own earnings. Loan tools: the agent can read
// any Blend position and act as a keeper for a smart wallet, but it holds no key of that wallet. MoveGuard on chain
// approves only the one move the owner's rule allows, so the worst a wrong or tricked agent can do is be refused.
import { Keypair, Asset, Operation, TransactionBuilder, Networks } from "@stellar/stellar-sdk";
import { promises as fs } from "node:fs";
import deploy from "../../../apps/cli/testnet.json";
import { checkBudget, payX402, zkPay, type AgentEnv } from "../../../sdk/agent";
import { exitReport, type ExitLine } from "../../../sdk/exit";
import { guardState, keeperMove, type GuardRoute } from "../../../sdk/keeper";
import type { CardFile } from "../../../sdk/card";
import type { CriticPolicy } from "../../../sdk/critic";
import { USDC_CLASSIC, tokenBalance } from "../../../sdk/credit";
import { poolRates } from "../../../sdk/discover";
import { NET, addr, fmt, getPosition, parseUnits, server } from "../../../sdk/positions";
import { i128 } from "../../../sdk/private";
import { executeCall, executeClassic } from "../../../sdk/tx";

export interface ServerConfig { cardFile?: string; relayUrl: string; artifacts: { wasm: string; zkey: string }; policy: CriticPolicy; revenueSecret?: string; keeperSecret?: string }

const units = (text: string, what: string) => {
  const v = parseUnits(text, 7);
  if (v === null || v <= 0n) throw new Error(`${what} must be a positive USDC amount with up to 7 decimals`);
  return v;
};
export const usdc = (v: bigint) => `${fmt(v, 7)} USDC`;

export function configFrom(env: Record<string, string | undefined>, defaultZkDir: string): ServerConfig {
  const int = (v: string | undefined, d: number) => { const n = v === undefined ? d : Number(v); if (!Number.isInteger(n) || n < 0) throw new Error(`not a whole number: ${v}`); return n; };
  const zk = env.SWITCH_ZK_DIR ?? defaultZkDir;
  return {
    cardFile: env.SWITCH_CARD_FILE,
    relayUrl: env.SWITCH_RELAY_URL ?? "http://localhost:3000/api/relay",
    artifacts: { wasm: `${zk}/private_spend.wasm`, zkey: `${zk}/private_spend.zkey` },
    policy: {
      allowedMerchants: (env.SWITCH_ALLOWED_MERCHANTS ?? deploy.private.merchant).split(",").map((s) => s.trim()).filter(Boolean),
      maxSingleTx: units(env.SWITCH_MAX_TX_USDC ?? "5", "SWITCH_MAX_TX_USDC"),
      burstMax: int(env.SWITCH_BURST_MAX, 3), burstWindowSec: int(env.SWITCH_BURST_WINDOW_SEC, 600), minMarginBps: int(env.SWITCH_MIN_MARGIN_BPS, 500),
    },
    revenueSecret: env.SWITCH_REVENUE_SECRET,
    keeperSecret: env.SWITCH_KEEPER_SECRET,
  };
}

/** The card file is the agent's only state; replace it atomically so a crash cannot leave half of it. */
export const cardStore = (file: string) => ({
  loadCard: async () => JSON.parse(await fs.readFile(file, "utf8")) as CardFile,
  saveCard: async (c: CardFile) => { await fs.writeFile(`${file}.tmp`, JSON.stringify(c, null, 2), { mode: 0o600 }); await fs.rename(`${file}.tmp`, file); },
});

export const agentEnv = (c: ServerConfig, extra: Partial<AgentEnv> = {}): AgentEnv => {
  if (!c.cardFile) throw new Error("this server has no card (SWITCH_CARD_FILE): set it to the card file the sponsor gave this agent");
  return {
  vaultId: deploy.private.vault, pool: deploy.pools.B, debtAsset: deploy.assets.USDC, networkPassphrase: NET.passphrase,
  relayUrl: c.relayUrl, artifacts: c.artifacts, server: server(), policy: c.policy, ...cardStore(c.cardFile),
  log: (l) => console.error(`[switch] ${l}`), ...extra,
  };
};

/** The route MoveGuard guards on Testnet (router v4, pool A to pool B, USDC debt, XLM collateral). */
export const moveRoute: GuardRoute = { guard: deploy.moveGuard.contract, router: deploy.router, poolA: deploy.pools.A, poolB: deploy.pools.B, debt: deploy.assets.USDC, collateral: deploy.assets.XLM };
const health = (v: bigint | null) => (v === null ? null : fmt(v, 7));
const lines = (l: ExitLine[]) => l.map((x) => ({ asset: x.symbol, amount: fmt(x.amount, 7), usd: fmt(x.usd, 7) }));
const apy = (v: bigint | null) => (v === null ? null : `${fmt(v * 100n, 7)}%`);

export interface Actions {
  checkBudget: typeof checkBudget; zkPay: typeof zkPay; payX402: typeof payX402;
  repay: (secret: string, amount: bigint, sweep: bigint) => Promise<object>;
  scan: () => Promise<object>;
  exit?: typeof exitReport; guard?: typeof guardState; move?: typeof keeperMove;
}

/** Repay the vault from the agent's revenue account, then optionally send profit to the sponsor. */
async function repay(secret: string, amount: bigint, sweep: bigint): Promise<object> {
  const key = Keypair.fromSecret(secret), me = key.publicKey();
  const have = await tokenBalance(deploy.assets.USDC, me);
  if (have < amount + sweep) throw new Error(`the revenue account holds ${usdc(have)}, less than ${usdc(amount + sweep)}`);
  const sign = async (xdr: string) => { const t = TransactionBuilder.fromXDR(xdr, Networks.TESTNET); t.sign(key); return t.toXDR(); };
  const paid = await executeCall(deploy.private.vault, "repay", [addr(me), i128(amount)], me, sign);
  if (paid.status !== "confirmed") throw new Error(paid.error ?? "the repayment did not go through");
  const out = { repaid: usdc(amount), transaction: paid.hash, explorer: paid.explorer };
  if (sweep === 0n) return out;
  const swept = await executeClassic(Operation.payment({ destination: deploy.private.sponsor, asset: new Asset(USDC_CLASSIC.code, USDC_CLASSIC.issuer), amount: fmt(sweep, 7) }), me, sign);
  return { ...out, profitSent: swept.status === "confirmed" ? usdc(sweep) : "not sent", profitTransaction: swept.hash, ...(swept.status === "confirmed" ? {} : { profitError: swept.error }) };
}

/** Borrow rates across the pinned pools against the vault's debt. Advisory: the vault has no migrate entry. */
async function scan(): Promise<object> {
  const { assets, pools, private: v4 } = deploy;
  const [rates, position] = await Promise.all([
    Promise.all(Object.entries(pools).map(async ([name, id]) => ({ name, id, r: await poolRates(id, assets.USDC, assets.XLM) }))),
    getPosition(pools.B, v4.vault),
  ]);
  const debt = position.lines.find((l) => l.asset === assets.USDC)?.debt ?? 0n;
  const current = rates.find((r) => r.id === pools.B)!.r.borrowApy;
  return {
    vaultPool: "B", vaultDebt: usdc(debt),
    pools: rates.map(({ name, id, r }) => ({ pool: name, id, borrowApyPercent: fmt(r.borrowApy * 100n, 7), savingPerYear: usdc(current > r.borrowApy ? (debt * (current - r.borrowApy)) / 1_0000000n : 0n) })),
    note: "PrivateCreditVault has no migrate entry, so SwitchRouter cannot refinance it. To move, repay here and open a vault on the cheaper pool.",
  };
}

export const realActions: Actions = { checkBudget, zkPay, payX402, repay, scan, exit: exitReport, guard: guardState, move: keeperMove };

/** Tool handlers, separate from the transport so they can be tested. */
export function createTools(c: ServerConfig, a: Actions = realActions, env: () => AgentEnv = () => agentEnv(c)) {
  return {
    async switch_check_budget() {
      const b = await a.checkBudget(env());
      return {
        cardStatus: b.cardStatus, cardRemaining: usdc(b.cardRemaining), cardLimit: usdc(b.cardLimit), vaultHeadroom: usdc(b.vaultHeadroom),
        effectiveSpendable: usdc(b.effectiveSpendable), expiryLedger: b.expiryLedger, ledger: b.ledger, maxSinglePayment: usdc(c.policy.maxSingleTx), allowedMerchants: c.policy.allowedMerchants,
      };
    },
    async switch_zk_pay(i: { recipient: string; amount_usdc: string; expected_revenue_usdc: string; merchant_name: string; category: string; invoice_id: string; notes?: string }) {
      const r = await a.zkPay(env(), { recipient: i.recipient, amount: units(i.amount_usdc, "amount_usdc"), expectedRevenue: units(i.expected_revenue_usdc, "expected_revenue_usdc"), merchantName: i.merchant_name, category: i.category, invoiceId: i.invoice_id, notes: i.notes });
      if (!r.ok) return { paid: false, stage: r.stage, error: r.error, transaction: r.transaction };
      return { paid: true, transaction: r.transaction, memoHash: r.memoHash, marginBps: r.verdict.marginBps, proveMs: r.proveMs, memoStored: r.memoStored };
    },
    async switch_pay_x402(i: { url: string; expected_revenue_usdc: string; max_amount_usdc?: string; invoice_id?: string; notes?: string }) {
      const url = new URL(i.url);
      if (url.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) throw new Error("url must use https");
      const r = await a.payX402(env(), { url: url.href, expectedRevenue: units(i.expected_revenue_usdc, "expected_revenue_usdc"), maxAmount: i.max_amount_usdc ? units(i.max_amount_usdc, "max_amount_usdc") : undefined, invoiceId: i.invoice_id, notes: i.notes });
      return r.ok ? { ok: true, paid: r.paid, amount: usdc(r.amount), transaction: r.transaction, data: r.data } : { ok: false, stage: r.stage, error: r.error, transaction: r.transaction };
    },
    async switch_repay_debt(i: { amount_usdc: string; profit_usdc?: string }) {
      if (!c.revenueSecret) throw new Error("this server has no revenue key (SWITCH_REVENUE_SECRET). Anyone can repay the vault: the sponsor or your treasury can call repay.");
      return a.repay(c.revenueSecret, units(i.amount_usdc, "amount_usdc"), i.profit_usdc ? units(i.profit_usdc, "profit_usdc") : 0n);
    },
    async switch_refinance_scan() { return a.scan(); },
    async switch_exit_plan(i: { account: string }) {
      const r = await (a.exit ?? exitReport)(i.account);
      return {
        network: "mainnet", account: r.account, ledger: r.ledger, openPools: r.openPools,
        positions: r.positions.map((p) => ({
          pool: p.name, poolId: p.pool, status: p.status, open: p.open, health: health(p.health), debt: lines(p.debt), collateral: lines(p.collateral), advice: p.advice,
          move: p.move && { to: p.move.toName, toId: p.move.to, flashLoan: lines(p.move.flashLoan), healthAfter: health(p.move.healthAfter), borrowApyNow: apy(p.move.apyNow), borrowApyAfter: apy(p.move.apyAfter), oneMove: p.move.oneMove, blockers: p.move.blockers },
        })),
        note: "Read only. SWITCH sends nothing on Mainnet; amounts have 7 decimals and usd comes from each pool's own oracle.",
      };
    },
    async switch_guard_state(i: { wallet: string }) {
      const st = await (a.guard ?? guardState)(moveRoute.guard, i.wallet);
      return {
        network: "testnet", moveGuard: moveRoute.guard, wallet: i.wallet, installed: st.installed, triggered: st.triggered,
        rule: st.rule && { moveWhenHealthBelow: health(st.rule.trigger_hf), minHealthAfter: health(st.rule.min_hf_after), cooldownSeconds: Number(st.rule.cooldown) },
        canMoveNow: st.installed && !!st.rule && st.triggered,
      };
    },
    async switch_keeper_move(i: { wallet: string }) {
      if (!c.keeperSecret) throw new Error("this server has no keeper key (SWITCH_KEEPER_SECRET): a Testnet account that pays the fee. It needs no key of the wallet.");
      try {
        const r = await (a.move ?? keeperMove)(moveRoute, i.wallet, Keypair.fromSecret(c.keeperSecret));
        return r.status === "confirmed" ? { moved: true, transaction: r.hash, explorer: r.explorer } : { moved: false, transaction: r.hash, error: r.error };
      } catch (e) {
        return { moved: false, refused: (e as Error).message.slice(0, 200) };
      }
    },
  };
}
export type Tools = ReturnType<typeof createTools>;
