# @switch/sdk

TypeScript SDK for SWITCH: move a Blend V2 loan (debt + collateral) from one pool to another in one
Stellar transaction, without upfront repay capital. **Stellar Testnet only, unaudited.**

All amounts are raw integers (`bigint`, i128). There are no floats anywhere near amounts.

## Build

From the repo root: `npm run sdk:build`. Output goes to `sdk/dist`: an ESM bundle plus `.d.ts` files.
`@stellar/stellar-sdk` ^17.5 is a peer dependency. The types are written for `moduleResolution: "bundler"`.

## Use

```ts
import { getPosition, positionHealth, quoteFromPosition, checkRoute, withGuards,
         prepareMigrate, executeMigrate, comparePools, discoverPools, migrationHistory } from "@switch/sdk";

const a = await getPosition(POOL_A, wallet);            // debt + collateral per reserve, raw i128
const hf = await positionHealth(a);                     // 7 decimals, 1_0000000n = 1.0
const q = quoteFromPosition(a);                         // repay R, withdraw W, deposit S, or a reason string
const route = await checkRoute(POOL_B, wallet, q);      // dest oracle age, liquidity, HF after, block reasons

const intent = withGuards(baseIntent, ledger, { minHf: 1_2500000n });  // expiry, min HF, max dest debt
const { auth } = await prepareMigrate(router, intent);  // simulate: shows the exact auth tree to sign
const receipt = await executeMigrate(router, intent, sign, onStatus, onSubmitted);
// receipt.status: confirmed | reverted | expired | rejected
```

The SDK also provides:

- **Pools:** `discoverPools` finds pools (factory events, backstop reward zone, known list). `comparePools` ranks
  them by borrow APY after the move, net yearly savings, cost and break-even days.
- **Risk:** `scanPool` and `assess` give PoolGuard signals (oracle age, deviation from a reference oracle,
  utilization spikes, HF).
- **Policy:** `evaluatePolicy` applies a rescue policy (trigger HF, max APY, allowed pools). It only suggests;
  the user still signs.
- **History:** `migrationHistory` reads a wallet's migrations from the routers' `migrated` events. `verifySaved`
  re-checks saved tx hashes with `getTransaction` and keeps only successful SWITCH migrations for that wallet.
  Nothing is reported from local data alone.

Network settings come from `SWITCH_RPC` / `SWITCH_PASSPHRASE` (default: Testnet RPC). Contract IDs for the
Testnet deployment are in `apps/cli/testnet.json` in this repo.
