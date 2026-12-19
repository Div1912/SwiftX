// Rebuilds the V4 circuit artifacts: circom compile -> Powers of Tau (bls12381, 2^13) -> Groth16 keys -> Soroban bytes.
//   npm run zk:setup          (needs circom 2.2.x on PATH, or CIRCOM=/path/to/circom)
// The steps are reproducible; the keys are not byte-identical between runs, on purpose. Each contribution uses fresh
// random entropy that is never stored. A fixed seed or public beacon would let anyone recompute the toxic waste and
// forge proofs. This is a single-contributor setup: fine for Testnet, never for mainnet.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sorobanVk } from "../../sdk/zk";

const root = fileURLToPath(new URL("../..", import.meta.url));
process.chdir(root);
const circom = process.env.CIRCOM ?? "circom";
const snarkjs = "node_modules/snarkjs/build/cli.cjs";
const run = (cmd: string, args: string[]) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" });
const snark = (...args: string[]) => run(process.execPath, [snarkjs, ...args]);
const step = (s: string) => console.log(`- ${s}`);
const entropy = () => `-e=${randomBytes(32).toString("hex")}`;

rmSync("zk/tmp", { recursive: true, force: true });
mkdirSync("zk/tmp", { recursive: true });
mkdirSync("zk/build", { recursive: true });

step("constants");
run(process.execPath, ["--import", "tsx", "zk/scripts/gen-constants.ts"]);
step("compile (--prime bls12381)");
console.log(run(circom, ["zk/circuits/private_spend.circom", "--r1cs", "--wasm", "--prime", "bls12381", "--O2", "-l", "node_modules", "-o", "zk/tmp"]));
step("powers of tau");
snark("powersoftau", "new", "bls12381", "13", "zk/tmp/pot_0.ptau");
snark("powersoftau", "contribute", "zk/tmp/pot_0.ptau", "zk/tmp/pot_1.ptau", "--name=switch-testnet", entropy());
snark("powersoftau", "prepare", "phase2", "zk/tmp/pot_1.ptau", "zk/tmp/pot_final.ptau");
step("groth16 keys");
snark("groth16", "setup", "zk/tmp/private_spend.r1cs", "zk/tmp/pot_final.ptau", "zk/tmp/spend_0.zkey");
snark("zkey", "contribute", "zk/tmp/spend_0.zkey", "zk/build/private_spend.zkey", "--name=switch-testnet", entropy());
step("verify keys against the circuit");
const check = snark("zkey", "verify", "zk/tmp/private_spend.r1cs", "zk/tmp/pot_final.ptau", "zk/build/private_spend.zkey");
if (!check.includes("ZKey Ok!")) throw new Error("zkey does not match the circuit:\n" + check);
snark("zkey", "export", "verificationkey", "zk/build/private_spend.zkey", "zk/build/vkey.json");
copyFileSync("zk/tmp/private_spend_js/private_spend.wasm", "zk/build/private_spend.wasm");
step("soroban verifying key");
writeFileSync("zk/build/vk.soroban.json", JSON.stringify(sorobanVk(JSON.parse(readFileSync("zk/build/vkey.json", "utf8"))), null, 2) + "\n");
step("sample proof for the Soroban host check");
run(process.execPath, ["--import", "tsx", "zk/scripts/sample.ts"]);
for (const f of ["private_spend.wasm", "private_spend.zkey", "vkey.json"]) console.log(`  ${f}  sha256 ${createHash("sha256").update(readFileSync(`zk/build/${f}`)).digest("hex")}`);
console.log("done");
