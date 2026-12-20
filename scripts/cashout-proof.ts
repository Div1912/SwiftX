// Testnet proof for V5 Phase 2, run against a local or deployed app: npx tsx scripts/cashout-proof.ts [http://localhost:3000]
// A) Gaian bank QR (sample VietQR): quote -> V2 borrow_and_pay into the settlement wallet -> order -> replay refused.
// B) INR to UPI: quote -> V5 salary-stream draw into the settlement wallet (memo hash on chain) -> confirm -> replay refused.
// Signs with stellar-cli test keys; secrets are never printed. The fiat leg is simulated.
import { execFileSync } from "node:child_process";
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import deploy from "../apps/cli/testnet.json" with { type: "json" };
import { SAMPLE_QRS } from "../apps/web/lib/emvco";
import { CREDIT_EXPIRY_LEDGERS, DEFAULT_STRESS, creditPayToScVal, quotePay, readMarket, readRisk, type CreditPayIntent } from "../sdk/credit";
import { encryptMemo, sha256Hex, toB64 } from "../sdk/memo";
import { NET, fmt, server } from "../sdk/positions";
import { STREAM_ERRORS, drawCall, drawInput } from "../sdk/streaming";
import { CREDIT_ERRORS, executeCall, type Receipt } from "../sdk/tx";

const APP = process.argv[2] ?? "http://localhost:3000";
const env = { ...process.env, STELLAR_CONFIG_HOME: "D:\\tools\\stellar-config" };
const key = (name: string) => Keypair.fromSecret(execFileSync("D:/tools/stellar/stellar.exe", ["keys", "secret", name], { env }).toString().trim());
const signer = (kp: Keypair) => async (x: string) => { const t = TransactionBuilder.fromXDR(x, NET.passphrase); t.sign(kp); return t.toXDR(); };
const borrower = key("sw-borrower5"), employee = key("sw-delegate");
const { USDC, XLM } = deploy.assets, pool = deploy.pools.B;

async function post(path: string, body: object, expect = 200) {
  const r = await fetch(APP + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = (await r.json()) as Record<string, string>;
  if (r.status !== expect) throw new Error(`${path} answered ${r.status}: ${j.error}`);
  return j;
}
const need = (r: Receipt, what: string) => { console.log(`${what}: ${r.status} ${r.hash} ledger ${r.ledger} ${r.error ?? ""}`); if (r.status !== "confirmed") throw new Error(`${what} failed`); return r.hash; };
const sealedFor = async (quoteId: string, notes: string) => {
  const s = await encryptMemo(deploy.cashout.viewPublicKey, quoteId, { merchantName: "V5 proof", category: "Cash-out", invoiceId: quoteId, cardNickname: "proof", notes, timestamp: new Date().toISOString() });
  return { text: new TextDecoder().decode(s.envelope), b64: toB64(s.envelope), hash: await sha256Hex(s.envelope) };
};
const show = (tag: string, r: Record<string, string>) => console.log(`${tag}: ${r.status} ${r.payout_ref} | ${r.fiat_currency} ${r.fiat_amount} = ${r.usdc_amount} USDC | ${r.source_rail} | to ${r.destination_mask}`);

// A) bank QR, funded by a fresh Blend borrow
{
  const qr = SAMPLE_QRS[0].payload;
  const parsed = await post("/api/gaian/parse-qr", { qrPayload: qr });
  console.log(`parsed: ${parsed.network} ${parsed.currency} ${parsed.accountName} ${parsed.bankName} ${parsed.accountMasked} (${parsed.mode})`);
  const q = await post("/api/gaian/quote", { qrPayload: qr, fiatAmount: "250000", currency: "VND", payerAddress: borrower.publicKey() });
  const amount = BigInt(q.usdcAmount);
  console.log(`quote ${q.quoteId}: ${fmt(amount, 7)} USDC at ${q.fxRate} VND (${q.mode}, ${q.rateSource} rate)`);
  const [market, risk] = await Promise.all([readMarket(pool, XLM, USDC), readRisk(pool, borrower.publicKey())]);
  const quote = quotePay(amount, 0n, risk.lines, market, DEFAULT_STRESS, false);
  if (!quote.ok) throw new Error(quote.reasons.join("; "));
  const ledger = (await server().getLatestLedger()).sequence;
  const intent: CreditPayIntent = {
    borrower: borrower.publicKey(), recipient: q.anchorAddress, pool, debt_asset: USDC, payment_amount: amount, cash_amount: 0n, borrow_amount: amount,
    max_final_debt: quote.finalDebt + quote.finalDebt / 1000n + 1000n, shock_bps: DEFAULT_STRESS.shockBps, min_stress_hf: DEFAULT_STRESS.minHf, expiry_ledger: ledger + CREDIT_EXPIRY_LEDGERS,
  };
  const hash = need(await executeCall(deploy.credit.routers.B, "borrow_and_pay", [creditPayToScVal(intent)], borrower.publicKey(), signer(borrower), () => {}, undefined, undefined, CREDIT_ERRORS), "gaianBorrow");
  const env_ = await sealedFor(q.quoteId, qr);
  const claim = { quoteId: q.quoteId, txHash: hash, memoHash: env_.hash, encryptedBeneficiary: env_.b64 };
  show("order", await post("/api/gaian/order", claim));
  console.log(`replay, same quote: ${(await post("/api/gaian/order", claim, 409)).error}`);
  const q2 = await post("/api/gaian/quote", { qrPayload: qr, fiatAmount: "250000", currency: "VND", payerAddress: borrower.publicKey() });
  console.log(`replay, new quote:  ${(await post("/api/gaian/order", { ...claim, quoteId: q2.quoteId }, 409)).error}`);
}

// B) UPI cash-out, funded by earned salary
{
  const beneficiary = { method: "UPI", upiId: "rohit.demo@okaxis" };
  const q = await post("/api/cashout/quote", { beneficiary, inrAmount: "500", payerAddress: employee.publicKey() });
  console.log(`quote ${q.quoteId}: ${fmt(BigInt(q.usdcAmount), 7)} USDC at ${q.fxRate} INR, to ${q.destinationMask}`);
  const env_ = await sealedFor(q.quoteId, JSON.stringify(beneficiary));
  const input = await drawInput(deploy.streaming.vault, employee.publicKey(), q.anchorAddress, BigInt(q.usdcAmount), env_.text);
  const c = drawCall(deploy.streaming.vault, input);
  const hash = need(await executeCall(c.contract, c.fn, c.args, employee.publicKey(), signer(employee), () => {}, undefined, undefined, STREAM_ERRORS), "inrDraw");
  const claim = { quoteId: q.quoteId, txHash: hash, memoHash: env_.hash, encryptedBeneficiary: env_.b64 };
  console.log(`wrong memo hash: ${(await post("/api/cashout/confirm", { ...claim, memoHash: "0".repeat(64) }, 422)).error}`);
  show("confirm", await post("/api/cashout/confirm", claim));
  console.log(`replay: ${(await post("/api/cashout/confirm", claim, 409)).error}`);
}
process.exit(0);
