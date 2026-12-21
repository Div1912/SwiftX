// CI step: after `stellar contract build`, every WASM must hash to what contracts/wasm-hashes.json records.
// Pass --write to refresh the file after changing a contract (then redeploy, or say which deployment is older).
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";

const DIR = "target/wasm32v1-none/release";
const FILE = "contracts/wasm-hashes.json";
const built = Object.fromEntries(readdirSync(DIR).filter((f) => f.endsWith(".wasm")).sort()
  .map((f) => [f.replace(/\.wasm$/, ""), createHash("sha256").update(readFileSync(`${DIR}/${f}`)).digest("hex")]));
if (process.argv.includes("--write")) {
  const toolchain = readFileSync("rust-toolchain.toml", "utf8").match(/channel\s*=\s*"([^"]+)"/)?.[1];
  writeFileSync(FILE, JSON.stringify({ toolchain, stellarCli: "30.1.0", wasm: built }, null, 2) + "\n");
  console.log(`wrote ${FILE}`);
} else {
  const want = JSON.parse(readFileSync(FILE, "utf8")).wasm;
  const bad = Object.keys({ ...want, ...built }).filter((k) => want[k] !== built[k]);
  for (const k of bad) console.log(`DIFFERENT ${k}: recorded ${want[k] ?? "none"}, built ${built[k] ?? "none"}`);
  if (bad.length) process.exit(1);
  console.log(`All ${Object.keys(built).length} contracts rebuilt byte for byte as recorded in ${FILE}.`);
}
