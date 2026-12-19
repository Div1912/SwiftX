# @switch/mcp-server

Model Context Protocol server (stdio) that lets an AI agent spend from a SWITCH V4 private card on **Stellar Testnet**.
Unaudited, experimental. The agent is configured with a card file only: no XLM, no USDC, no sponsor key.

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

| Variable | Default |
|---|---|
| `SWITCH_CARD_FILE` | required |
| `SWITCH_RELAY_URL` | `http://localhost:3000/api/relay` |
| `SWITCH_ALLOWED_MERCHANTS` | the demo merchant (comma separated G or C addresses) |
| `SWITCH_MAX_TX_USDC` | `5` |
| `SWITCH_BURST_MAX`, `SWITCH_BURST_WINDOW_SEC` | `3`, `600` |
| `SWITCH_MIN_MARGIN_BPS` | `500` |
| `SWITCH_REVENUE_SECRET` | unset; needed only for `switch_repay_debt` |

The card file contains the card secret and the card's spend state. Keep it private, and do not use the same file from
two places at once. The prover is `snarkjs` (GPL-3.0), so this package is distributed under GPL-3.0.
