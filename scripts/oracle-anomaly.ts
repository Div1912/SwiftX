// CONTROLLED TESTNET SIMULATION: oracle anomaly on the mock-oracle Pool A.
//
// What it does: sets the pool's own mock oracle to report XLM at 0.55 while the independent (mock) oracle stays
// at 1.00, then runs the SDK's PoolGuard (sdk/guard.ts) and rescue policy (sdk/policy.ts) on a real position.
// What it is NOT: the live Reflector oracle is never touched (pool A2/B2 and the v3 router are not used), and no
// migration is executed. Only oracle prices change; no SWITCH contract is modified or redeployed.
//
// Run (needs stellar-cli and a Testnet identity that is admin of the mock oracles; the identity NAME is used,
// no key is read or printed):
//   STELLAR_CONFIG_HOME=<cfg> npx tsx scripts/oracle-anomaly.ts [owner G-address] [--fail-after-anomaly]
// --fail-after-anomaly throws right after the anomaly is set, to prove the price is restored on failure.
// Env: SWITCH_ORACLE_ADMIN (default sw-admin), STELLAR_BIN (default stellar)
// The mock oracle price is restored in a finally block, even if a step fails. Results go to
// scripts/oracle-anomaly.results.json (oracle tx hashes included).
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { assess, scanPool, worst } from "../sdk/guard";
import { DEFAULT_RESCUE, evaluatePolicy } from "../sdk/policy";

// Public Testnet IDs of the first (mock-oracle) pool pair; same values as docs "old Pool A".
const POOL_A = "CBC3DIG2IMNMCC2UDC7ZVVEOTARK6QD5HQMST7VK735HOO7XQTCC7SVB";
const POOL_ORACLE = "CCUEYYF7OSGDRLMVXIZ3TW63EFRR6453MHC2LO47GJVAZT77JUV6SHG4"; // mock oracle of pool A
const REF_ORACLE = "CCKOV2W2MK7LTUHZXTIYKLN2V22C7V45YQ5HHBRJLGFAHHXVSRMUNEWC"; // independent mock oracle
const USDC = "CACBQB2YRZSIHRKN4HIZ2H7R7MBKNNCQI4CKXFINV3A74EOWPEHQU4II";
const XLM = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const DEFAULT_OWNER = "GAJCQJ2WSN6M3QTRBCQZ27UIL7ESBIJWBQ2EDH3D57I5XYAHP6V2TLZT"; // test position on pool A (public address)
const ONE = "10000000"; // price 1.00, 7 decimals
const ANOMALY = "5500000"; // price 0.55

const admin = process.env.SWITCH_ORACLE_ADMIN ?? "sw-admin";
const stellar = process.env.STELLAR_BIN ?? "stellar";
const args = process.argv.slice(2);
const failAfterAnomaly = args.includes("--fail-after-anomaly");
const owner = args.find((a) => !a.startsWith("--")) ?? DEFAULT_OWNER;
const name = (a: string) => (a === USDC ? "USDC" : a === XLM ? "XLM" : a);

interface OracleTx { step: string; oracle: string; asset: string; price: string; hash: string }
const oracleTxs: OracleTx[] = [];

function setPrice(step: string, oracle: string, asset: string, price: string) {
  const r = spawnSync(stellar, ["contract", "invoke", "--source", admin, "--network", "testnet", "--id", oracle, "--", "set_price", "--asset", asset, "--price", price], { encoding: "utf8" });
  const hash = /Signing transaction: ([0-9a-f]{64})/.exec(`${r.stdout}\n${r.stderr}`)?.[1];
  if (r.status !== 0 || !hash) throw new Error(`set_price failed (${step}): ${(r.stderr || r.stdout || "").slice(-300)}`);
  oracleTxs.push({ step, oracle, asset: name(asset), price, hash });
}

interface Step { name: string; guard: string; hf: string | null; signals: { level: string; label: string; detail: string }[]; policyTriggered: boolean; reasons: string[] }
const steps: Step[] = [];

async function observe(label: string) {
  const scan = await scanPool(POOL_A, owner, REF_ORACLE, [USDC, XLM]);
  const signals = assess(scan, [], name);
  const r = evaluatePolicy(DEFAULT_RESCUE, { hf: scan.hf, sourceBorrowApy: null, sourceSignals: signals }, []);
  const hf = scan.hf === null ? null : (Number(scan.hf) / 1e7).toFixed(3);
  steps.push({ name: label, guard: worst(signals), hf, signals, policyTriggered: r.triggered, reasons: r.reasons });
  console.log(`\n== ${label}: PoolGuard ${worst(signals).toUpperCase()}  (HF ${hf ?? "n/a"})`);
  for (const s of signals) console.log(`  [${s.level}] ${s.label}: ${s.detail}`);
  console.log(`   rescue policy triggered: ${r.triggered}`);
  r.reasons.forEach((x) => console.log(`     - ${x}`));
}

console.log("CONTROLLED TESTNET SIMULATION (mock oracle only; live Reflector untouched; no migration executed)");
let ok = false, restored = false;
try {
  for (const o of [POOL_ORACLE, REF_ORACLE]) for (const a of [USDC, XLM]) setPrice("baseline", o, a, ONE);
  await observe("BASELINE (prices fresh and equal)");
  setPrice("anomaly", POOL_ORACLE, XLM, ANOMALY);
  if (failAfterAnomaly) throw new Error("forced failure after the anomaly (restore check)");
  await observe("ANOMALY (pool oracle XLM 0.55 vs independent 1.00)");
  ok = true;
} finally {
  try {
    setPrice("restore", POOL_ORACLE, XLM, ONE);
    restored = true;
    await observe("RESTORED");
  } catch (e) {
    console.error("RESTORE FAILED, set the mock oracle price back by hand:", e instanceof Error ? e.message : e);
  }
  writeFileSync(new URL("./oracle-anomaly.results.json", import.meta.url), JSON.stringify({
    label: "Controlled Testnet Simulation",
    notes: "Mock oracles only. Live Reflector was not manipulated. No migration was executed.",
    ranAt: new Date().toISOString(), pool: POOL_A, owner, completed: ok, restored, steps, oracleTxs,
  }, null, 2) + "\n");
  console.log(`\n${oracleTxs.length} oracle transactions recorded in scripts/oracle-anomaly.results.json`);
}
if (!ok || !restored) process.exitCode = 1;
