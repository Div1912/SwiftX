// Which wallets turned on automatic moves, read from the relayer's transaction history (node:test, Horizon mocked).
import assert from "node:assert/strict";
import { test } from "node:test";
import { Account, Address, Keypair, Networks, Operation, StrKey, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { moveContracts, policyKey, policySigner, walletsWithGuard } from "../sdk/keeper";

const c = () => StrKey.encodeContract(Keypair.random().rawPublicKey());
const relayer = Keypair.random().publicKey();
const route = { guard: c(), router: c(), poolA: c(), poolB: c(), debt: c(), collateral: c() };
const envelope = (wallet: string, fn: string, arg: xdr.ScVal) => new TransactionBuilder(new Account(relayer, "1"), { fee: "100", networkPassphrase: Networks.TESTNET })
  .addOperation(Operation.invokeHostFunction({ func: xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({ contractAddress: new Address(wallet).toScAddress(), functionName: fn, args: [arg] })), auth: [] }))
  .setTimeout(0).build().toXDR();

test("a wallet counts while its newest MoveGuard call added it", async () => {
  const [on, off, other] = [c(), c(), c()];
  const records = [ // newest first, as Horizon returns them with order=desc
    { successful: true, envelope_xdr: envelope(off, "remove_signer", policyKey(route.guard)) },
    { successful: true, envelope_xdr: envelope(on, "add_signer", policySigner(route.guard, moveContracts(route))) },
    { successful: false, envelope_xdr: envelope(other, "add_signer", policySigner(route.guard, moveContracts(route))) },
    { successful: true, envelope_xdr: envelope(off, "add_signer", policySigner(route.guard, moveContracts(route))) },
    { successful: true, envelope_xdr: envelope(other, "add_signer", policySigner(c(), moveContracts(route))) },
  ];
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ _links: { next: { href: "" } }, _embedded: { records } }))) as typeof fetch;
  try {
    assert.deepEqual(await walletsWithGuard(relayer, route.guard), [on]);
  } finally { globalThis.fetch = real; }
});
