// SWITCH V6: a real CCTP V2 burn of Circle test USDC on Stellar Testnet to an EVM testnet, then Circle's attestation.
// With --forward, Circle's Forwarding Service is asked to submit the mint on the EVM chain (its fee comes out of the
// amount), so no EVM gas is needed.
//
//   SWITCH_CCTP_SECRET=S... npx tsx scripts/v6-cctp-proof.ts <0x recipient> [usdc] [domain 6|3|0] [--forward]
import { Keypair, TransactionBuilder, Networks } from "@stellar/stellar-sdk";
import deploy from "../apps/cli/testnet.json";
import { IRIS_SANDBOX, circleForwardHook, evmBytes32, irisAttestation, irisFees, stellarApproveCall, stellarBurnCall } from "../sdk/cctp";
import { parseUnits, server } from "../sdk/positions";
import { executeCall } from "../sdk/tx";

const [recipient, amountText = "1", domainText = "6"] = process.argv.slice(2).filter((a) => a !== "--forward");
const forward = process.argv.includes("--forward");
const key = Keypair.fromSecret(process.env.SWITCH_CCTP_SECRET ?? "");
const amount = parseUnits(amountText, 7)!, domain = Number(domainText), cfg = deploy.cctp;

const fee = (await irisFees(IRIS_SANDBOX, 27, domain, forward)).find((f) => f.finalityThreshold === 2000)!;
// Iris gives the forwarding fee in 6-decimal units; Stellar amounts have 7. 20% headroom.
const maxFee = forward ? (BigInt(fee.forwardFee!.high) * 10n * 12n) / 10n : 0n;
const call = stellarBurnCall(cfg.stellar.tokenMessenger, {
  caller: key.publicKey(), amount, destinationDomain: domain, mintRecipient: evmBytes32(recipient!), burnToken: cfg.stellar.usdc,
  destinationCaller: new Uint8Array(32), maxFee, speed: "standard", ...(forward ? { hookData: circleForwardHook() } : {}),
});
const sign = async (tx: string) => { const t = TransactionBuilder.fromXDR(tx, Networks.TESTNET); t.sign(key); return t.toXDR(); };
const approve = stellarApproveCall(cfg.stellar.usdc, key.publicKey(), cfg.stellar.tokenMessenger, amount, (await server().getLatestLedger()).sequence);
const a = await executeCall(approve.contract, approve.fn, approve.args, key.publicKey(), sign);
console.log("approve", a.status, a.hash, a.error ?? "");
if (a.status !== "confirmed") process.exit(1);
const r = await executeCall(call.contract, call.fn, call.args, key.publicKey(), sign);
console.log("burn", r.status, r.hash, r.error ?? "");
if (r.status !== "confirmed") process.exit(1);
for (let i = 0; i < 30; i++) {
  const a = await irisAttestation(IRIS_SANDBOX, 27, r.hash);
  console.log("attestation", a.status, a.forwardState ?? "", a.forwardTx ?? "");
  if (a.status === "complete" && (!forward || a.forwardTx)) break;
  await new Promise((s) => setTimeout(s, 6000));
}
