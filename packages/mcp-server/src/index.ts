#!/usr/bin/env node
// stdio entry point. stdout carries the protocol, so everything else goes to stderr.
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server";
import { configFrom, createTools } from "./tools";

try {
  const config = configFrom(process.env, fileURLToPath(new URL("../../../zk/build", import.meta.url)));
  await createServer(createTools(config)).connect(new StdioServerTransport());
} catch (e) {
  console.error(`switch-mcp: ${(e as Error).message}`);
  process.exit(1);
}
