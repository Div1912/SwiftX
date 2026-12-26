// npm run demo:seat: a saver leaves an empty Blend pool on Stellar Testnet, with no keys and no wallet (sdk/seat-demo.ts).
import { runSeatDemo } from "../sdk/seat-demo";
import { fmt } from "../sdk/positions";
import deploy from "../apps/cli/testnet.json" with { type: "json" };

console.log("SWITCH on Stellar Testnet: leaving a pool that has no cash\n");
runSeatDemo(deploy, (e) => {
  if (e.kind === "step") console.log(`${e.n === 1 ? "" : "\n"}${e.n}. ${e.title}`);
  else if (e.kind === "info") console.log(`  ${e.text}`);
  else console.log(`  ${e.step}, ${e.status}: ${e.explorer}`);
}, { friendbot: process.env.SWITCH_FRIENDBOT }).then((r) => {
  console.log(`\nDone. Blend refused the withdrawal, and the saver still left with ${fmt(r.received, 7)} USDC.`);
  console.log(`The swap: ${r.swap.explorer}`);
}).catch((e) => {
  console.error(`\nDemo failed: ${(e as Error).message}`);
  process.exit(1);
});
