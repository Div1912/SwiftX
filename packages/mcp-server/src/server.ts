import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Tools } from "./tools";

const amount = z.string().regex(/^\d+(\.\d{1,7})?$/, "a USDC amount, for example 2.50");
const text = z.string().min(1).max(120);
const wallet = z.string().regex(/^C[A-Z2-7]{55}$/, "a smart wallet (C...) address");

export function createServer(tools: Tools): McpServer {
  const server = new McpServer({ name: "switch", version: "0.1.0" });
  const add = <S extends z.ZodRawShape>(name: keyof Tools, description: string, inputSchema: S) =>
    server.registerTool(name, { description, inputSchema }, (async (args: unknown) => {
      try {
        const out = await (tools[name] as (i: unknown) => Promise<object>)(args);
        return { content: [{ type: "text" as const, text: JSON.stringify(out, null, 2) }] };
      } catch (e) {
        return { isError: true, content: [{ type: "text" as const, text: (e as Error).message.split("\n")[0] }] };
      }
    }) as never);

  add("switch_check_budget", "How much this agent may spend now: card limit left, the vault's stress-tested headroom, card expiry and status.", {});
  add("switch_zk_pay", "Pay an allowlisted merchant in USDC from the private card (zero-knowledge proof, gasless). The Policy Critic refuses payments that break the limits or do not earn a margin. This moves real Testnet funds.", {
    recipient: z.string().regex(/^[GC][A-Z2-7]{55}$/), amount_usdc: amount, expected_revenue_usdc: amount, merchant_name: text, category: text, invoice_id: text, notes: z.string().max(500).optional(),
  });
  add("switch_pay_x402", "Fetch a URL that answers HTTP 402, pay it from the private card if the policy allows, and return the data. This moves real Testnet funds.", {
    url: z.string().url(), expected_revenue_usdc: amount, max_amount_usdc: amount.optional(), invoice_id: text.optional(), notes: z.string().max(500).optional(),
  });
  add("switch_repay_debt", "Repay the vault's Blend debt from the agent's revenue account, optionally sending profit to the sponsor.", { amount_usdc: amount, profit_usdc: amount.optional() });
  add("switch_refinance_scan", "Compare USDC borrow rates across the pinned Blend pools for the vault's debt. Read only.", {});
  add("switch_exit_plan", "Read an account's Blend loans on Stellar Mainnet and the move out of each closed or frozen pool: flash loan size, health and borrow APY after, and what would block it. Read only; sends nothing.", {
    account: z.string().regex(/^[GC][A-Z2-7]{55}$/, "a Stellar account (G...) or smart wallet (C...)"),
  });
  add("switch_guard_state", "Whether a Testnet smart wallet has MoveGuard as a signer, its rule (move when health is below X, health after at least Y, cooldown), and whether the rule holds right now. Read only.", { wallet });
  add("switch_keeper_move", "Act as a keeper: move the wallet's Blend loan from pool A to pool B with SwitchRouter. The agent holds no key of the wallet; MoveGuard on chain approves only the move the owner's rule allows, and anything else is refused with the reason before a transaction is sent. Moves real Testnet funds; the keeper key pays the fee.", { wallet });
  return server;
}
