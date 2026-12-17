// Testnet Experimental (Unaudited Passkey Kit): standalone proof that a passkey smart wallet (C-address) can own
// its own Blend position and migrate it A2 -> B2 through the frozen SwitchRouter. Not wired into the web app.
// A funded Testnet G account (sw-passkey-payer, key read from the stellar CLI, never printed) pays every fee.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { Address, Contract, Keypair, Networks, Operation, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { chromium } from "playwright-core";

const deploy = JSON.parse(readFileSync(new URL("../../apps/cli/testnet.json", import.meta.url), "utf8"));
const { A, B } = deploy.pools, ROUTER = deploy.router, { USDC, XLM } = deploy.assets;
const RPC = new rpc.Server("https://soroban-testnet.stellar.org");
const NET = Networks.TESTNET;
const env = { ...process.env, STELLAR_CONFIG_HOME: "D:\\tools\\stellar-config" };
const cli = (...a) => execFileSync("D:/tools/stellar/stellar.exe", a, { env }).toString().trim();
const payer = Keypair.fromSecret(cli("keys", "secret", "sw-passkey-payer"));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// --- tx helpers (payer is the tx source and fee payer; the wallet only signs its own auth entries) ---
async function send(op) {
  const acc = await RPC.getAccount(payer.publicKey());
  const tx = new TransactionBuilder(acc, { fee: "1000000", networkPassphrase: NET }).addOperation(op).setTimeout(60).build();
  const sim = await RPC.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`simulation failed: ${sim.error}`);
  const ready = rpc.assembleTransaction(tx, sim).build();
  ready.sign(payer);
  const sent = await RPC.sendTransaction(ready);
  if (sent.status === "ERROR") throw new Error(`send failed: ${JSON.stringify(sent.errorResult)}`);
  for (;;) {
    await new Promise((r) => setTimeout(r, 2500));
    const r = await RPC.getTransaction(sent.hash);
    if (r.status === "SUCCESS") return sent.hash;
    if (r.status === "FAILED") throw new Error(`tx failed on chain: ${sent.hash}`);
  }
}
/** Call `fn` with the wallet's auth: simulate to get its auth entries, have the passkey sign them, then submit. */
async function invokeAsWallet(page, wallet, contract, fn, args) {
  const call = new Contract(contract).call(fn, ...args);
  const acc = await RPC.getAccount(payer.publicKey());
  const probe = new TransactionBuilder(acc, { fee: "1000000", networkPassphrase: NET }).addOperation(call).setTimeout(60).build();
  const sim = await RPC.simulateTransaction(probe);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`simulation failed: ${sim.error}`);
  const expiration = sim.latestLedger + 60;
  const auth = [];
  for (const e of sim.result.auth) {
    const c = e.credentials();
    const isWallet = c.switch().name === "sorobanCredentialsAddress" && Address.fromScAddress(c.address().address()).toString() === wallet;
    auth.push(isWallet ? xdr.SorobanAuthorizationEntry.fromXDR(await page.evaluate(([b, x]) => window.pk.signEntry(b, x), [e.toXDR("base64"), expiration]), "base64") : e);
  }
  const fnHost = call.body().invokeHostFunctionOp().hostFunction();
  return send(Operation.invokeHostFunction({ func: fnHost, auth }));
}
const i128 = (v) => nativeToScVal(BigInt(v), { type: "i128" });
const addr = (a) => new Address(a).toScVal();
const map = (o) => xdr.ScVal.scvMap(Object.keys(o).sort().map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: o[k] })));

// --- browser with a virtual platform authenticator (no real device) ---
const server = createServer((req, res) => {
  const file = req.url === "/dist/page.js" ? "dist/page.js" : "index.html";
  res.writeHead(200, { "content-type": file.endsWith(".js") ? "text/javascript" : "text/html" });
  res.end(readFileSync(new URL(file, import.meta.url)));
}).listen(3200);
const browser = await chromium.launch({ channel: "msedge", headless: true });
try {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on("pageerror", (e) => log("page error:", e.message));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await page.goto("http://localhost:3200/");
  await page.waitForFunction(() => window.pkReady === true);

  // 1. Passkey + wallet deploy (carrier signed by the shared deployer; payer submits it)
  const created = await page.evaluate(() => window.pk.create());
  log("passkey created, predicted wallet", created.contractId);
  const carrier = TransactionBuilder.fromXDR(created.signedTx, NET);
  const cop = carrier.operations[0];
  const deployHash = await send(Operation.invokeHostFunction({ func: cop.func, auth: cop.auth }));
  log("wallet deployed, tx", deployHash);
  const wallet = await page.evaluate((h) => window.pk.confirm(h), deployHash);
  log("wallet verified + connected:", wallet);

  // 2. Fund the wallet with 3500 XLM (payer -> C via the native SAC)
  log("funded wallet, tx", await send(new Contract(XLM).call("transfer", addr(payer.publicKey()), addr(wallet), i128(35_000_000_000n))));

  // 3. The wallet opens its own position on A2: 3000 XLM collateral, borrow 100 USDC (passkey signs)
  const reqs = xdr.ScVal.scvVec([
    map({ address: addr(XLM), amount: i128(30_000_000_000n), request_type: xdr.ScVal.scvU32(2) }),
    map({ address: addr(USDC), amount: i128(1_000_000_000n), request_type: xdr.ScVal.scvU32(4) }),
  ]);
  log("position opened on A2, tx", await invokeAsWallet(page, wallet, A, "submit", [addr(wallet), addr(wallet), addr(wallet), reqs]));

  // 4. Quote with the repo CLI (same R/W/S rules as the app), then migrate A2 -> B2 through the frozen router
  const out = execFileSync("npm", ["run", "-s", "switch", "--", "quote", A, B, "--owner", wallet], { cwd: new URL("../..", import.meta.url), shell: true }).toString();
  const intent = JSON.parse(out.split("\n").find((l) => l.trim().startsWith("intent ")).trim().slice(7));
  log("intent", JSON.stringify(intent));
  const iv = map({
    borrower: addr(intent.borrower), deposit: i128(intent.deposit), dest_pool: addr(intent.dest_pool),
    expiry_ledger: xdr.ScVal.scvU32(Number(intent.expiry_ledger)), max_dest_debt: i128(intent.max_dest_debt),
    min_hf: i128(intent.min_hf), repay_cap: i128(intent.repay_cap), source_pool: addr(intent.source_pool), withdraw_cap: i128(intent.withdraw_cap),
  });
  const migrateHash = await invokeAsWallet(page, wallet, ROUTER, "migrate", [iv]);
  log("MIGRATED with passkey wallet, tx", migrateHash);
  log(`https://stellar.expert/explorer/testnet/tx/${migrateHash}`);
} finally {
  await browser.close();
  server.close();
}
