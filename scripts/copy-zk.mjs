// The browser prover needs the circuit's wasm and proving key as static files. Copy them from zk/build before a build.
import { copyFileSync, mkdirSync } from "node:fs";

const to = new URL("../apps/web/public/zk/", import.meta.url);
mkdirSync(to, { recursive: true });
for (const f of ["private_spend.wasm", "private_spend.zkey"]) copyFileSync(new URL(`../zk/build/${f}`, import.meta.url), new URL(f, to));
