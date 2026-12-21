// /api/sponsor validation tests (node:test, no network: every case is refused before anything is sent).
import assert from "node:assert/strict";
import { test } from "node:test";
import { Account, Asset, Contract, Keypair, Networks, Operation, TransactionBuilder, nativeToScVal } from "@stellar/stellar-sdk";
import { GET, POST } from "../apps/web/app/api/sponsor/route";
import deploy from "../apps/cli/testnet.json" with { type: "json" };

const ROUTER = deploy.routes[0].router; // the pinned SwitchRouter in apps/cli/testnet.json
const USDC = "CACBQB2YRZSIHRKN4HIZ2H7R7MBKNNCQI4CKXFINV3A74EOWPEHQU4II";
const sponsor = Keypair.random(); // throwaway test key, never funded
const user = Keypair.random();

type Op = Parameters<TransactionBuilder["addOperation"]>[0];
function tx(op: Op, o: { net?: string; fee?: string; timeout?: number; sign?: boolean } = {}) {
  const t = new TransactionBuilder(new Account(user.publicKey(), "1"), { fee: o.fee ?? "100000", networkPassphrase: o.net ?? Networks.TESTNET })
    .addOperation(op).setTimeout(o.timeout ?? 60).build();
  if (o.sign !== false) t.sign(user);
  return t.toXDR();
}
const migrate = () => new Contract(ROUTER).call("migrate", nativeToScVal(1));
async function post(xdr: unknown) {
  const res = await POST(new Request("http://localhost/api/sponsor", { method: "POST", headers: { "x-forwarded-for": "1.2.3.4" }, body: JSON.stringify({ xdr }) }));
  return { status: res.status, error: ((await res.json()) as { error?: string }).error ?? "" };
}

test("GET: reports availability and the sponsor address, never the secret", async () => {
  delete process.env.SPONSOR_SECRET_KEY;
  assert.deepEqual(await (await GET()).json(), { available: false });
  process.env.SPONSOR_SECRET_KEY = sponsor.secret();
  const text = await (await GET()).text();
  assert.equal(JSON.parse(text).sponsor, sponsor.publicKey());
  assert.ok(!text.includes(sponsor.secret()));
});

test("POST: only SwitchRouter.migrate as a single contract call", async () => {
  process.env.SPONSOR_SECRET_KEY = sponsor.secret();
  assert.deepEqual(await post(tx(new Contract(USDC).call("transfer", nativeToScVal(1)))), { status: 403, error: "contract is not a pinned SwitchRouter" });
  assert.deepEqual(await post(tx(Operation.payment({ destination: sponsor.publicKey(), asset: Asset.native(), amount: "1" }))), { status: 403, error: "operation must be invokeHostFunction" });
  assert.deepEqual(await post(tx(new Contract(ROUTER).call("config"))), { status: 403, error: "only SwitchRouter.migrate can be sponsored" });
});

test("POST: must be Testnet, signed by its source, short-lived", async () => {
  process.env.SPONSOR_SECRET_KEY = sponsor.secret();
  assert.match((await post(tx(migrate(), { net: Networks.PUBLIC }))).error, /not signed by its source for Testnet/);
  assert.match((await post(tx(migrate(), { sign: false }))).error, /not signed by its source for Testnet/);
  assert.match((await post(tx(migrate(), { timeout: 3600 }))).error, /must expire within/);
  assert.equal((await post("AAAA")).status, 400);
  assert.equal((await post(123)).status, 400);
});

test("POST: fee above the sponsor cap is refused", async () => {
  process.env.SPONSOR_SECRET_KEY = sponsor.secret();
  assert.deepEqual(await post(tx(migrate(), { fee: "20000000" })), { status: 403, error: "inner fee above the sponsor cap" });
});
