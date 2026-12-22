# @switch/mcp-server

Model Context Protocol server (stdio) that lets an AI agent spend from a SWITCH V4 private card on **Stellar Testnet**,
plan exits from closed Blend pools on Mainnet, and move a smart wallet's loan as a keeper within the owner's MoveGuard
rule. Unaudited, experimental. Card tools need a card file only (no XLM, no USDC, no sponsor key). The keeper tool needs
a Testnet account that pays the fee, never a key of the wallet: MoveGuard on chain approves only the move the owner's
rule allows. Each tool works with only the settings it needs.

Build from the repository root (it bundles `@switch/sdk` and the local Groth16 prover):

```bash
npm install
npm run mcp:build
```

MCP client configuration:

```json
{
  "mcpServers": {
    "switch": {
      "command": "node",
      "args": ["/path/to/repo/packages/mcp-server/dist/index.js"],
      "env": {
        "SWITCH_CARD_FILE": "/path/to/card.json",
        "SWITCH_KEEPER_SECRET": "S... (Testnet fee account, optional)",
        "SWITCH_RELAY_URL": "http://localhost:3000/api/relay"
      }
    }
  }
}
```

| Tool | What it does |
|---|---|
| `switch_check_budget` | Card limit left, vault stress headroom, effective spendable, expiry, status. |
| `switch_zk_pay` | Policy Critic, proof, encrypted memo, gasless payment through `/api/relay`. |
| `switch_pay_x402` | Handles HTTP 402: pays with a `zk_spend` and redeems the receipt. |
| `switch_repay_debt` | `vault.repay` from the revenue account, optionally sends profit to the sponsor. |
| `switch_refinance_scan` | Borrow rates across the pinned pools. Read only; the vault cannot be migrated. |
| `switch_exit_plan` | An account's Blend positions on Mainnet and the move out of closed pools: flash loan, health and APY after, blockers. Read only. |
| `switch_guard_state` | Whether a smart wallet has MoveGuard as a signer, its rule, and whether the rule holds now. Read only. |
| `switch_keeper_move` | Sends `SwitchRouter.migrate` for the wallet with only a Policy signature. Refused with the reason, before anything is sent, unless the rule holds. |

| Variable | Default |
|---|---|
| `SWITCH_CARD_FILE` | unset; needed only for the card tools |
| `SWITCH_RELAY_URL` | `http://localhost:3000/api/relay` |
| `SWITCH_ALLOWED_MERCHANTS` | the demo merchant (comma separated G or C addresses) |
| `SWITCH_MAX_TX_USDC` | `5` |
| `SWITCH_BURST_MAX`, `SWITCH_BURST_WINDOW_SEC` | `3`, `600` |
| `SWITCH_MIN_MARGIN_BPS` | `500` |
| `SWITCH_REVENUE_SECRET` | unset; needed only for `switch_repay_debt` |
| `SWITCH_KEEPER_SECRET` | unset; needed only for `switch_keeper_move` (a funded Testnet account) |

The card file contains the card secret and the card's spend state. Keep it private, and do not use the same file from
two places at once. The prover is `snarkjs` (GPL-3.0), so this package is distributed under GPL-3.0.
