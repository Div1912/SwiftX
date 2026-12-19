// Bundle the passkey wallet code into a static file. It has its own node_modules (Passkey Kit needs stellar-sdk 16).
import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const dir = fileURLToPath(new URL("../apps/web/passkey/", import.meta.url));
if (!existsSync(`${dir}node_modules/passkey-kit`)) execSync("npm ci --no-audit --no-fund", { cwd: dir, stdio: "inherit" });
await build({
  entryPoints: [`${dir}kit.mjs`], outfile: fileURLToPath(new URL("../apps/web/public/passkey/kit.js", import.meta.url)),
  bundle: true, minify: true, format: "esm", platform: "browser", target: "es2022", define: { global: "globalThis" }, logLevel: "warning",
});
