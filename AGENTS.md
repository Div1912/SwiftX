# AGENTS.md

How to build, run and check SWITCH. Written for hackathon judges and for AI coding agents.

## What SWITCH is

A way out of lending pools on Stellar. The main feature, SeatSwap, lets a saver leave a Blend pool or a vault that has no cash: the saver signs one offer, a buyer takes it, and the savings and the money change hands in one transaction. The second moves a Blend loan (debt and collateral together) from one pool to a cheaper or safer pool in one signed transaction, using a flash loan from the new pool. Contracts are in `contracts/`, the shared TypeScript SDK in `sdk/`, the web app in `apps/web/`, the CLI in `apps/cli/`.

Network: Stellar Testnet only. Unaudited. Every contract ID is in `apps/cli/testnet.json` and in the README.

## Requirements

Node 22.12 or newer. For the contracts: Rust stable with the `wasm32v1-none` target and Stellar CLI 30.

## The demo commands

```bash
npm install
npm run demo:seat    # a saver leaves an empty Blend pool
npm run demo         # a loan moves between two pools
```

No keys, no env file and no wallet for either. `demo:seat` (`sdk/seat-demo.ts`) makes three fresh Testnet accounts, has one of them borrow almost all of Pool A's cash, shows Blend refusing a 200 USDC withdrawal, then settles the saver's signed offer with `SeatSwap.take`. Exit code 0 means Blend refused and the swap confirmed.

`demo` makes a fresh Testnet account, funds it from Friendbot, adds a USDC trustline, opens a loan on Pool A, checks the route, and moves the loan to Pool B with `SwitchRouter.migrate`. Each step prints its transaction hash with a Stellar Expert link. Exit code 0 means every step confirmed on chain.

If PriceGuard has fewer than two fresh feeds (RedStone and Chainlink update Testnet slowly), router v4 refuses on purpose, so the demo says so and uses router v3, which checks Pool B against Reflector only.

Optional settings: `DEMO_COLLATERAL_XLM` (default 200), `DEMO_BORROW_USDC` (default 5), `DEMO_ROUTER=v3` (force the fallback), `SWITCH_RPC`, `SWITCH_FRIENDBOT`.

## Tests

```bash
cargo test --workspace     # contract tests on the real Blend V2 pool code, including seeded property tests
npm test                   # SDK and server tests
npm run test:v4            # private card, relayer and x402 tests
npm run test:zk            # circuit and prover tests
npx tsc --noEmit           # type check
npm run check:proofs       # every cited Testnet transaction exists and matches its row
```

CI (`.github/workflows/ci.yml`) runs all of these plus the web build on every pull request.

## Other ways in

- Live Mainnet savings and cash, read only: `npm run cash`, or `npm run cash -- <address>`.
- Live app: https://swift-six-peach.vercel.app/ (create a passkey wallet, then press Get test XLM and Get test USDC).
- CLI: `npm run switch -- inspect <wallet>`, also `quote`, `compare`, `watch`, `history`.
- Web app locally: `cp apps/web/.env.example apps/web/.env.local` then `npm run web`. Without server keys, a Varial wallet can borrow, repay, pay and move a loan. The README lists which keys turn on which features.
- Proof transactions, including on purpose failures: `PROOFS.md`.
- Automatic move proof: `npx tsx scripts/move-guard-proof.ts` (after `stellar contract build`) deploys MoveGuard and a smart wallet, then a keeper moves the loan with no owner signature and is refused on a second try.

## Rules for agents changing this repo

- Never commit secrets or private keys. Server keys go in `apps/web/.env.local`, never in `NEXT_PUBLIC_` variables.
- Keep amounts as `bigint` in raw units; no floating point for money.
- Contract changes need a test in that contract's `tests/` folder.
- What is unfinished or simulated is listed under Honest limitations in the README. Keep that list true.
