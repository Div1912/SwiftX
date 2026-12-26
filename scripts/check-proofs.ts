// Checks every Stellar transaction hash that the README, PROOFS.md, AGENTS.md and the Proof page cite: each must
// exist on Testnet, and its result must match the row (rows about reverts must have failed, the rest succeeded).
// Reads Horizon, which keeps full history. EVM hashes (0x...) and WASM hashes are skipped and listed.
// Usage: npm run check:proofs
import { readFileSync } from "node:fs";

const HORIZON = process.env.SWITCH_HORIZON ?? "https://horizon-testnet.stellar.org";
const FILES = ["README.md", "PROOFS.md", "AGENTS.md", "apps/web/app/proof/ProofContent.tsx"];
// A hash on a line with one of these words is cited as a transaction that must have failed.
const FAILURE_WORDS = /revert|rejected|Error #\d|#\d+ [A-Z][A-Za-z]+/i;

type Cite = { hash: string; file: string; line: number; text: string; evm: boolean };
const cites: Cite[] = [];
for (const file of FILES) {
  readFileSync(file, "utf8").split("\n").forEach((text, i) => {
    for (const m of text.matchAll(/(0x)?(?<![0-9a-f])([0-9a-f]{64})(?![0-9a-f])/g)) cites.push({ hash: m[2], file, line: i + 1, text, evm: !!m[1] });
  });
}

async function status(hash: string): Promise<"ok" | "failed" | "missing"> {
  const r = await fetch(`${HORIZON}/transactions/${hash}`);
  if (r.status === 404) return "missing";
  if (!r.ok) throw new Error(`Horizon ${r.status} for ${hash}`);
  return (await r.json()).successful ? "ok" : "failed";
}

const unique = [...new Set(cites.filter((c) => !c.evm).map((c) => c.hash))];
const results = new Map<string, string>();
for (let i = 0; i < unique.length; i += 8) {
  await Promise.all(unique.slice(i, i + 8).map(async (h) => results.set(h, await status(h))));
}

let bad = 0;
const skipped = new Set<string>();
for (const c of cites) {
  if (c.evm) { skipped.add(`${c.hash.slice(0, 8)} (EVM)`); continue; }
  const s = results.get(c.hash)!;
  if (s === "missing") {
    if (/wasm|sha256/i.test(c.text)) { skipped.add(`${c.hash.slice(0, 8)} (WASM hash)`); continue; }
    console.log(`MISSING  ${c.file}:${c.line}  ${c.hash}`); bad++; continue;
  }
  const wantFail = FAILURE_WORDS.test(c.text);
  if ((s === "failed") !== wantFail) { console.log(`MISMATCH ${c.file}:${c.line}  ${c.hash} is ${s}, the row says ${wantFail ? "it failed" : "it worked"}`); bad++; }
}
const ok = [...results.values()].filter((s) => s === "ok").length, failed = [...results.values()].filter((s) => s === "failed").length;
console.log(`${unique.length} Testnet transactions cited: ${ok} succeeded, ${failed} failed on purpose. Not checked here: ${[...skipped].join(", ") || "none"}.`);
if (bad) { console.log(`${bad} problems`); process.exit(1); }
console.log("Every cited transaction matches its row.");
