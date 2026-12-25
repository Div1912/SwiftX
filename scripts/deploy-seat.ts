// Deploys SeatSwap on Testnet and records it in apps/cli/testnet.json. Run `stellar contract build` first.
// Usage: npx tsx scripts/deploy-seat.ts
// The contract has no admin and no settings, so the fresh Friendbot account that deploys it holds no power afterwards.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { Address, Keypair, Operation, StrKey, TransactionBuilder, hash, xdr } from "@stellar/stellar-sdk";
import { NET } from "../sdk/positions";
import { executeOp, type Signer } from "../sdk/tx";

const FILE = "apps/cli/testnet.json";
const wasm = readFileSync("target/wasm32v1-none/release/seat_swap.wasm");
const wasmHash = createHash("sha256").update(wasm).digest();
const recorded = JSON.parse(readFileSync("contracts/wasm-hashes.json", "utf8")).wasm.seat_swap;
if (recorded !== wasmHash.toString("hex")) throw new Error(`built ${wasmHash.toString("hex")}, but contracts/wasm-hashes.json records ${recorded}`);

const kp = Keypair.random(), me = kp.publicKey();
const sign: Signer = async (x, { networkPassphrase }) => { const tx = TransactionBuilder.fromXDR(x, networkPassphrase); tx.sign(kp); return tx.toXDR(); };
const fb = await fetch(`${process.env.SWITCH_FRIENDBOT ?? "https://friendbot.stellar.org"}/?addr=${me}`);
if (!fb.ok) throw new Error(`Friendbot answered ${fb.status}`);

const up = await executeOp(Operation.uploadContractWasm({ wasm }), me, sign);
if (up.status !== "confirmed") throw new Error(`upload: ${up.error}`);
const salt = randomBytes(32);
const contract = StrKey.encodeContract(hash(xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
  networkId: hash(Buffer.from(NET.passphrase)),
  contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({ address: new Address(me).toScAddress(), salt })),
})).toXDR()));
const made = await executeOp(Operation.createCustomContract({ address: new Address(me), wasmHash, salt }), me, sign);
if (made.status !== "confirmed") throw new Error(`deploy: ${made.error}`);

const testnet = JSON.parse(readFileSync(FILE, "utf8"));
testnet.seatSwap = { contract, wasmHash: wasmHash.toString("hex"), deployTx: made.hash };
writeFileSync(FILE, JSON.stringify(testnet, null, 2) + "\n");
console.log(`SeatSwap ${contract}\ndeploy ${made.explorer}\nrecorded in ${FILE}`);
