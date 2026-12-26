// Matches the bytecode of SWITCH's deployed Testnet contracts to this repo's source.
// 1. contracts/wasm-hashes.json records the sha256 of each contract's WASM built from this commit with the pinned
//    toolchain (rust-toolchain.toml, stellar-cli in CI). CI rebuilds every contract and fails if a hash differs.
// 2. This script downloads each deployed contract's WASM from Testnet and compares its sha256 to that file.
// Usage: npm run verify:deployed
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import deploy from "../apps/cli/testnet.json" with { type: "json" };
import { server } from "../sdk/positions";

const hashes = JSON.parse(readFileSync("contracts/wasm-hashes.json", "utf8")).wasm as Record<string, string>;
const DEPLOYED: [string, string, string][] = [
  ["SwitchRouter (v4)", deploy.router, "switch_router"],
  ["FlashReceiver", deploy.receiver, "flash_receiver"],
  ["PriceGuard", deploy.priceGuard.contract, "price_guard"],
  ["MoveGuard", deploy.moveGuard.contract, "move_guard"],
  ["SeatSwap", deploy.seatSwap.contract, "seat_swap"],
  ["Reflector adapter", deploy.oracle.adapter, "reflector_adapter"],
  ["CreditPayRouter (pool A2)", deploy.credit.routers.A, "credit_pay_router"],
  ["CreditPayRouter (pool B2)", deploy.credit.routers.B, "credit_pay_router"],
  ["DelegatedCreditVault (demo)", deploy.delegate.vaults.B.vault, "delegated_credit_vault"],
  ["PrivateCreditVault", deploy.private.vault, "private_credit_vault"],
  ["SwitchNames", deploy.names.contract, "switch_names"],
  ["StreamingCreditVault (demo)", deploy.streaming.vault, "streaming_credit_vault"],
];

let same = 0;
const rows: string[] = [];
for (const [name, id, wasm] of DEPLOYED) {
  let got = "";
  try { got = createHash("sha256").update(await server().getContractWasmByContractId(id)).digest("hex"); } catch (e) { got = `unreadable (${(e as Error).message.slice(0, 60)})`; }
  const ok = got === hashes[wasm];
  if (ok) same++;
  rows.push(`${ok ? "MATCH    " : "DIFFERENT"} ${name.padEnd(28)} ${id}  on chain ${got.slice(0, 16)}  source ${String(hashes[wasm]).slice(0, 16)}`);
}
console.log(rows.join("\n"));
console.log(`\n${same} of ${DEPLOYED.length} deployed contracts run exactly this commit's source.`);
