// Testnet proof for V5 business treasury, run against a local or deployed app: npx tsx scripts/business-proof.ts [url]
// Signs in as the demo salary vault's sponsor, approves a vendor, checks the Policy Critic, pays an invoice in USDC and
// records it from the chain, then shows the same transaction cannot pay a second invoice. Test keys stay in stellar-cli.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { Keypair, TransactionBuilder, hash, nativeToScVal } from "@stellar/stellar-sdk";
import deploy from "../apps/cli/testnet.json" with { type: "json" };
import { signInMessage } from "../apps/web/lib/saved-message";
import { encryptMemo, viewKeyFromSignature, viewKeyMessage, type MemoFields } from "../sdk/memo";
import { NET, addr } from "../sdk/positions";
import { executeCall } from "../sdk/tx";

const APP = process.argv[2] ?? "http://localhost:3000";
const env = { ...process.env, STELLAR_CONFIG_HOME: "D:\\tools\\stellar-config" };
const key = (n: string) => Keypair.fromSecret(execFileSync("D:/tools/stellar/stellar.exe", ["keys", "secret", n], { env }).toString().trim());
const signer = (kp: Keypair) => async (x: string) => { const t = TransactionBuilder.fromXDR(x, NET.passphrase); t.sign(kp); return t.toXDR(); };
const sep53 = (kp: Keypair, m: string) => Buffer.from(kp.sign(Buffer.from(hash(Buffer.from(`Stellar Signed Message:\n${m}`, "utf8")))));
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

const sponsor = key("sw-lender"), payer = key("sw-merchant"), vendor = key("sw-payer").publicKey();
const wallet = sponsor.publicKey(), vault = deploy.streaming.vault;
if (wallet !== deploy.streaming.sponsor) throw new Error("sw-lender is not the streaming sponsor");

let cookie = "";
async function api(path: string, method = "GET", body?: object, expect = 200) {
  const r = await fetch(APP + path, { method, headers: { "Content-Type": "application/json", cookie }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const j = await r.json();
  if (r.status !== expect) throw new Error(`${method} ${path} answered ${r.status}: ${j.error}`);
  const set = r.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  return j;
}
const q = `wallet=${wallet}&vault=${vault}`;
console.log("without a signature:", (await api(`/api/business/vendors?${q}`, "GET", undefined, 401)).error);
const until = Math.floor(Date.now() / 1000) + 3600;
await api("/api/data", "POST", { wallet, until, signature: sep53(sponsor, signInMessage(wallet, until)).toString("base64") });

const view = await viewKeyFromSignature(sep53(sponsor, viewKeyMessage(vault)));
const seal = async (o: object) => new TextDecoder().decode((await encryptMemo(view.publicKey, vault, o as unknown as MemoFields)).envelope);

await api("/api/business/streams", "POST", { wallet, vault, employee: deploy.streaming.demoEmployee, label: "Demo employee" });
const name = "Demo Cloud Hosting";
const existing = (await api(`/api/business/vendors?${q}`)).items.find((v: { vendor_name: string }) => v.vendor_name === name);
const v = existing ?? (await api("/api/business/vendors", "POST", {
  wallet, vault, name, rail: "STELLAR", category: "Infrastructure", maxPerTx: "5", destinationMask: `${vendor.slice(0, 4)}…${vendor.slice(-4)}`,
  destinationHash: sha(vendor), encryptedDetails: await seal({ address: vendor }),
}));
console.log("vendor:", v.vendor_name, "cap", v.max_per_tx_usdc, "USDC");

const stamp = Date.now().toString(36).toUpperCase();
const invoice = async (no: string, amount: string, expect = 200) => api("/api/business/invoices", "POST", {
  wallet, vault, vendorId: v.id, invoiceNo: no, amount, currency: "USDC",
  encryptedInvoice: await seal({ version: 2, type: "VENDOR_INVOICE", merchantName: name, category: "Infrastructure", invoiceNumber: no, timestamp: Math.floor(Date.now() / 1000) }),
}, expect);
const over = await invoice(`INV-${stamp}-OVER`, "50");
console.log("over the cap:", over.invoice.status, "-", over.reasons.join("; "));
const a = await invoice(`INV-${stamp}-A`, "1.25"), b = await invoice(`INV-${stamp}-B`, "1.25");
console.log("duplicate number:", (await invoice(`INV-${stamp}-A`, "1.25", 409)).error);

const r = await executeCall(deploy.assets.USDC, "transfer", [addr(payer.publicKey()), addr(vendor), nativeToScVal(12_500_000n, { type: "i128" })], payer.publicKey(), signer(payer), () => {});
console.log("vendorPayment:", r.status, r.hash, "ledger", r.ledger, r.error ?? "");
if (r.status !== "confirmed") process.exit(1);
console.log("wrong address:", (await api("/api/business/invoices", "PATCH", { wallet, vault, id: a.invoice.id, txHash: r.hash, destination: payer.publicKey() }, 422)).error);
const paid = await api("/api/business/invoices", "PATCH", { wallet, vault, id: a.invoice.id, txHash: r.hash, destination: vendor });
console.log("invoice:", paid.invoice_no, paid.status, paid.amount_usdc, "USDC");
console.log("same tx, second invoice:", (await api("/api/business/invoices", "PATCH", { wallet, vault, id: b.invoice.id, txHash: r.hash, destination: vendor }, 409)).error);
process.exit(0);
