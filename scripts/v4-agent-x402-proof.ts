// V4-P6: the Working-Capital Agent closed loop on Testnet, driven through the MCP server exactly as an AI client would.
//   npx tsx scripts/v4-agent-x402-proof.ts setup     sponsor view key, card files, revenue account, older records
//   npx tsx scripts/v4-agent-x402-proof.ts p6        402 -> Policy Critic -> proof -> relay -> data -> repay
//   npx tsx scripts/v4-agent-x402-proof.ts register  send the saved records to another deployment (RELAY_URL)
// Needs `npm run mcp:build` and a running web app (RELAY_URL, default http://localhost:3100). Keys are stellar-cli
// Testnet identities; secrets are never printed. Card files and the view key live outside the repository.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Asset, Contract, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { CardFile } from "../sdk/card";
import { USDC_CLASSIC, hasUsdcTrustline, readRisk, tokenBalance } from "../sdk/credit";
import { viewKeyFromSignature, viewKeyMessage } from "../sdk/memo";
import { NET, fmt, read, server } from "../sdk/positions";
import { u256 } from "../sdk/private";
import { executeClassic, executeOp, trustlineOp } from "../sdk/tx";
import { ACTIVE_DEPTH, MerkleTree, cardLeaf, randomField, type Card } from "../sdk/zk";
import { X402_NETWORK, decodeHeader, encodeHeader, type PaymentRequired } from "../sdk/x402";

const mode = process.argv[2];
const BASE = (process.env.RELAY_URL ?? "http://localhost:3100").replace(/\/$/, "");
const TOOLS = "D:/tools";
const AGENT_CARD = `${TOOLS}/switch-v4-card-agent.json`, WEB_CARD = `${TOOLS}/switch-v4-card-web.json`, PRIVATE = `${TOOLS}/switch-v4-p6.json`;
const CONFIG = "apps/cli/testnet.json";
const USDC1 = 10_000_000n;
const RESOURCE = `${BASE}/api/x402/stellar-alpha`;

const deploy = JSON.parse(readFileSync(CONFIG, "utf8"));
const vault: string = deploy.private.vault, merchant: string = deploy.private.merchant, { USDC } = deploy.assets;
const cli = (...a: string[]) => execFileSync(`${TOOLS}/stellar/stellar.exe`, a, { env: { ...process.env, STELLAR_CONFIG_HOME: "D:\\tools\\stellar-config" } }).toString().trim();
const key = (name: string) => Keypair.fromSecret(cli("keys", "secret", name));
const signer = (kp: Keypair) => async (x: string) => { const t = TransactionBuilder.fromXDR(x, NET.passphrase); t.sign(kp); return t.toXDR(); };
const link = (h: string) => NET.explorer + h;
const usdcAsset = new Asset(USDC_CLASSIC.code, USDC_CLASSIC.issuer);
const save = (file: string, v: unknown) => writeFileSync(file, JSON.stringify(v, null, 2));
function saveConfig(patch: (p: any) => void) {
  const all = JSON.parse(readFileSync(CONFIG, "utf8"));
  patch(all.private);
  writeFileSync(CONFIG, JSON.stringify(all, null, 2) + "\n");
}
async function classic(label: string, op: ReturnType<typeof trustlineOp>, kp: Keypair) {
  const r = await executeClassic(op, kp.publicKey(), signer(kp));
  console.log(`${label}: ${r.status} ${link(r.hash)}`);
  if (r.status !== "confirmed") throw new Error(`${label} failed: ${r.error}`);
  return r.hash;
}
const register = (body: object) => fetch(`${BASE}/api/v4/records`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => `${r.status} ${await r.text()}`);
async function vaultState() {
  const risk = await readRisk(deploy.pools.B, vault);
  return { debt: risk.lines.find((l) => l.asset === USDC)?.debt ?? 0n, hf: risk.health.hf };
}
const showVault = (t: string, s: Awaited<ReturnType<typeof vaultState>>) => console.log(`${t}: vault debt ${fmt(s.debt, 7)} USDC, health factor ${s.hf === null ? "none" : fmt(s.hf, 7)}`);

async function setup() {
  const sponsor = key("sw-payer");
  const view = await viewKeyFromSignature(sponsor.signMessage(viewKeyMessage(vault)));
  saveConfig((p) => { p.viewPublicKey = view.publicKey; });

  if (!existsSync(AGENT_CARD)) {
    // The agent gets card B from Gate 3 (never used). A second card for the browser demo joins the active set.
    const demo = JSON.parse(readFileSync(`${TOOLS}/switch-v4-demo.json`, "utf8"));
    const b = demo.cards.B;
    const ledger = (await server().getLatestLedger()).sequence;
    const agent = { secret: b.secret as string, limit: b.limit as string, expiryLedger: b.expiryLedger as number, slot: b.slot as number };
    const web = { secret: randomField().toString(), limit: (20n * USDC1).toString(), expiryLedger: ledger + 500_000, slot: 3 };
    const leafOf = (c: typeof agent) => cardLeaf({ secret: BigInt(c.secret), limit: BigInt(c.limit), expiryLedger: c.expiryLedger, slot: c.slot } satisfies Card);
    const tree = new MerkleTree(ACTIVE_DEPTH);
    const activeLeaves: Record<string, string> = {};
    for (const c of [agent, web]) { tree.set(c.slot, leafOf(c)); activeLeaves[c.slot] = leafOf(c).toString(); }
    const file = (c: typeof agent, nickname: string): CardFile => ({ vaultId: vault, nickname, ...c, activeLeaves, viewPublicKey: view.publicKey });
    const before = (await read<bigint>(vault, "get_active_root")).value;
    const only = new MerkleTree(ACTIVE_DEPTH); only.set(agent.slot, leafOf(agent));
    if (only.root() !== BigInt(before)) throw new Error("the vault's active card set is not the one Gate 3 left behind");
    const r = await executeOp(new Contract(vault).call("set_active_cards_root", u256(tree.root())), sponsor.publicKey(), signer(sponsor));
    console.log(`sponsor adds the browser demo card (new active_cards_root): ${r.status} ${link(r.hash)}`);
    if (r.status !== "confirmed") throw new Error(r.error);
    saveConfig((p) => { p.proofs.p6CardsRoot = r.hash; });
    save(AGENT_CARD, file(agent, "research-agent"));
    save(WEB_CARD, file(web, "browser-demo"));
  }

  // The agent's revenue account: separate from the card. It only ever holds what the job earned.
  try { cli("keys", "address", "sw-agent-revenue"); } catch { cli("keys", "generate", "sw-agent-revenue", "--network", "testnet", "--fund"); }
  const revenue = key("sw-agent-revenue");
  if (!(await hasUsdcTrustline(revenue.publicKey()))) await classic("revenue account adds a USDC trustline", trustlineOp(usdcAsset), revenue);
  saveConfig((p) => { p.revenue = revenue.publicKey(); });
  save(PRIVATE, { ...(existsSync(PRIVATE) ? JSON.parse(readFileSync(PRIVATE, "utf8")) : {}), viewKey: view.secret });

  // Spends and the repayment made at Gate 3, so the statement covers the vault's whole history (they carry no memo).
  const p = deploy.private.proofs;
  for (const [kind, hash] of [["spend", p.spend1], ["spend", p.spend2], ["repay", p.repay]]) console.log(`record ${kind} ${hash.slice(0, 10)}: ${await register({ kind, hash })}`);
  console.log(`agent card ${AGENT_CARD}\nbrowser card ${WEB_CARD}\nsponsor view key saved in ${PRIVATE}`);
}

async function p6() {
  const revenue = key("sw-agent-revenue");
  const mcp = new Client({ name: "working-capital-agent", version: "1.0.0" });
  await mcp.connect(new StdioClientTransport({
    command: process.execPath, args: ["packages/mcp-server/dist/index.js"], stderr: "inherit",
    env: { PATH: process.env.PATH!, SystemRoot: process.env.SystemRoot ?? "", SWITCH_CARD_FILE: AGENT_CARD, SWITCH_RELAY_URL: `${BASE}/api/relay`, SWITCH_REVENUE_SECRET: revenue.secret() },
  }));
  const tool = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await mcp.callTool({ name, arguments: args }, undefined, { timeout: 180_000 })) as { isError?: boolean; content: { text: string }[] };
    const text = r.content[0].text;
    console.log(`\n> ${name} ${JSON.stringify(args)}\n${text}`);
    if (r.isError) throw new Error(`${name} failed: ${text}`);
    return JSON.parse(text);
  };
  console.log("tools:", (await mcp.listTools()).tools.map((t) => t.name).join(", "));
  const before = await vaultState();
  showVault("before", before);
  await tool("switch_check_budget");

  console.log("\n> the Policy Critic refuses a purchase that cannot pay for itself (nothing is proved or sent)");
  await tool("switch_zk_pay", { recipient: merchant, amount_usdc: "2", expected_revenue_usdc: "1", merchant_name: "Stellar Alpha", category: "data", invoice_id: "negative-margin" });

  const first = await fetch(RESOURCE);
  const terms = decodeHeader<PaymentRequired>(first.headers.get("PAYMENT-REQUIRED") ?? "");
  console.log(`\n(a) GET ${RESOURCE} -> HTTP ${first.status}`, JSON.stringify(terms?.accepts[0]));
  if (first.status !== 402 || !terms) throw new Error("expected HTTP 402");

  const bought = await tool("switch_pay_x402", { url: RESOURCE, expected_revenue_usdc: "2.5", max_amount_usdc: "2", invoice_id: "alpha-0001", notes: "Rate report for a paid research job" });
  if (!bought.ok || !bought.paid) throw new Error("the payment did not complete");
  saveConfig((p) => { p.proofs.p6Spend = bought.transaction; });
  const afterSpend = await vaultState();
  showVault("after the spend", afterSpend);

  // A hash copied from the explorer is not a payment: without the memo and claim secret it unlocks nothing.
  const stolen = await fetch(RESOURCE, { headers: { "PAYMENT-SIGNATURE": encodeHeader({ x402Version: 2, payload: { transaction: bought.transaction, memo: btoa('{"v":1,"vault":"x","epk":"","iv":"","ct":""}'), claimSecret: "11".repeat(32) } }) } });
  console.log(`\nsame hash without the memo and claim secret -> HTTP ${stolen.status}: ${((await stolen.json()) as { error: string }).error} (${X402_NETWORK})`);
  if (stolen.status !== 402) throw new Error("a bare hash must not unlock the data");

  // The job: pick the cheapest pool from the purchased report. Its 2.50 USDC fee is simulated by the test-USDC issuer.
  const best = [...bought.data.pools].sort((x: any, y: any) => parseFloat(x.usdcBorrowApy) - parseFloat(y.usdcBorrowApy))[0];
  console.log(`\n(c) job done: cheapest USDC borrow is pool ${best.pool} at ${best.usdcBorrowApy}`);
  const revenueHash = await classic("client pays the agent 2.50 test USDC (simulated revenue)", Operation.payment({ destination: revenue.publicKey(), asset: usdcAsset, amount: "2.5" }), key("sw-issuer"));
  const repaid = await tool("switch_repay_debt", { amount_usdc: "2.000001", profit_usdc: "0.4" });
  saveConfig((p) => { Object.assign(p.proofs, { p6Revenue: revenueHash, p6Repay: repaid.transaction, p6Profit: repaid.profitTransaction }); });
  console.log(`record repay: ${await register({ kind: "repay", hash: repaid.transaction })}`);
  const after = await vaultState();
  showVault("after the repayment", after);
  console.log(`health factor ${fmt(afterSpend.hf!, 7)} -> ${after.hf === null ? "none" : fmt(after.hf, 7)}; revenue account holds ${fmt(await tokenBalance(USDC, revenue.publicKey()), 7)} USDC`);
  await tool("switch_refinance_scan");
  await mcp.close();
  const records = await (await fetch(`${BASE}/api/v4/records`)).json();
  save(PRIVATE, { ...JSON.parse(readFileSync(PRIVATE, "utf8")), records });
}

async function replayRecords() {
  const { records } = JSON.parse(readFileSync(PRIVATE, "utf8"));
  for (const s of records.spends) console.log(`spend ${s.hash.slice(0, 10)}: ${await register({ kind: "spend", hash: s.hash, memo: s.memo })}`);
  for (const r of records.repayments) console.log(`repay ${r.hash.slice(0, 10)}: ${await register({ kind: "repay", hash: r.hash })}`);
}

const run = { setup, p6, register: replayRecords }[mode as "setup"];
if (!run) { console.error("usage: setup | p6 | register"); process.exit(1); }
await run();
process.exit(0);
