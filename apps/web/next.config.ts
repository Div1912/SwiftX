import type { NextConfig } from "next";
import path from "node:path";

// Repo root, so the app can import ../../sdk.
const config: NextConfig = {
  turbopack: { root: path.join(import.meta.dirname, "../..") },
  agentRules: false,
  experimental: { agentUpgrade: false },
};
export default config;
