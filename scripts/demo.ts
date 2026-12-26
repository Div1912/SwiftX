// npm run demo: the whole SWITCH loan move on Stellar Testnet, with no keys and no wallet (sdk/demo.ts, the same code
// as the app's Try it page). Every step prints its transaction hash and a Stellar Expert link. The secret key stays in
// memory and is never written.
import { NET } from "../sdk/positions";
import { runDemo } from "../sdk/demo";
import deploy from "../apps/cli/testnet.json" with { type: "json" };

console.log("SWITCH demo on Stellar Testnet\n");
runDemo(deploy, (e) => {
  if (e.kind === "step") console.log(`${e.n === 1 ? "" : "\n"}${e.n}. ${e.title}`);
  else if (e.kind === "info") console.log(`  ${e.text}`);
  else console.log(`  ${e.status}: ${e.explorer}`);
}, {
  friendbot: process.env.SWITCH_FRIENDBOT,
  collateralXlm: BigInt(process.env.DEMO_COLLATERAL_XLM ?? "200"),
  borrowUsdc: BigInt(process.env.DEMO_BORROW_USDC ?? "5"),
  forceV3: process.env.DEMO_ROUTER === "v3",
}).then((r) => {
  console.log("\nDone. Every step is on chain:");
  for (const t of r.txs) console.log(`  ${t.step.padEnd(22)} ${t.hash}`);
  console.log(`\nAccount: https://stellar.expert/explorer/testnet/account/${r.account}`);
  console.log(`RPC: ${NET.rpcUrl}`);
}).catch((e) => {
  console.error(`\nDemo failed: ${(e as Error).message}`);
  process.exit(1);
});
