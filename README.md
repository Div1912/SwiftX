<div align="center">

<img width="120" alt="SWITCH logo" src="./assets/brand/logo.svg" />

# SWITCH

### Move your loan, borrow, pay and share credit on Stellar, each in one signature.

SWITCH is a credit layer on top of **Blend V2**. It moves a whole loan to a better pool in **one atomic transaction with no upfront repayment capital**, lets you **pay anyone in USDC by borrowing the shortfall** in the same transaction, and lets a wallet you trust spend a **capped credit line**. It also has **private spend cards backed by zero-knowledge (ZK) proofs**, and lets **AI agents pay for data over x402 (HTTP 402)** with such a card. Spending limits and safety checks are enforced by Soroban contracts, not by the app.

[![CI](https://github.com/Div1912/SwiftX/actions/workflows/ci.yml/badge.svg)](https://github.com/Div1912/SwiftX/actions) &nbsp;•&nbsp; ![Network](https://img.shields.io/badge/Stellar-Testnet-orange) &nbsp;•&nbsp; ![Status](https://img.shields.io/badge/status-unaudited-red) &nbsp;•&nbsp; ![Contract tests](https://img.shields.io/badge/contract_tests-41-brightgreen) &nbsp;•&nbsp; ![Unit tests](https://img.shields.io/badge/unit_tests-40-brightgreen)

### 🔗 [Live demo: https://swift-six-peach.vercel.app/](https://swift-six-peach.vercel.app/)

<a href="https://swift-six-peach.vercel.app/"><img width="900" alt="SWITCH landing page" src="./assets/screenshots/01-landing.jpg" /></a>

> **Testnet only, unaudited.** Do not use real funds. Everything below was executed on Stellar Testnet, and every claim links to a real transaction or to a test you can run.

[**Live demo**](https://swift-six-peach.vercel.app/) · [The problem](#the-problem) · [The solution](#the-solution) · [Stellar tools](#stellar-tools-used) · [Features](#features) · [Product tour](#product-tour) · [Architecture](#architecture) · [ZK and x402](#v4-private-zk-spend-and-x402-payments-testnet) · [Contracts](#smart-contracts) · [Proof](#testnet-proof-real-transactions) · [Run it](#getting-started)

</div>

## What SWITCH does

| | Feature | In one line |
|---|---|---|
| 🔁 | **Switch pool** | Move a whole loan to a better pool in one transaction, with no repayment cash. |
| 💸 | **Pay** | Pay in USDC and borrow any shortfall in the same transaction. |
| 🤝 | **Credit lines** | Let someone you trust spend a capped amount against your collateral. |
| 🕶️ | **ZK private cards** | A zero-knowledge proof pays the merchant. The card, its limit and its balance stay hidden. |
| 🤖 | **x402 for AI agents** | An agent buys data over HTTP 402 and pays with a private card, through an MCP server. |
| 🔑 | **No seed phrase** | Sign in with a passkey and receive money at `name@switch`. |
| 🏦 | **Pay hub** | Pay a Stellar address, a local bank QR or cash out to INR (bank leg simulated), from four funding sources. |
| 🏢 | **Business treasury** | Salary streams, private cards, vendor invoices and a CFO statement in one screen. |

## Table of Contents

1. [The problem](#the-problem)
2. [The solution](#the-solution) and [Stellar tools used](#stellar-tools-used)
3. [Features](#features)
4. [Product tour (screenshots of every page)](#product-tour)
5. [Architecture](#architecture)
6. [Smart contracts and addresses](#smart-contracts)
7. [Testnet proof: real transactions](#testnet-proof-real-transactions)
8. [V2: Borrow, Pay and Repay](#v2-borrow-pay-and-repay)
9. [V3: Credit lines (shared credit)](#v3-credit-lines-shared-credit)
10. [V4: ZK private spend and x402](#v4-private-zk-spend-and-x402-payments-testnet) and [V5: Pay hub, business, salary](#v5-pay-hub-business-treasury-and-streaming-salary)
11. [SDK (`@switch/sdk`)](#sdk-switchsdk)
12. [CLI](#cli)
13. [API reference](#api-reference)
14. [Getting started](#getting-started)
15. [Project structure](#project-structure)
16. [Security notes](#security-notes)
17. [Honest limitations](#honest-limitations)
18. [Roadmap](#roadmap)

---

## The problem

**Borrowing on Stellar is easy to start and hard to manage.** A Blend V2 loan lives in one isolated pool, with that pool's interest rate, oracle and risk. Leaving it, spending the credit it gives you, or sharing that credit with someone takes spare cash, several transactions, or handing over your keys.

### Who this hurts

| Who | What happens to them | What they have to do today |
|---|---|---|
| **A borrower paying too much** | Another pool now charges far less than theirs. | Find cash equal to the **whole debt**, repay, withdraw collateral, deposit again and borrow again. Without that cash they stay and overpay. |
| **A borrower whose pool turns risky** | The price feed goes stale or is manipulated, or their health factor is falling. | The same long exit, with the same spare cash, at the worst possible moment. |
| **Someone who holds XLM and needs to pay in USDC** | They do not want to sell their XLM. | Borrow in one step, wait, then send in another. |
| **A family, a small team or a software agent that needs to spend** | One person has the collateral, another has to make the payment. | Hand over keys or send money up front, with no limit, no expiry and no way to take it back. |
| **A first-time user** | They have never used a crypto wallet. | Install an extension, save a seed phrase, add a trustline, find test tokens and copy 56-character addresses. |

*An illustration:* someone owes 1,000 USDC at 15% a year while another pool charges 3%. Staying costs about 120 USDC a year more, and moving by hand needs 1,000 USDC they do not have. Real rates change all the time.

### Why it matters

Pool risk is not theoretical. On 22 February 2026 the YieldBlox DAO pool on Blend V2 lost more than $10 million after one trade in a very thin market moved the price its oracle reported ([BlockSec's analysis](https://blocksec.com/blog/yieldblox-dao-incident-on-stellar-oracle-misconfiguration-enabled-a-10m-drain)). It was a pool configuration failure, not a flaw in Blend's core contracts, and a price that is fresh is not always a price you can trust. SWITCH cannot undo such a loss. It helps a borrower see a warning and move while a verified exit still exists.

Blend V2 held about $103M TVL and $12M of active loans when the design spec was written (DeFiLlama, 16 Dec 2026). TVL is not the addressable market, and no demand numbers are claimed here.

## The solution

SWITCH turns each of those problems into **one signature**, and puts the safety rules **inside the contracts** so a bug or a bad quote in the app cannot move your money the wrong way.

| Problem | SWITCH answer | How it stays safe |
|---|---|---|
| 1 and 2: move a loan, or evacuate | **Switch pool.** The *destination* pool lends the repayment (a Blend flash loan), the old debt is repaid, the collateral is released and re-deposited on the new pool, all in a single atomic Soroban call. No spare cash needed. | All or nothing. The router reverts unless the destination oracle is fresh, valid and near an independent reference, the source debt is exactly 0, nothing is left in the router, and your health factor and debt caps hold. |
| 3a: spend what you could borrow | **Pay.** Pays any address in USDC. Wallet cash is used first; any shortfall is borrowed in the **same transaction** by `CreditPayRouter`. | The router has no custody. It reverts unless the recipient got exactly the amount, your collateral is unchanged, debt is under your signed cap and health survives a price shock. |
| 3b: let someone else spend | **Credit lines.** You lock XLM in your own vault and issue a capped, expiring USDC line to a wallet. That wallet pays with one signature and owns no collateral, no USDC and no trustline. | Every spend is checked on chain against the limit, expiry, oracle and a stressed health factor. You can cancel any time. Cancelling takes effect on the next ledger. |
| First-time friction | **Passkey sign-in** (no extension, no seed phrase, fees paid for you), a **`name@switch` ID** instead of a long address, and one-click test funds. | The passkey never leaves your device. The fee server pays only for this app's contracts. The passkey stack is unaudited. |
| Spending without showing your limit, or letting an agent pay | **ZK private cards and x402.** The sponsor hands out cards. A payment is a zero-knowledge proof, and an AI agent can use one to buy data over HTTP 402. | The contract verifies the proof, limit and health on chain. Amount and recipient are public. The proof setup is unaudited. |
| Trust | **Testnet proof page** and on-chain history. | Nothing is listed as done unless the chain confirms it. Failed guards are shown as real reverted transactions. |

The switch flow, in one picture:

```
Borrower signs ONE transaction
  └─ SwitchRouter.migrate(intent)
       ├─ approve(exact S collateral → pool B, short expiry)
       └─ Pool B.flash_loan(borrow R, supply S as collateral)
            └─ FlashReceiver.exec_op              ← called back by Pool B
                 └─ Pool A.submit([Repay R, WithdrawCollateral W])
       Pool B settles: pulls S collateral from the borrower, books the new debt
       Router final checks: source debt == 0, per-token balance delta == 0, HF ≥ your minimum
```

- **No upfront capital:** in the real Testnet runs the borrower's wallet held 0 free USDC at the start.
- **Destination-first:** the new pool funds the repayment, so a failing *source* oracle does not block an evacuation.
- **Verified, never "safe":** a route is shown only if it passes independent checks. SWITCH never labels a pool "safe" or "risk-free". If a move cannot be verified, the app shows *why* it is blocked.

## Stellar tools used

| Stellar tool | What SWITCH uses it for | Where |
|---|---|---|
| **Soroban smart contracts** (`soroban-sdk` 25.3.2) | The router, flash receiver, pay router, credit vaults, name registry and oracle adapter. All safety checks run here | [`contracts/`](./contracts) |
| **Soroban authorization** (`require_auth`, `authorize_as_current_contract`) | One signature covers the exact nested calls of a loan move | [`contracts/switch-router`](./contracts/switch-router) |
| **Blend V2** pools, including `flash_loan` | Lending, borrowing, and the flash loan that moves a loan with no spare cash | [`contracts/blend-wasm`](./contracts/blend-wasm) |
| **Reflector oracle** through a SEP-40 adapter | Real Testnet prices for the pools | [`contracts/reflector-adapter`](./contracts/reflector-adapter) |
| **Stellar JavaScript SDK** (`@stellar/stellar-sdk` 17) | Building, simulating, signing and decoding transactions | [`sdk/`](./sdk) |
| **Soroban RPC** | Simulation, submission, ledger reads, and `getEvents` for history and pool discovery | [`sdk/tx.ts`](./sdk/tx.ts), [`sdk/history.ts`](./sdk/history.ts) |
| **Horizon** | Checking saved activity against the chain and finding a passkey wallet again | `/api/activity`, `/api/passkey` |
| **Varial** (formerly Freighter, `@stellar/varial-sdk`) | Wallet sign-in and signing | [`apps/web/lib/wallet.ts`](./apps/web/lib/wallet.ts) |
| **Smart wallets with passkeys** (Passkey Kit, contract accounts with secp256r1) | Sign in with Face ID, fingerprint or Windows Hello. The wallet is a contract (C-address) | [`apps/web/passkey`](./apps/web/passkey) |
| **Fee-bump transactions** | Sponsoring the fee of a loan move | `/api/sponsor` |
| **Stellar Asset Contract and classic assets** | XLM as collateral, USDC as debt, one-click trustline | app banners |
| **Soroban BLS12-381 and Poseidon host functions** | Verifying a zero-knowledge proof on chain for private spends | [`contracts/private-credit-vault`](./contracts/private-credit-vault) |
| **x402** (HTTP 402 payments) and **MCP** | Letting an AI agent pay for data with a private card | `/api/x402/stellar-alpha`, [`packages/mcp-server`](./packages/mcp-server) |
| **SEP-7** payment links and **SEP-53** message signing | Scanning payment QR codes, and proving wallet ownership for saved settings | [`apps/web/lib/qr.ts`](./apps/web/lib/qr.ts), `/api/data` |
| **stellar-cli** 30.1, **Friendbot** and **Stellar Expert** | Building and deploying, free test XLM, and a public link for every proof | scripts and this README |

---

## Features

**Move a loan (V1)**
- One-signature migration of a full Blend V2 position (1 debt asset + 1 collateral asset) between two pinned pools.
- Three on-chain invariants: explicit borrower auth, fresh and valid destination oracle (also within a deviation bound of an independent reference), and `source_debt == 0` with zero router and receiver balance change.
- Guardrails you sign into the intent: expiry ledger, minimum health factor on the destination, maximum new destination debt.
- **Pool discovery and comparison:** finds Blend pools from factory events, ranks them by yearly savings after your debt moves, shows cost and break-even days, and shows the reason a pool is blocked (for example "oracle price is 87150 s old (max 1800 s)").
- **PoolGuard radar:** while the app is open it checks both pools every 30 s for stale or aging oracles, price deviation, utilization spikes and health-factor drops, and raises an evacuation alert.
- **Rescue policy (suggest-only):** your own rules (trigger HF, required HF after, max APY, allowed pools) pre-fill a route. You still review and sign every move.
- **Fee sponsorship:** one strict server route wraps the borrower-signed transaction in a Stellar fee-bump, with an automatic "pay the fee myself" fallback.
- Real **Reflector** oracle (Testnet CEX/USD feed) through a SEP-40 adapter contract.
- **Receipts:** transaction hash, Explorer link, before and after positions, the real fee payer and the XLM charged. If the "after" state cannot be read it says so, it never invents it.

**Borrow, pay and repay (V2)**
- **Borrow:** supply XLM and borrow USDC in one standard Blend `submit`, with a *stress-adjusted* safe limit (health must stay at least 1.30 after a 20% collateral drop; configurable, not a guarantee).
- **Pay:** wallet cash first, shortfall borrowed in the same transaction, one signature (`CreditPayRouter.borrow_and_pay`). If your cash covers it, it is a plain transfer.
- **Repay (Cashflow Shield):** give a target health factor, an optional amount to keep and an optional cap. It suggests the exact repayment (rounded up) from your live wallet balance and sends a standard Blend `Repay`.

**Credit lines (V3)**
- **Your own vault per wallet:** one click deploys a vault from the pinned vault WASM. The address is computed from your wallet, so anyone can find an issuer's vault from the issuer's address.
- **Issue lines:** pick a spender wallet, a spending limit, validity in days, a price-drop plan and a lowest safe health factor. A live card previews what the spender will see.
- **Lines-first dashboard:** each line is a card with limit, used, available, expiry, **Repay**, **Copy link for spender**, **Cancel this line** and its on-chain history.
- **Lines show up on the spender's wallet by themselves.** The app finds credit lines issued to the connected wallet from on-chain `LineGranted` events and checks that the vault is an instance of the pinned WASM, so a look-alike contract cannot show a fake card.
- **History from the chain:** issued, spent (amount and recipient) and cancelled, per line.
- **Spender flow:** card, "Make a payment", "Repay what you used". The spender needs no collateral, no USDC and no trustline, only XLM for the network fee.
- **Pay links:** a link prefills recipient, amount and label.

**ZK private cards and x402 (V4)**
- **Private spend:** a BLS12-381 Groth16 proof, checked on chain, shows that an active card with room under its limit approved exactly this payment. The holder signs nothing and needs no Stellar account.
- **Encrypted memos and auditor link:** invoices are encrypted to the sponsor, who can share a read-only statement.
- **AI agents:** an MCP server gives an agent a card file and nothing else. A Policy Critic checks each payment first.
- **x402:** `/api/x402/stellar-alpha` answers HTTP 402 and releases data after a 2 USDC private-card payment (our own `zk-spend` scheme).

[How V4 works and its Testnet proof](#v4-private-zk-spend-and-x402-payments-testnet)

**Wallet and onboarding**
- **Two ways to sign in:** a passkey (Face ID, fingerprint, Windows Hello or your phone) that creates a smart wallet, or the Varial (formerly Freighter) extension. No passwords. Testnet only.
- **Universal ID (`name@switch`):** chosen during onboarding and stored on chain by the `SwitchNames` contract. Only the owner can claim it, and it is never released or re-pointed. The ID and display name are public.
- **One-word payee search:** type part of a name or ID. People you paid before rank first and near misses are offered as "Did you mean?". Nothing is chosen until you tap it.
- **Passkey smart wallet (Testnet Experimental, Unaudited Passkey Kit):** a passkey user gets the whole app: borrow, repay, pay, move a loan and issue credit lines. The app pays the network fee. Saved rules, tracked lines and the private card file stay in the browser for these wallets, because a passkey cannot sign a message.
- **One-click Add USDC:** a banner on every app page when the wallet has no trustline for the pools' USDC. One Freighter approval creates it.
- **One-click Get test USDC:** a Testnet faucet banner when the wallet has the trustline and little USDC.

**Trust and history**
- **Testnet proof page** (public at `/proof`, and inside the app): real transactions for what works and for what must fail.
- **Activity:** switches from on-chain router events; pay, borrow and repay saved to Supabase after being checked on chain, so history follows the wallet across devices.
- **Saved data lives in the database, not the browser:** rescue rules, tracked credit lines, recent payees and the private card file (encrypted with a wallet signature). Varial signs one message to open them. The browser keeps only the login session, the theme, an in-flight transaction and anything the database has not taken yet.
- **Passkey smart-wallet proof (experimental):** a C-address wallet opened its own position and moved it through the same router.
- **SDK + CLI + web app** share one TypeScript implementation. All amounts are raw `bigint`, no floats.

---

## Product tour

Sign in with a passkey or Varial (formerly Freighter), then use the sidebar: **Overview, Borrow, Repay, Pay, Switch pool, Credit lines, Activity, Proof.**

### 1. Landing page

What SWITCH does, how a move works, the on-chain checks, a savings calculator and a link to the public proof.

<img width="900" alt="SWITCH landing page" src="./assets/screenshots/01-landing.jpg" />

### 2. Overview

Open positions, the lowest health factor across both pools, your wallet balance, one-tap shortcuts, a risk-monitor banner (PoolGuard) and a card per pool with collateral, debt, health bar and the health factor after a 20% price drop.

<img width="900" alt="Overview" src="./assets/screenshots/02-overview.jpg" />

### 3. Borrow

Supply XLM, borrow USDC. The 25 / 50 / 75 / 100 % buttons fill the stress-adjusted safe limit; the preview shows health now and after a price drop, the live borrow rate and the USDC available in the pool.

<img width="900" alt="Borrow" src="./assets/screenshots/03-borrow.jpg" />

### 4. Repay (Cashflow Shield)

Set a target health factor, an amount of cash to keep and an optional cap. SWITCH suggests the exact repayment and shows debt and health after.

<img width="900" alt="Repay" src="./assets/screenshots/04-repay.jpg" />

### 5. Pay

Pay any `G…` or `C…` address in USDC. The quote splits the payment into what comes from your wallet and what is borrowed, all in one transaction.

<img width="900" alt="Pay" src="./assets/screenshots/05-pay.jpg" />

### 6. Switch pool

A five-step flow: **Choose pool, Safety check, Review and sign, Receipt, Auto-protect.** Compare ranks discovered pools by yearly savings; blocked pools show the exact reason. The review step shows pools, token IDs, R / W / S, expiry and the exact authorization tree, plus the "Gas sponsored" option.

<img width="900" alt="Switch pool: compare pools" src="./assets/screenshots/06-switch-compare.jpg" />

### 7. Credit lines: issuer

Your lines come first, as cards. Each line shows spender, status, limit, used, still available and expiry, with **Repay**, **Copy link for spender** and **Cancel this line**, plus that line's history. Below: your vault's collateral, debt and health. A wallet without a vault of its own sees one clear step first: create your vault.

<img width="900" alt="Credit lines: issuer view" src="./assets/screenshots/07-credit-lines-issuer.jpg" />

### 8. Credit lines: issue a new line

Spender wallet, spending limit, validity in days, the price drop to plan for and the lowest safe health factor. The card on the right is exactly what the spender will see.

<img width="900" alt="Credit lines: new line" src="./assets/screenshots/08-credit-new-line.jpg" />

### 9. Credit lines: spender

The line appears on the spender's wallet without any manual linking. If several people issued lines, each issuer's vault is a chip above the card. The spender can pay, or repay what they used, and sees the line's history.

<img width="900" alt="Credit lines: spender view" src="./assets/screenshots/09-credit-line-spender.jpg" />

### 10. One-click Add USDC

If the wallet cannot yet hold the pools' USDC, a banner appears on every app page. One click, one wallet approval, and it is done. (A second banner offers free test USDC once the trustline exists.)

<img width="900" alt="Add USDC banner" src="./assets/screenshots/10-add-usdc.jpg" />

### 11. Activity

Pool moves confirmed on chain, and payments, borrows and repayments confirmed from this wallet. Each entry is confirmed on Testnet before it is saved.

<img width="900" alt="Activity" src="./assets/screenshots/11-activity.jpg" />

### 12. Testnet proof

Real Testnet transactions for what works (successes) and for what must fail (guards that reverted on chain). Every hash opens on Stellar Expert.

<img width="900" alt="Testnet proof page" src="./assets/screenshots/12-proof.jpg" />

---

## Architecture

```mermaid
graph TD
    classDef client fill:#101a16,stroke:#0f7a62,stroke-width:2px,color:#fff;
    classDef server fill:#101a16,stroke:#94A1F9,stroke-width:2px,color:#fff;
    classDef chain fill:#101a16,stroke:#facc15,stroke-width:2px,color:#fff;
    classDef ext fill:#101a16,stroke:#f87171,stroke-width:2px,color:#fff;

    subgraph Clients
        WEB["Web app (Next.js 16)<br/>landing → login → /app/*, /proof"]
        CLI["CLI<br/>inspect · quote · compare · watch · history"]
        PK["Passkey script (experimental)<br/>scripts/passkey"]
    end

    SDK["@switch/sdk (TypeScript)<br/>positions · risk · rates · discover · guard · policy · history · credit · delegate · tx"]

    subgraph Server["Server routes (Next.js, Testnet only)"]
        SP["/api/sponsor<br/>fee-bump wrapper, strict allowlist"]
        ACT["/api/activity<br/>saved history (Supabase, optional)"]
        FAU["/api/faucet<br/>test USDC, rate limited"]
        RLY["/api/relay<br/>submits ZK spends"]
        X402["/api/x402<br/>paid data, HTTP 402"]
    end

    subgraph Stellar["Stellar Testnet (Soroban)"]
        RTR["SwitchRouter<br/>move a loan A to B"]
        RCV["FlashReceiver<br/>single-use ctx, callback auth"]
        CPR["CreditPayRouter<br/>borrow and pay"]
        VLT["DelegatedCreditVault<br/>one per wallet, capped lines"]
        ZKV["PrivateCreditVault<br/>ZK private spends"]
        PA["Blend V2 Pool A"]
        PB["Blend V2 Pool B"]
        ADP["Reflector adapter (SEP-40)"]
    end

    AG["AI agent<br/>MCP server"] --> RLY
    AG --> X402
    RLY --> ZKV
    ZKV --> PB

    subgraph External
        FRE["Varial wallet or passkey"]
        REF["Reflector oracle feed"]
        RPC["Soroban RPC + Horizon"]
        DB["Supabase (optional)"]
    end

    WEB --> SDK
    CLI --> SDK
    SDK -->|simulate / send / events| RPC
    WEB -->|sign| FRE
    WEB -->|signed migrate tx| SP
    WEB --> ACT
    WEB --> FAU
    ACT --> DB
    SP -->|fee-bump| RPC
    FAU -->|USDC payment| RPC
    PK -->|SDK 16 isolated| RPC
    RPC --> RTR
    RPC --> CPR
    RPC --> VLT
    RTR -->|prepare| RCV
    RTR -->|flash_loan| PB
    PB -->|exec_op callback| RCV
    RCV -->|submit: repay + withdraw| PA
    CPR -->|submit: borrow| PA
    CPR -->|submit: borrow| PB
    VLT -->|owns the position| PB
    PB -.->|oracle| ADP
    ADP --> REF
    class WEB,CLI,PK client;
    class SP,ACT,FAU server;
    class RTR,RCV,CPR,VLT,PA,PB,ADP chain;
    class FRE,REF,RPC,DB ext;
```

**Trust boundary:** the SDK only *estimates*; the contracts *enforce*. A relayer or sponsor can never move user assets by itself: it only pays a fee for a transaction the borrower already signed. The faucet only sends Testnet test USDC from its own issuer account and never touches user funds.

### Execution sequence

```mermaid
sequenceDiagram
    participant U as Borrower (wallet)
    participant R as SwitchRouter
    participant X as FlashReceiver
    participant B as Pool B (destination)
    participant A as Pool A (source)

    U->>R: migrate(intent) [borrower.require_auth]
    R->>R: preflight: pinned pools, expiry, B oracle fresh and near reference
    R->>B: (via token) approve(borrower → B, exact S, short expiry)
    R->>X: prepare(ctx)  [router only, single-use]
    R->>B: flash_loan(borrower, receiver, debt asset, R, [SupplyCollateral S])
    B->>X: exec_op(borrower, asset, R, fee)  [caller must be Pool B]
    X->>X: consume ctx first, authorize exact debt.transfer(X → A, R)
    X->>A: submit(borrower, spender=X, to=borrower, [Repay R, WithdrawCollateral W])
    A-->>U: collateral W and any over-repay refund go to the borrower
    B->>U: settle: pull S collateral (transfer_from), book new debt
    R->>R: source debt == 0, balances unchanged, debt ≤ max, HF ≥ min, emit Migrated
```

### Authorization tree (asserted in test #10)

Only the borrower signs, and exactly this tree — no other address, no extra call:

```
SwitchRouter.migrate(intent)
  ├─ collateral.approve(borrower → Pool B, S, expiry bucket)     exact S, never unlimited
  └─ PoolB.flash_loan(borrower, FlashLoan{R, receiver}, [SupplyCollateral S])
       └─ PoolA.submit(borrower, spender = receiver, to = borrower, [Repay R, WithdrawCollateral W])
```

The receiver pre-authorizes only the exact deeper call `debt.transfer(receiver → Pool A, R)` with `authorize_as_current_contract`.

---

## Smart contracts

Nine Soroban contracts on **Stellar Testnet**. Click an address to open it on Stellar Expert.

| # | Contract | What it does | Testnet address | Code |
|---|---|---|---|---|
| 1 | **SwitchRouter** | Moves a whole loan from pool A to pool B in one call | [`CBRUXKXWKQR445IZ3VIB5CUYLXCB5RJPGNLCZAP7I5AT5D7EJVKFAPEK`](https://stellar.expert/explorer/testnet/contract/CBRUXKXWKQR445IZ3VIB5CUYLXCB5RJPGNLCZAP7I5AT5D7EJVKFAPEK) | [272 lines, 15 tests](./contracts/switch-router) |
| 2 | **FlashReceiver** | Takes Blend's flash loan and repays pool A | [`CA2T2455RO3MUZYTSU24YIPCZFMSYGIAWGNJZEN3G7QIHDOYHZOUZTMH`](https://stellar.expert/explorer/testnet/contract/CA2T2455RO3MUZYTSU24YIPCZFMSYGIAWGNJZEN3G7QIHDOYHZOUZTMH) | [99 lines](./contracts/flash-receiver) |
| 3 | **CreditPayRouter** | Pays in USDC and borrows the shortfall in the same transaction | [`Pool A2: CD2PGO7T…5ESK`](https://stellar.expert/explorer/testnet/contract/CD2PGO7TIWE7M4MP2FWBZFJVRIXUISIZ5DYUQPUDPNJOQKUKBRQY5ESK)<br/>[`Pool B2: CBL347D4…7RMM`](https://stellar.expert/explorer/testnet/contract/CBL347D44AGW5JMO2WAKH7DYUQX7GU4LD6CK7P7SXU5ZLQ2Y3KTP7RMM) | [166 lines, 6 tests](./contracts/credit-pay-router) |
| 4 | **DelegatedCreditVault** | A capped, expiring credit line another wallet can spend. One vault per owner | [`Demo vault: CDN4J6JA…54KE`](https://stellar.expert/explorer/testnet/contract/CDN4J6JAIT4MYBMBGFAJNXRHDIBTMTXPQBFSAJY6DIEJNVL6MBU354KE) | [218 lines, 6 tests](./contracts/delegated-credit-vault) |
| 5 | **PrivateCreditVault** | Private card spends, verified with a zero-knowledge proof | [`CAJQSMKHQFC6LKUW6DEN34DFOIRQ5LJBJIENYOC5MRVMQAZFOYMWBCDN`](https://stellar.expert/explorer/testnet/contract/CAJQSMKHQFC6LKUW6DEN34DFOIRQ5LJBJIENYOC5MRVMQAZFOYMWBCDN) | [332 lines, 10 tests](./contracts/private-credit-vault) |
| 6 | **SwitchNames** | `name@switch` universal IDs | [`CALAIPPGZN6NIYVVUI564IEU56J2BDVMSHN3KGCGNQ6OOS2LENS5PYDQ`](https://stellar.expert/explorer/testnet/contract/CALAIPPGZN6NIYVVUI564IEU56J2BDVMSHN3KGCGNQ6OOS2LENS5PYDQ) | [112 lines](./contracts/switch-names) |
| 7 | **ReflectorAdapter** | Turns the Reflector price feed into the SEP-40 oracle Blend reads | [`CAX2QB43UZDQVNDLDGK4J2JR6X4FVNS4DZQOI5A2E5RK53DP3OLXQE4C`](https://stellar.expert/explorer/testnet/contract/CAX2QB43UZDQVNDLDGK4J2JR6X4FVNS4DZQOI5A2E5RK53DP3OLXQE4C) | [67 lines](./contracts/reflector-adapter) |
| 8 | **MockOracle** | Controllable prices, for tests and the first pools only | [`CCKOV2W2MK7LTUHZXTIYKLN2V22C7V45YQ5HHBRJLGFAHHXVSRMUNEWC`](https://stellar.expert/explorer/testnet/contract/CCKOV2W2MK7LTUHZXTIYKLN2V22C7V45YQ5HHBRJLGFAHHXVSRMUNEWC) | [48 lines](./contracts/mock-oracle) |
| 9 | **StreamingCreditVault** | Salary that vests ledger by ledger against the company's credit | [`Demo vault: CAKXTF3P…GZ6X`](https://stellar.expert/explorer/testnet/contract/CAKXTF3PEVCCHAGBKRYBH2BPGL7GYTMWN5IS2CAIC3BUAMBLWALXGZ6X) | [289 lines, 4 tests](./contracts/streaming-credit-vault) |

### Pools and tokens they use

| Item | Address |
|---|---|
| **Pool A2** (source, Reflector-priced) | [`CABLICNPMG2NVW5THEIZX7UJA7XGOV77BEBQC3PHDUKI3O2CA2W2HRES`](https://stellar.expert/explorer/testnet/contract/CABLICNPMG2NVW5THEIZX7UJA7XGOV77BEBQC3PHDUKI3O2CA2W2HRES) |
| **Pool B2** (destination, Reflector-priced) | [`CBZVZOFB5UQ6V4SOAQYSKR27WYKA25JDBLJVY43CVYY47MDGALLDRAPU`](https://stellar.expert/explorer/testnet/contract/CBZVZOFB5UQ6V4SOAQYSKR27WYKA25JDBLJVY43CVYY47MDGALLDRAPU) |
| Test USDC (debt asset) | [`CACBQB2YRZSIHRKN4HIZ2H7R7MBKNNCQI4CKXFINV3A74EOWPEHQU4II`](https://stellar.expert/explorer/testnet/contract/CACBQB2YRZSIHRKN4HIZ2H7R7MBKNNCQI4CKXFINV3A74EOWPEHQU4II) |
| XLM SAC (collateral asset) | [`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) |
| Reflector Testnet CEX/USD feed (14 decimals, 300 s resolution) | [`CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) |

All IDs are also in [`apps/cli/testnet.json`](./apps/cli/testnet.json), which the CLI, the scripts and the web app read.

<details>
<summary><b>How the loan move works: signed fields, the three rules and error codes</b></summary>

#### SwitchRouter: `contracts/switch-router/src/lib.rs` (272 lines)

| Function | Description |
|---|---|
| `__constructor(config)` | Pins pool A, pool B, debt token, collateral token, the reference oracle, the receiver, max oracle age and max deviation (bps). Pools must differ. |
| `migrate(intent)` | The atomic migration. Requires `borrower` auth, runs preflight, calls the receiver and Pool B, then verifies the final state. |

**`MigrationIntent`** (signed by the borrower, nothing hidden):

| Field | Meaning |
|---|---|
| `borrower` | Position owner, signs |
| `source_pool` | Pool A (must equal the pinned one) |
| `dest_pool` | Pool B (pinned, ≠ A) |
| `repay_cap` R | Flash amount = max new debt on B |
| `withdraw_cap` W | Collateral out of A |
| `deposit` S | Collateral into B, `S ≤ W` |
| `expiry_ledger` | Router reverts after this ledger |
| `min_hf` | Your minimum health factor on B after (7 decimals) |
| `max_dest_debt` | Your cap on the new debt on B |

**The 3 invariants (revert on failure):**

1. **Explicit auth:** `borrower.require_auth()` in the router; the receiver accepts `prepare` only from the router and `exec_op` only from pinned Pool B with a matching context.
2. **Destination oracle fresh and valid:** SEP-40 `lastprice` exists, price > 0, timestamp not in the future and within max age, for both assets, *before* calling Pool B; B's price must also be within `max_deviation_bps` of the independent reference oracle. The source oracle deviation is only *reported* in the event (so an evacuation from a failing source still works).
3. **After B returns:** `source_debt == 0` and router + receiver token balance delta `== 0` per touched token.

Extra reconciliation: collateral actually released by A, collateral actually deposited on B (dust tolerance 10 stroops), borrower wallet delta ≥ 0, new debt ≤ `max_dest_debt`, in-contract health factor ≥ max(`min_hf`, Blend's minimum).

| Error | Code | Meaning |
|---|---|---|
| `BadPool` | 1 | Pools not the pinned pair |
| `BadAmount` | 2 | Invalid R / W / S / max debt |
| `BadOracle` | 3 | Destination oracle missing, stale, future or non-positive |
| `SourceDebtLeft` | 4 | Source debt not fully cleared |
| `BalanceDelta` | 5 | Router/receiver balance changed |
| `Expired` | 6 | Intent past its expiry ledger |
| `HfTooLow` | 7 | Health factor on B below your minimum |
| `DestDebtTooHigh` | 8 | New debt above your cap |
| `OracleDeviation` | 9 | Destination price too far from the reference |
| `Reconcile` | 10 | Collateral accounting mismatch |

#### FlashReceiver: `contracts/flash-receiver/src/lib.rs` (99 lines)

| Function | Description |
|---|---|
| `prepare(ctx)` | Router only. Stores a single-use context (borrower, assets, R, W). |
| `exec_op(from, token, amount, fee)` | Blend callback. Requires Pool B as caller, **consumes the context first**, checks borrower/asset/amount/fee, authorizes only the exact `debt.transfer(self → A, R)`, then calls `A.submit`. Never calls the router or Pool B. |

#### Supporting contracts

| Contract | Purpose |
|---|---|
| `contracts/reflector-adapter` (67 lines) | SEP-40 adapter: maps a Stellar token to a Reflector symbol, rescales to 7 decimals, passes the timestamp through. Lets Blend pools use the real Reflector feed. |
| `contracts/mock-oracle` (48 lines) | Controllable oracle for tests and the first Testnet pools. |
| `contracts/blend-wasm/pool_v2.0.0.wasm` | Pinned Blend V2 pool WASM (sha256 `a41fc53d…350e`), imported with `contractimport!`. The full Blend repo is never cloned or compiled. |

</details>

<details>
<summary><b>Older deployments, Blend infrastructure and other IDs</b></summary>

| Item | Address |
|---|---|
| SwitchRouter v2 (older, mock-oracle pools) | [`CCAAPKSOQRXCZB72XIQJWTGEJ3GT3DIZCPEBSHRDEBYJRCRPHEUI5CX6`](https://stellar.expert/explorer/testnet/contract/CCAAPKSOQRXCZB72XIQJWTGEJ3GT3DIZCPEBSHRDEBYJRCRPHEUI5CX6) |
| FlashReceiver v2 | [`CCHLB5RZYVYHZ72IABDGWUYQHT4MBUQD3MSVWPHU3VGXRCVMUPMYILFD`](https://stellar.expert/explorer/testnet/contract/CCHLB5RZYVYHZ72IABDGWUYQHT4MBUQD3MSVWPHU3VGXRCVMUPMYILFD) |
| Old Pool A (mock oracle) | [`CBC3DIG2IMNMCC2UDC7ZVVEOTARK6QD5HQMST7VK735HOO7XQTCC7SVB`](https://stellar.expert/explorer/testnet/contract/CBC3DIG2IMNMCC2UDC7ZVVEOTARK6QD5HQMST7VK735HOO7XQTCC7SVB) |
| Old Pool B (mock oracle) | [`CDJNW44UEJ7OM5FAGSZABXQ3MJC75H6EV3THEYO7PSPDDKTZT27KFPGM`](https://stellar.expert/explorer/testnet/contract/CDJNW44UEJ7OM5FAGSZABXQ3MJC75H6EV3THEYO7PSPDDKTZT27KFPGM) |
| Pool factory | [`CAPQXQ3UKMBZEK3PGZELR46D7DMT3R4E3URVNT524YYXSLEQWVCMRIKK`](https://stellar.expert/explorer/testnet/contract/CAPQXQ3UKMBZEK3PGZELR46D7DMT3R4E3URVNT524YYXSLEQWVCMRIKK) |
| Backstop | [`CAYPN3UTAWY7ZSR6VO7DPDZ7YZ5ICJIXN2QBYHA6E6GZLRSTSLLWUBQB`](https://stellar.expert/explorer/testnet/contract/CAYPN3UTAWY7ZSR6VO7DPDZ7YZ5ICJIXN2QBYHA6E6GZLRSTSLLWUBQB) |
| Emitter | [`CBCOVFWXMMSTC5AUQYLW6N4KPCQICTNQHS6GL3Q6VN4PSUBMQGVLLIPK`](https://stellar.expert/explorer/testnet/contract/CBCOVFWXMMSTC5AUQYLW6N4KPCQICTNQHS6GL3Q6VN4PSUBMQGVLLIPK) |
| Fee sponsor account (Testnet) | [`GCYOWNF4MLPXXIW4TS2LSRGFXBEEGBV6XEZNV7FSXZJ7NPSAGCEN7PX2`](https://stellar.expert/explorer/testnet/account/GCYOWNF4MLPXXIW4TS2LSRGFXBEEGBV6XEZNV7FSXZJ7NPSAGCEN7PX2) |
| Credit vault WASM hash | `1ab39abb9bfa3d42fdeb16a8fb27b6dd7df411c8ffbb6475d0590c6ecaf92f4d` |
| Private vault WASM sha256 | `f1d2f83bc5797800da02c9950b03f18016488119dcb2bc59d53823455b1a1b27` |

</details>

---

## Testnet proof: real transactions

### Universal IDs and passkey wallets

| Item | Value |
|---|---|
| ID claimed by a passkey wallet | [`c62cb18c…81e2fd`](https://stellar.expert/explorer/testnet/tx/c62cb18cf3cc8474ceb04adf2699b244e8ee927ad65da1241e8fe1feeb81e2fd) |
| Passkey wallet paid `demo_store@switch` | [`33b49e2a…7be117e0`](https://stellar.expert/explorer/testnet/tx/33b49e2a32b3aaa538ab6db513af259ce08ba6403a8949e63d241efa6be117e0) |

These runs used a virtual passkey authenticator in headless Edge, not a real device.

Every row is a real Stellar Testnet transaction. The failures were sent **on purpose** so each guard has a real, inspectable failed transaction.

### Migrations that succeeded

| Scenario | Transaction |
|---|---|
| First atomic migration A → B (router v1, mock-oracle pools) | [`5aacecb9…d3156b`](https://stellar.expert/explorer/testnet/tx/5aacecb926155dc7cbe73d884574e18e730c6c023cda754642386901e2d3156b) |
| Intent v2 guards (expiry, min HF, max debt, reconciliation) | [`005f24b4…18bb9a`](https://stellar.expert/explorer/testnet/tx/005f24b4002098286af6b09b6de19e1d77337fa5d8868fb578d520bf3318bb9a) |
| Reflector-priced pools A2 → B2 (router v3), 8000 XLM / 300 USDC | [`83948cbb…5e7f04`](https://stellar.expert/explorer/testnet/tx/83948cbb5f7d9fe93c4d4631bf25c896c6a259e53108d4000205811b315e7f04) |
| **Fee-sponsored** (the sponsor is the fee payer, 0.2618455 XLM) | [`aa978492…0a65f3`](https://stellar.expert/explorer/testnet/tx/aa97849201ee3e052926d7a692ec88f415dd0676d9a5326e5d2b78b0910a65f3) |
| **Freighter in the browser** (A2 → B2, router v3, fee paid by the borrower; repaid 100.1006131 USDC, moved 3000 XLM, HF after 2.00) | [`bded7be0…9135a9`](https://stellar.expert/explorer/testnet/tx/bded7be07ff5140a27ff6420bf5afca1e509e5108b8dfbada867f0946d9135a9) |
| **Passkey smart wallet** (C-address with its own position) | [`d825e7e8…0354f0`](https://stellar.expert/explorer/testnet/tx/d825e7e804f8fc4bc66e8e36e210e2d607836da1308169a73920b620cd0354f0) |

### Migrations that reverted on chain (as they should)

Each used a valid simulation, then sent with one intent field changed, so the router's own check rejected it:

| Guard | Router error | Transaction |
|---|---|---|
| Destination health factor below the user's minimum | `#7 HfTooLow` | [`e095bd5a…a43e4a`](https://stellar.expert/explorer/testnet/tx/e095bd5a54d4e6a255ebae6e2ce6d47178fb3c1c02b7364a0059a89557a43e4a) |
| New destination debt above the user's maximum | `#8 DestDebtTooHigh` | [`9d2a7d5f…44b5ef`](https://stellar.expert/explorer/testnet/tx/9d2a7d5f70239791577f3263c24c08250dbfb505a138c1c57841cb942844b5ef) |
| Intent past its expiry ledger | `#6 Expired` | [`777ed683…7371e2`](https://stellar.expert/explorer/testnet/tx/777ed68373d68264cce42240e2250a9c25e6b9d1630835097d92083cea7371e2) |

Reverted transactions still cost the network fee, but nothing moves. The same table, with the sponsor-route rejections, is on the in-app `/proof` page.

### Controlled Testnet Simulation: oracle anomaly and rescue policy

> **Controlled Testnet Simulation.** Only the *mock* oracles of the first Testnet Pool A were changed. The live Reflector oracle was **not** manipulated and **no emergency migration was executed** in this test. No SWITCH contract was modified or redeployed.

`scripts/oracle-anomaly.ts` sets the pool's mock oracle to report XLM at 0.55 while the independent oracle stays at 1.00, then runs the SDK's real PoolGuard (`sdk/guard.ts`) and rescue policy (`sdk/policy.ts`) on a live position. The price is restored in a `finally` block even if a step fails (checked with `--fail-after-anomaly`). Results are saved to [`scripts/oracle-anomaly.results.json`](./scripts/oracle-anomaly.results.json).

```bash
npm run sim:anomaly     # needs stellar-cli and a Testnet identity that is admin of the mock oracles (SWITCH_ORACLE_ADMIN, default sw-admin)
```

| State | PoolGuard | Health factor | Rescue policy |
|---|---|---|---|
| Baseline (both oracles XLM 1.00) | OK | 1.875 | not triggered |
| **Anomaly** (pool oracle XLM 0.55, independent 1.00) | **ALERT**: XLM price 4500 bps off the independent oracle; health factor 1.031 | 1.031 | **triggered**: HF below the 1.25 trigger, PoolGuard alerts |
| Restored (pool oracle XLM 1.00) | OK | 1.875 | not triggered |

Oracle update transactions from the recorded run:

| Step | Asset | Price | Transaction |
|---|---|---|---|
| baseline | USDC | 1.00 | [`b6b8d360…8c2673`](https://stellar.expert/explorer/testnet/tx/b6b8d360677089df97dc2dde25b266a046f325809dbd5d28b70c1012f08c2673) |
| baseline | XLM | 1.00 | [`314e8bf6…ee22c3`](https://stellar.expert/explorer/testnet/tx/314e8bf687072d35056b71e12838c4ba9ddb9f68d560eade87066110beee22c3) |
| baseline | USDC | 1.00 | [`d477f7b7…cd054c`](https://stellar.expert/explorer/testnet/tx/d477f7b7b561cdcc9bc49880028c1436ac70d8247b6883bc219834878fcd054c) |
| baseline | XLM | 1.00 | [`d1c64ad8…6c3eca`](https://stellar.expert/explorer/testnet/tx/d1c64ad8b7a0f413d1112f9f1d38b77517a799b607287b562ff8593a9b6c3eca) |
| anomaly | XLM | 0.55 | [`b8a484ca…77e71e`](https://stellar.expert/explorer/testnet/tx/b8a484caecb3885250ac3ec98dc9f432b0112d116d88da5a139bb2973877e71e) |
| restore | XLM | 1.00 | [`d85c1e75…fb8c8d`](https://stellar.expert/explorer/testnet/tx/d85c1e759052b9c6cc1885f1d3d54571b7fb0e074e85036ee4e099121efb8c8d) |

---

## V2: Borrow, Pay and Repay

Three flows sit next to the migration, all in the web app (`/app/borrow`, `/app/pay`, `/app/repay`) and in `@switch/sdk` (`sdk/credit.ts`):

- **Borrow:** supply XLM and borrow USDC in one standard Blend `submit`. The limit is *stress-adjusted*: your health must still be at least 1.30 after a 20% collateral drop (configurable, not a guarantee). Integer math only.
- **Pay:** pay any Stellar address in USDC. Wallet cash is used first and the shortfall is borrowed in the **same transaction** by `CreditPayRouter.borrow_and_pay`. If your wallet already covers the payment, it is sent as a normal transfer and no lending is involved.
- **Repay (Cashflow Shield):** you give a target health factor, an optional amount to keep and an optional limit. It suggests the exact repayment (rounded up) and sends a standard Blend `Repay`. It uses your live wallet balance plus the amount you type, with no event scanner.

<details>
<summary><b>CreditPayRouter: what it checks on chain</b></summary>

`borrow_and_pay(intent)` is signed once by the borrower. The auth tree is exactly `Pool.submit(Borrow B)` then `USDC.transfer(borrower -> recipient, P)`. The router has no custody and needs no token approval. After both calls it reverts everything unless:

1. the pool oracle prices both assets fresh, and within the configured deviation of the reference oracle;
2. the recipient received exactly P and the router's token balance did not change;
3. the borrower's collateral is unchanged and total debt is at most the signed `max_final_debt`;
4. the health factor after the signed price shock is at least the signed `min_stress_hf`.

One instance is pinned per pool (one pool, USDC debt, XLM collateral). It emits one `Paid` event. 6 integration tests: happy mixed pay with the exact auth tree, stressed-HF revert, stale and deviating oracle, expired intent and missing signature, failed transfer rolling the borrow back, zero-cash pay.

</details>

### V2 Testnet proof (the first row signed in the browser with Freighter, the rest with a stellar-cli test key via `scripts/credit-proof.ts`)

| What | Transaction |
|---|---|
| **Freighter in the browser**: mixed payment on Pool A2 from `/app/pay`, 5.0994472 USDC cash + 1.9005528 borrowed = 7 to the recipient | [`585d7d58…05859`](https://stellar.expert/explorer/testnet/tx/585d7d583895e6691f942b8de69df095e6b42516edff7593964335e3caf05859) |
| Mixed payment, 20 USDC cash + 20 borrowed = 40 to the recipient, router balance 0 (Pool B2) | [`ebebb71f…eb7fd`](https://stellar.expert/explorer/testnet/tx/ebebb71f2bc4fb26dcccc33c441402a7cb4f962113c28680fbf997bdd08eb7fd) |
| Payment from a credit-opened Pool A2 position (6.68 cash + 23.32 borrowed) | [`1a13c486…8762c`](https://stellar.expert/explorer/testnet/tx/1a13c486fac2cdb419c54f8cf2100895413dcf98eddf1c998bcdde054986762c) |
| Cashflow Shield repay: target HF 12.00, repaid 3.3240448 USDC, HF 12.00 after | [`87839eec…6f631`](https://stellar.expert/explorer/testnet/tx/87839eecc2c03536adc2b6d0463c3a93893e3f3b5bb1f19b7c0691210496f631) |
| SwitchRouter migration of that credit-opened position A2 to B2 | [`22f01645…d02a2`](https://stellar.expert/explorer/testnet/tx/22f0164522887407dc2d75f50c59180e8bfd876af04ff2a56e4c06806d5d02a2) |
| Reverted on chain after the borrow and transfer ran: debt cap (error #6) | [`12e097d2…c2bfa`](https://stellar.expert/explorer/testnet/tx/12e097d2b9e0c7aa8a4f3a7051b9a09675d7b10f2bdc02bfbd1bd2f3e6ac2bfa) |
| Reverted on chain the same way: stress limit (error #5). Pool debt and balances unchanged | [`8f1e539c…0027d`](https://stellar.expert/explorer/testnet/tx/8f1e539c5aaf047dd90ed91bb1b2fee7c1aa4d8ec089980769a5028b4530027d) |

Not yet done: a truly independent reference oracle (the pinned reference oracle is the same Reflector adapter the pools use, so the deviation check is weak on Testnet).

## V3: Credit lines (shared credit)

An **issuer** locks XLM collateral in a vault of their own and gives a **spender** a capped, expiring USDC credit line. The spender pays anyone with **one signature** and owns no collateral, no USDC and no USDC trustline. Web: `/app/cards` (tabs **Issue credit** and **My credit line**). SDK: `sdk/delegate.ts`.

**How a person uses it**

1. **Create your vault (once).** One click deploys a vault from the pinned vault WASM. Its address is computed from your wallet and a fixed salt, so the same wallet always gets the same vault and anyone can work out an issuer's vault from the issuer's address.
2. **Add collateral** (XLM) to the vault.
3. **Issue a line:** spender wallet, limit, days, price-drop plan, lowest safe health factor. A card shows what the spender will see. The issuer's own address cannot be the spender (the contract rejects it).
4. **The line shows up on the spender's wallet by itself.** The app reads `LineGranted` events for the connected wallet from the RPC and keeps only vaults whose code is the pinned WASM. "Copy link for spender" also exists, but nobody has to use it.
5. **The spender pays** from their card with one signature, and can repay what they used. The issuer sees every spend and can repay the vault debt, or cancel the line, from the line's card.

<details>
<summary><b>DelegatedCreditVault: calls and checks</b></summary>

One vault per sponsor. The **vault contract itself owns the Blend position**, so the delegate never needs collateral and the sponsor signs nothing when a delegate spends.

| Call | Signed by | What it does |
|---|---|---|
| `deposit_collateral` / `withdraw_collateral` | sponsor | move XLM collateral in or out of the vault's Blend position |
| `grant_line` / `revoke_line` | sponsor | cap (cumulative USDC), expiry ledger, stress test (price drop and HF floor); revoke is effective on the next ledger |
| `spend(delegate, recipient, amount, max_final_debt, tx_expiry)` | **delegate only** | the vault borrows USDC on its own position and Blend pays it straight to the recipient |
| `repay(payer, amount)` | payer (anyone) | pay down the vault debt; Blend refunds any over-payment to the payer |

Every `spend` is checked on chain: line active and not expired, amount within the remaining limit, pool oracle fresh for both assets and within the configured deviation of the reference oracle, recipient got exactly the amount, vault idle USDC and collateral unchanged, total debt at most the signed `max_final_debt`, and the health factor after the line's price shock at least the higher of the line's floor and the vault's floor. Any failure reverts everything. Errors: 1 Unauthorized, 2 LineRevoked, 3 LineExpired, 4 LimitExceeded, 5 BadRecipient, 6 BadOracle, 7 OracleDeviation, 8 StressHf, 9 DebtTooHigh, 10 Reconcile (decoded by `DELEGATE_ERRORS`; a `#10` raised by the USDC token is reported as a token balance error, not as Reconcile).

</details>

### V3 Testnet proof (signed with stellar-cli test keys via `scripts/delegate-proof.ts`)

| What | Transaction |
|---|---|
| Vault deployed on Pool B2 | [`cf2ad540…f5431`](https://stellar.expert/explorer/testnet/tx/cf2ad540233bb68167973a66537d82d41ef8559779fa6d16fbd93958ec1f5431) |
| P1: sponsor deposits 2000 XLM into the vault | [`63528fb1…1ca6a`](https://stellar.expert/explorer/testnet/tx/63528fb1864d47c8bd1bb5e3720c4f5b152d6e3a44d01e6f159081cde571ca6a) |
| P1: sponsor grants a 50 USDC line to a delegate wallet | [`0ac64669…5a9bb`](https://stellar.expert/explorer/testnet/tx/0ac64669255800dd2b6a98d7bc1f9d80c6788496096c2421144ac6db3525a9bb) |
| **P2: the delegate pays a merchant 20 USDC with one signature.** The delegate had **0 collateral, 0 USDC and no USDC trustline**; its account is the transaction source, fee payer and only signer, the sponsor signed nothing. Merchant +20 exactly, vault idle USDC 0 | [`a2063add…38560`](https://stellar.expert/explorer/testnet/tx/a2063adddc634cad64b3a6dfce499bdd509bf9869aa7be82b0aa9ead74638560) |
| P3: spend above the remaining limit reverted on chain, error #4 LimitExceeded. Collateral, merchant balance, vault USDC and the line's used amount unchanged (debt moved only by accrued interest) | [`cbb136af…2f27e`](https://stellar.expert/explorer/testnet/tx/cbb136af5814bb9230311bbff975f80ae014443e75abf53c4de895797c52f27e) |
| P3: sponsor revokes the line | [`9da92d84…b9b36`](https://stellar.expert/explorer/testnet/tx/9da92d848932fa0281ac5d34755e37bb3f2c36c7012bea8ad14b8da94c4b9b36) |
| P3: a spend that was valid before the revoke reverted on chain, error #2 LineRevoked, same checks | [`731ea1de…a1fe1`](https://stellar.expert/explorer/testnet/tx/731ea1ded8a7de1cb6f5afd43dd0a971aa81aa2a896130bb56fdb50f7ada1fe1) |
| P4: sponsor repays 15 USDC of vault debt, vault HF 6.61 to 26.43 | [`8d48930a…1836c`](https://stellar.expert/explorer/testnet/tx/8d48930a55eab390093b5ba4f7efea896d3db12bbee7fe26541a21538201836c) |

The shared demo vault above is read-only for everyone else: its line is **revoked** after P3 with 20 of 50 USDC used, and **Look at the demo vault** on the Credit lines page opens it so anyone can read its live state (collateral, debt, health, the line). Every wallet that creates its own vault gets a fresh instance of the same pinned WASM (the frozen demo deployment is never touched).

### V3 honest limitations

- **The vault is one shared position.** All lines draw on the sponsor's collateral and share one health factor; the sponsor carries the liquidation risk, and a delegate owes the vault nothing on chain. How a delegate repays the sponsor is out of scope. `spent` is a cumulative borrow cap: repaying does not restore it, the sponsor re-grants (optionally resetting it).
- **Stress limits are guards, not guarantees.** Interest accrues between quote and signing, so the signed debt cap carries 0.1% + 0.0001 USDC of headroom. The web quote is an estimate; the contract is the check.
- **The delegate pays the network fee in XLM** (a funded account is needed). `/api/sponsor` stays pinned to `SwitchRouter.migrate`, so vault calls are not fee-sponsored.
- **Finding lines uses RPC events, not an index.** The connected wallet's `LineGranted` events are read on demand (no background scanner, no database). Public Testnet RPC keeps only about 7 days of events, so an older line is not found automatically; paste the issuer's wallet address in **Find my credit line** and the vault is computed directly. The issuer's line list is tracked per browser plus any spender wallet you add. Revoking does not recall funds already paid out.
- **Weak oracle deviation check on Testnet:** the reference oracle is the same Reflector adapter the pool uses (as in V2).
- One vault serves one pool, USDC debt and XLM collateral. Testnet only, unaudited. Saved history reuses the existing `open`, `pay` and `repay` kinds.

## V4: Private ZK spend and x402 payments (Testnet)

V4 has four parts: private spend cards (zero-knowledge), encrypted accounting, an MCP server for AI agents, and an
HTTP 402 (x402) endpoint the agent pays.

A **sponsor** locks XLM in a vault of their own and hands out private spend cards. A card holder pays a merchant by
making a BLS12-381 Groth16 proof that an active card with room under its limit authorised exactly this payment. The
holder signs nothing and needs no Stellar account: a relayer submits the proof and pays the network fee.

- **Public:** amount, recipient, vault, time and the vault's debt. **Private:** the card secret, its limit, what is
  left on it and which card of the set spent. The anonymity set is only as large as the number of cards and spends
  sharing the vault; this demo has two active cards.
- **Unaudited, single-contributor trusted setup.** Whoever kept the setup randomness could forge proofs and borrow
  up to the vault's stress floor. Testnet only.

| Piece | Where |
|---|---|
| Circuit, prover, byte encoding | `zk/`, `sdk/zk.ts` (see [`zk/README.md`](zk/README.md)) |
| `PrivateCreditVault` | `contracts/private-credit-vault` (10 integration tests on real Blend V2 WASM with real proofs) |
| Gasless relayer | `apps/web/app/api/relay/route.ts`, `POST /api/relay`, payload in `sdk/private.ts` |
| Testnet vault (Pool B2) | [`CAJQSMKHQFC6LKUW6DEN34DFOIRQ5LJBJIENYOC5MRVMQAZFOYMWBCDN`](https://stellar.expert/explorer/testnet/contract/CAJQSMKHQFC6LKUW6DEN34DFOIRQ5LJBJIENYOC5MRVMQAZFOYMWBCDN) |
| WASM sha256 | `f1d2f83bc5797800da02c9950b03f18016488119dcb2bc59d53823455b1a1b27` |

### `/api/relay`

Body: `{ vaultId, proof, publicInputs, recipient, maxFinalDebt, txExpiry, memoHash, encryptedMemo? }`. After a confirmed
spend it stores the encrypted memo with the transaction hash, debt, borrow APY and stressed health factor. It serves only
the pinned vault, simulates `zk_spend` before signing, so a refused request costs no gas, and answers
`{ error: { code, name, message, source } }` with the codes in `sdk/zk-errors.ts`. Rate limits (per IP and per vault)
are kept in memory, so they reset on restart and are per server instance. It needs `SWITCH_RELAYER_SECRET`, a funded
account used for nothing else; the most it pays for one submission is 3 XLM.

### Encrypted accounting and the auditor link

The card holder encrypts each invoice memo (vendor, category, invoice id, card, notes, time) to the sponsor with
X25519 and AES-256-GCM (`sdk/memo.ts`). The SHA-256 of that ciphertext is the `memo_hash` inside the proof, so the
chain fixes which memo belongs to which payment. The server only ever holds ciphertext.

- **View key:** derived from the sponsor's signature over a fixed message. It stays in the sponsor's browser.
- **Three-leg statement** (`sdk/statements.ts`, `/app/private` → Statements): the private spend, the Blend borrow behind
  it (debt, APY, stressed health factor, interest since), and the repayments. Hashes, amounts and memo hashes are
  re-read from Testnet; APY, health factor and `d_rate` are what the relayer recorded at spend time, because RPC forgets
  them after about 7 days.
- **Auditor link** `/audit/<token>#key=…`: no login. The path lists the disclosed transactions; the per-memo keys sit
  in the URL fragment, which is never sent to a server. It exports a QuickBooks-style CSV and prints to PDF. The expiry
  date is enforced by the page only: keys someone already copied keep working for those memos.

### Policy Critic and the MCP server

[`packages/mcp-server`](packages/mcp-server/README.md) (`@switch/mcp-server`, stdio, `npm run mcp:build`) exposes
`switch_check_budget`, `switch_zk_pay`, `switch_pay_x402`, `switch_repay_debt` and `switch_refinance_scan`. The agent is
configured with a card file only: no XLM, no USDC, no sponsor key. Before any proof is built the deterministic
**Policy Critic** (`sdk/critic.ts`) checks the merchant allowlist, the single-payment cap, the card balance, the burst
rate and a positive expected margin. It is a guard in the agent's own process; the contract and circuit enforce the
hard limits whatever the agent does. Repaying needs a separate revenue account (which does need XLM for its fee).

### x402 endpoint

`GET /api/x402/stellar-alpha` answers `402` with x402 v2 message shapes (`PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE`,
`PAYMENT-RESPONSE` headers) for 2 test USDC. The scheme is our own, `zk-spend`, not the standard `exact` scheme with a
facilitator: the client pays first through `/api/relay` and then sends the transaction hash, the memo envelope and a
claim secret the envelope commits to. The server checks the transaction on Testnet (success, age, vault, recipient,
amount), the memo hash and the claim secret, so a hash copied from an explorer unlocks nothing, and it accepts each
hash once.

Spent hashes and memos are stored in Supabase when the `v4_*` tables of `supabase/schema.sql` exist. Without them they
go to a local file: fine for one machine, **not replay-safe or durable on serverless hosting**.

### Oracle on Testnet (read this)

Testnet shares one Reflector adapter: Pool B2 prices from it and the vault's `ref_oracle` is the same contract, so the
deviation guard compares a source with itself and **does not protect anything on Testnet**. The guard is tested in Rust
(`contracts/private-credit-vault/tests/vault.rs`, a reference price 2% away is refused), and `ref_oracle` is a
constructor argument that accepts an independent secondary SEP-40 feed on Mainnet.

### Storage rent

Soroban state has a time to live. Spend commitments, nullifiers and the tree are written with 500,000 ledgers (about 29 days) of life; anyone can extend
them, and an archived entry can only be restored, never recreated, so a spent nullifier stays spent. The sponsor paid
the code rent at deploy. `zk_spend` never renews it (that costs far more than a spend); sponsor calls and `repay` renew
it once less than 100,000 ledgers remain.

### Licences of the proving tools

`snarkjs` and `circomlib` are **GPL-3.0**. They are used to build the circuit and keys, and `snarkjs` also runs as the
prover in the browser demo and the MCP server, so anyone distributing those builds has to follow the GPL.

### V4 Testnet proof (`scripts/v4-zk-proof.ts`, spends sent through `/api/relay`)

| Proof | What happened | Transaction |
|---|---|---|
| V4-P1 | deploy the vault; deposit 1200 XLM; commit the two-card set | [`33468de2…7460`](https://stellar.expert/explorer/testnet/tx/33468de2b30ec38950564d0e4969bd6d73dad4d302deccc4e6a0d77d1d937460) [`27864a6b…b932`](https://stellar.expert/explorer/testnet/tx/27864a6b333f270a4d74593bb4d46d6d36a52842d6c22dcfe7a7171ce7d5b932) [`5c61afee…cfe8`](https://stellar.expert/explorer/testnet/tx/5c61afeed4873cfec482e985192cbed503634ffa7700245bfbefc28495fccfe8) |
| V4-P2 | gasless private spend of 5 USDC, straight to the merchant; the holder has no account at all | [`35732ce3…3f6b`](https://stellar.expert/explorer/testnet/tx/35732ce35ecbb175c561824225fd5ce463f05033aba287104ff6542ff1fa3f6b) |
| V4-P3 | chained spend of 7 USDC on the state left by P2 (12 of 100 used) | [`47e8bd3f…1a04`](https://stellar.expert/explorer/testnet/tx/47e8bd3ff68b7cae7258cd65e654ad0c2190b081e3f03d012f1adb6269b41a04) |
| V4-P4 | replayed spend forced on chain, reverts `#4 NullifierSpent` | [`ecfd3391…b067`](https://stellar.expert/explorer/testnet/tx/ecfd33910b74318e3c3a48c4bb04c5ccd749382a1499cbf3c574acc337beb067) |
| V4-P4 | tampered amount forced on chain, reverts `#1 InvalidProof` | [`9ce2ccfa…0a38`](https://stellar.expert/explorer/testnet/tx/9ce2ccfabf1524fbae45c28837588abd10338e0dc819f621985315be70050a38) |
| V4-P5 | sponsor revokes the card (one transaction) | [`019b111d…9d32`](https://stellar.expert/explorer/testnet/tx/019b111d94f87da89418c6baea6fabe135761c885d22c81b1ffb351d048b9d32) |
| V4-P5 | the revoked card's spend reverts `#2 StaleActiveRoot` | [`b699c805…956a`](https://stellar.expert/explorer/testnet/tx/b699c8056a1ea1029ca62a085807cb6f857bf505675fc0fe615a5e11ad07956a) |
| V4-Repay | `repay` 8 USDC: debt 12.00 to 4.00, health factor 6.86 to 20.58 | [`ccaf213d…adb1`](https://stellar.expert/explorer/testnet/tx/ccaf213d74d04ce1ed5beaab2b583b5d503d4d378791e3aca60c5c6d352fadb1) |
| V4-P6 | agent (MCP server, card secret only) pays `/api/x402/stellar-alpha` 2 USDC; the endpoint verifies this transaction and releases the data | [`2c85732d…b250`](https://stellar.expert/explorer/testnet/tx/2c85732de8dbce3970f6afed8f18fd69422112efbe205863b713c91f7c12b250) |
| V4-P6 | the job's client pays the agent 2.50 test USDC (**simulated revenue**, sent by the test-USDC issuer) | [`c310c2ef…59d4`](https://stellar.expert/explorer/testnet/tx/c310c2ef18f81bd59cf826449570e446d365ed13367a378dc6037700417b59d4) |
| V4-P6 | the agent repays 2.000001 USDC: health factor 13.65 back to 20.48 | [`3b06c4d9…ffc2`](https://stellar.expert/explorer/testnet/tx/3b06c4d90e21b42e4a7b5f3e0606ebb10cd85736828d316418159e51cb14ffc2) |
| V4-P6 | leftover 0.4 USDC profit sent to the sponsor | [`c6d8c142…ee45`](https://stellar.expert/explorer/testnet/tx/c6d8c1420aef7efe35c0e2f712d758e08ecb6a00aa0c803ad868d5d3c974ee45) |
| V4-P6 | the same loop with the proof built in a browser | [`3719f089…2464`](https://stellar.expert/explorer/testnet/tx/3719f0898bf1f879c056c41d7131596d69bbfc2471c2006e2907c24c8cbc2464) |

The relayer also refused a replay (#4), a tampered amount (#1), `nullifier + r` (#13), a changed debt cap (#16), a
spend past the stress floor (#10) and the revoked card (#2), each at zero gas.

**Cost of a confirmed `zk_spend` on Testnet:** 87.5M CPU instructions of the 400M limit, 8.1 MB memory of 41.9 MB,
23 entries read, 7 written (3,172 bytes), fee 0.105 XLM for the first spend and 0.073 XLM for the second.
That is **22%** of the instruction limit and **19%** of the memory limit.

### Run it

```bash
npm run web:build && npx next start apps/web -p 3100      # with SWITCH_RELAYER_SECRET in apps/web/.env.local
npx tsx scripts/v4-zk-proof.ts p2                          # then p3, p4, p5, repay (p1 deploys a fresh vault)
npm run mcp:build
npx tsx scripts/v4-agent-x402-proof.ts setup               # card files, view key, revenue account
npx tsx scripts/v4-agent-x402-proof.ts p6                  # the agent loop on Testnet
```

## V5: Pay hub, business treasury and streaming salary

### Ecosystem tools: Reflector + ZK on Soroban + Passkey Kit + Gaian v2

| Tool | What it does here |
|---|---|
| **Reflector** | SEP-40 price feed behind the pools and every vault's oracle checks |
| **ZK on Soroban** | Private card spends proven with Groth16 and verified with BLS12-381 host functions |
| **Passkey Kit** | Sign in with Face ID, fingerprint or Windows Hello; the app pays the fee (experimental, unaudited) |
| **Gaian v2** | Server-side proxy for local bank QRs (PIX, VietQR, QRPh, PromptPay). Testnet settlement is a sandbox |

### What you can do

- **Pay hub (`/app/pay`):** three destinations (Stellar QR, Local Bank QR, Cash Out INR) and four ways to fund them (my wallet and credit, a shared card, a private ZK card, a salary stream). A bank QR (`000201…`) is recognised by the scanner, and two sample QRs are one click away. Every payout has a downloadable PDF receipt.
- **Cash out to INR:** UPI or bank account (IMPS), ₹100 to ₹2,00,000. The server accepts a payment only after it sees the exact USDC amount on chain, and a transaction can be used once. Bank details are encrypted in the browser; the ledger never sees them.
- **Business treasury (`/app/business`):** five tabs (Overview, Salaries, Cards, Payables, Statement). Treasury health with the pool's max utilization taken into account, a refinance warning when Pool A costs over 2% more than Pool B, salary streams and private cards with freeze and revoke, approved vendors, invoice-to-pay behind a deterministic Policy Critic, and a 4-leg CFO statement (payments, borrow and interest, repayments, on-chain proof) as PDF, QuickBooks CSV, Tally CSV or a no-login auditor link.
- **Streaming salary (`StreamingCreditVault`):** an employee's borrowing limit vests every ledger against the company's XLM. Nothing is borrowed until they draw.

### Live or simulated

| Part | Status |
|---|---|
| Blend V2 borrow, repay, USDC transfer, on-chain health and oracle checks | **Live on Testnet** |
| Reading a bank QR (checksum, merchant, masked account) | **Live in this app** |
| Gaian v2 QR parse and indicative rate | **Live against the Gaian sandbox** when `GAIAN_API_KEY` and `GAIAN_API_SECRET` are set (checked on 2026-12-20 with the VietQR and PIX samples); otherwise read in the app at the market rate |
| Gaian locked quote and order | **Not used**: they need a KYC-approved Gaian user |
| Money reaching a bank (bank QR and INR) | **Simulated**: status `SETTLED_TESTNET_SANDBOX`, `SIM-UTR-…` / `SIM-GAIAN-…` reference. A licensed off-ramp partner is needed on Mainnet |
| Exchange rate | Live market rate from [Exchange Rate API](https://www.exchangerate-api.com) ("Rates by Exchange Rate API") |

### V5 Testnet proof

Streaming vault: [`CAKXTF3PEVCCHAGBKRYBH2BPGL7GYTMWN5IS2CAIC3BUAMBLWALXGZ6X`](https://stellar.expert/explorer/testnet/contract/CAKXTF3PEVCCHAGBKRYBH2BPGL7GYTMWN5IS2CAIC3BUAMBLWALXGZ6X)

| Step | Transaction |
|---|---|
| Deposit 2000 XLM collateral | [`e5745699…a668`](https://stellar.expert/explorer/testnet/tx/e5745699521b1b4bd3ee3fb0a5c6523ff8b9dfa320ce0ee37fceab1fa567a668) |
| Start a 40 USDC salary stream | [`1292915f…5cf2`](https://stellar.expert/explorer/testnet/tx/1292915f3a3abb3297bd2b97fc1aa76877cfa567c2ce9c73e7444f07ac9d5cf2) |
| Employee draws 5 USDC to a merchant | [`9ff98368…0ef7`](https://stellar.expert/explorer/testnet/tx/9ff98368de6b5e2ae35ed05f07f35eb96dc5989b6130b8b6dfc8e27398e90ef7) |
| Draw above the earned amount, **reverted** (`ExceedsVested`) | [`e4807dc0…4b73`](https://stellar.expert/explorer/testnet/tx/e4807dc03d273637add8511d7aa50351c6500afc48ce44f06b5faac209ac4b73) |
| Soft termination (freeze at earned) | [`1ec31588…84d9`](https://stellar.expert/explorer/testnet/tx/1ec31588a3a2712eb62f8ad76932b0f9c62d21389ad140747003fc6c2d1684d9) |
| Sponsor repays the vault debt | [`8dc7d40d…64be`](https://stellar.expert/explorer/testnet/tx/8dc7d40dd9d5659c255cd35aa070ebf179dfef2070baa0b0c0aa7ef5c54a64be) |
| INR 500 cash-out funded by a salary draw (replay refused) | [`34af7271…1163`](https://stellar.expert/explorer/testnet/tx/34af7271d928a5921ad04680a85ec618e170d6c4b5aa21e4692874fcc1a91163) |
| Sample VietQR, VND 250,000, funded by a Blend borrow (replay refused) | [`a20a3317…8beb`](https://stellar.expert/explorer/testnet/tx/a20a331744f835377c75ab37f34c3287e8d7e81a21d47f8247da128edccb8beb) |
| Vendor invoice paid, recorded from the chain (second claim refused) | [`63c97da3…9fd3`](https://stellar.expert/explorer/testnet/tx/63c97da330685c06a9526305c9d1a2c5a56cfba4dff8fcd206a374aebf799fd3) |

Reproduce: `npx tsx scripts/streaming-proof.ts`, `npx tsx scripts/cashout-proof.ts`, `npx tsx scripts/business-proof.ts` (they need the Testnet keys in `stellar-cli`).

### V5 honest notes

- `ref_oracle` is the same Reflector adapter the pool uses, so the deviation check cannot catch a fault in that feed on Testnet.
- A salary stream's storage is extended to 500,000 ledgers (about 29 days) each time it is written; a stream nobody touches for that long needs its TTL restored.
- `roll_cycle` **before the end of a cycle replaces it**: the drawn amount restarts at zero and pay that was earned but not drawn is lost. The contract was not changed; the app shows a warning and asks first.
- A memo hash is committed on chain only for private-card and salary-stream payments. The other contracts have no memo field.
- Vendor and invoice records need a Varial wallet (a passkey cannot sign the message that derives the view key). Passkey wallets can receive a salary stream; a passkey draw from a salary vault has not been run live.
- The statement finds vault transactions through RPC events, which cover about 7 days, plus the records the app stores. Interest in it is an estimate at today's APY.
- `snarkjs` and `circomlib` are **GPL-3.0** licensed (see the V4 licence note).

---

## SDK (`@switch/sdk`)

One shared TypeScript implementation: quote, simulation, decoding and receipts. The web app and the CLI are thin clients on top of it. All amounts are raw `bigint` (i128); there are no floats near amounts.

| Module | What it does |
|---|---|
| `positions.ts` | Read a Blend position and reserves for an owner, `fmt`, `parseUnits` |
| `risk.ts` | Quote (R / W / S), destination route check: oracle age, liquidity, health factor |
| `rates.ts` | Blend interest model (3-leg curve), borrow/supply APR, APY |
| `discover.ts` | Pool discovery (factory events, backstop reward zone, known pools), multi-pool comparison with savings and break-even |
| `guard.ts` | PoolGuard signals: stale oracle, deviation, utilization spike, HF drop |
| `policy.ts` | Rescue policy evaluation (suggest-only) |
| `history.ts` | On-chain migration history and verification of saved hashes |
| `tx.ts` | Intent guards, simulate → sign → submit → receipt for any Soroban call (`prepareOp`, `executeOp`, `executeCall`), classic operations such as the USDC trustline (`executeClassic`, `trustlineOp`), error decoding (attributes a `#N` to the contract that raised it), optional sponsored submitter |
| `credit.ts` | V2 credit math: health, stress-adjusted capacity, payment split, Cashflow Shield repay, Blend request builders, market read, `hasUsdcTrustline` and the pools' USDC asset |
| `delegate.ts` | V3 credit lines: `readVaultState`, `effectiveLimit`, `quoteDelegatedSpend` (block reasons), vault repay quote, typed builders for the six vault calls, `DELEGATE_ERRORS`, pay links, per-wallet vaults (`vaultAddressFor`, `deployVaultOp`, `vaultExists`), and event discovery (`lineEvents`, `findVaultsFor`, `vaultIsPinned`) |

```ts
import { getPosition, quoteFromPosition, checkRoute, withGuards, executeMigrate } from "@switch/sdk";

const a = await getPosition(POOL_A, wallet);     // debt + collateral per reserve
const q = quoteFromPosition(a);                  // R, W, S or a reason it cannot migrate
const route = await checkRoute({ destPool, owner: wallet, ...q });   // blockReasons empty = eligible
const intent = withGuards(base, a.ledger, { minHf: 1_2500000n });    // expiry, min HF, max debt
const receipt = await executeMigrate(router, intent, sign);          // confirmed | reverted | expired | rejected
```

Build the package with `npm run sdk:build` (ESM bundle + type declarations in `sdk/dist`). See [`sdk/README.md`](./sdk/README.md). It is a local package and is not published to npm.

## CLI

```bash
npm run switch -- inspect <wallet>                        # positions on both pools
npm run switch -- quote A B --owner <wallet>              # intent, route check, auth preview
npm run switch -- compare <wallet>                        # discover and rank pools
npm run switch -- watch <wallet> --interval 30            # PoolGuard radar (once: --once)
npm run switch -- history <wallet>                        # on-chain confirmed migrations
```

Example from the web app on the live Testnet pools (see screenshot 6 in the product tour): 4 pools discovered; the best destination shows about $14 yearly savings on a 300 USDC debt at a $0.04 network cost (break-even 2 days). Pools with a stale oracle are listed as blocked, with the reason.

---

## API reference

### `/api/passkey`: fee payer for passkey wallets

A C-address cannot be a transaction source, so the server pays the fee with `SWITCH_RELAYER_SECRET`. It pays for deploying the canonical passkey wallet and for calls that such a wallet signs to this app's own contracts (tokens, `SwitchNames`, the pools, the routers, and credit vaults running the pinned WASM). The one thing the server authorizes itself is creating a passkey wallet's credit vault, with the app's standard limits and that wallet as owner. Fees are capped at 3 XLM and requests are rate limited in memory. `GET ?keyId=` finds an existing wallet so a passkey can sign in on a new browser.

### `/api/sponsor`: fee sponsorship

`GET` → `{ "available": true, "sponsor": "G…", "maxFeeStroops": "10000000" }` or `{ "available": false }`. Never returns the secret.

`POST { "xdr": "<borrower-signed inner transaction>" }` → wraps it in a Stellar fee-bump signed by the sponsor, submits, returns `{ hash, status, sponsor, fee }`.

It refuses (HTTP 400 / 403 / 429 / 503) anything that is not exactly:

| Check | Rejects |
|---|---|
| Valid for **Testnet**: the borrower's signature must verify over the Testnet hash | Mainnet-signed or unsigned transactions |
| Exactly **one** `invokeHostFunction` operation, no other operation | Payments, multi-op transactions |
| Calls a **pinned SwitchRouter** contract (the routes in `testnet.json`) | Any other contract |
| Function name is `migrate` | Other router functions |
| Inner transaction expires within 5 minutes | Long-lived transactions |
| Total fee within the cap (1 XLM) | Fees above the cap |
| Rate limit: 5 sponsored transactions per IP per hour, 50 globally | Abuse |

The sponsor cannot change contract authorization, resource limits or debt obligations: the borrower still signs the migration. If sponsorship fails, the web app offers **"Pay the fee myself instead"**, so the normal Freighter path never breaks.

---

### `/api/relay`: gasless V4 spends (Testnet only)

`GET` reports the relayer and the pinned vault. `POST` submits a `zk_spend` proof; see [V4](#v4-private-zk-spend-and-x402-payments-testnet).

### `/api/v4/records`: encrypted spend records

`GET` returns the vault's ciphertext memos and repayments. `POST { kind: "spend" | "repay", hash, memo? }` adds one
only after the transaction is confirmed to be a call to the pinned vault and, for a memo, its hash matches.

### `/api/x402/stellar-alpha`: paid data (HTTP 402)

See [V4](#v4-private-zk-spend-and-x402-payments-testnet).

### V5 payout and business routes

| Route | What it does |
|---|---|
| `/api/gaian/parse-qr`, `/quote`, `/order` | Read a bank QR, lock a 120 s quote, and claim an on-chain payment for it |
| `/api/cashout/quote`, `/confirm` | The same for UPI and IMPS; `GET /confirm?payer=` lists receipts |
| `/api/business/vendors`, `/invoices`, `/streams` | Business records. Writes need a wallet signature from the vault's owner and are checked against the chain |

### `/api/faucet`: test USDC (Testnet only)

`GET` → `{ "available": true, "amount": "500" }` (or `false` when the server has no key). `POST { "wallet": "G…" }` sends **500 test USDC** from the pools' USDC issuer to that wallet and returns `{ hash, amount }`.

| Check | Rejects |
|---|---|
| `wallet` is a valid `G…` address | anything else |
| The account exists on Testnet and **already has the USDC trustline** (the app's Add USDC button creates it) | unfunded wallets, wallets without the trustline |
| Wallet holds **less than 500** test USDC | wallets that already have plenty |
| Rate limit: 5 per IP per hour, 100 globally | abuse |
| The secret must be the key of the pinned USDC issuer | a wrong key in the environment |

The issuer secret is read only in this route from `USDC_FAUCET_SECRET_KEY` (`.env.local` or the host's env). It is never returned, logged or committed.

### `/api/activity`: saved history (optional, Supabase)

Pay, Borrow, Repay and Switch confirmations are also saved in a Supabase table (`supabase/schema.sql`) so a wallet's Activity follows it across browsers and devices. Without the two env vars the app falls back to browser storage and works the same.

- `POST {hash, kind, note}` accepts only a **successful Testnet transaction**. The wallet it is stored under is the transaction's source account read from the chain, never a value the client sends, so history cannot be written for someone else's wallet. Duplicate hashes are ignored, input is length-checked, and requests are rate limited per IP.
- `GET ?wallet=G...` returns that wallet's saved history (chain data plus the short note shown in the app).
- The service role key is used only in this server route (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` in `.env.local` or the host's env). The table has row level security on with no policies, so the public anon key cannot read or write it.

## Getting started

### Try it without installing anything

Open the [live demo](https://swift-six-peach.vercel.app/), choose **Create a new wallet** (a passkey, no extension needed), pick your `name@switch` ID, then use **Get test XLM** and **Get test USDC**. You can now borrow, repay, pay a name and move your loan to the other pool.

### Prerequisites

- Node.js 22 or newer (CI uses 24) and npm
- A modern browser with passkey support, or the [Varial](https://www.freighter.app/) (formerly Freighter) extension set to **Testnet**
- Only for the contracts: Rust and `stellar-cli` 30.1

### Run the web app

```bash
git clone https://github.com/Div1912/SwiftX.git
cd SwiftX
npm install
cp apps/web/.env.example apps/web/.env.local   # add the keys you want, see below
npm run web                                    # http://localhost:3000
```

The first run also installs and bundles the passkey package in `apps/web/passkey`. Without any key you can still connect Varial and borrow, repay, pay, move a loan and use credit lines.

### Server keys (all Testnet, all server-side only)

| Variable | Enables | Without it |
|---|---|---|
| `SWITCH_RELAYER_SECRET` (any funded Testnet account) | **Passkey wallets** and private (ZK) spends: this account pays their fees | Passkey sign-in says it is not set up. Use Varial |
| `SPONSOR_SECRET_KEY` (a funded Testnet account) | Fee sponsorship for loan moves signed with Varial | The "Gas sponsored" option is disabled and you pay the fee yourself |
| `USDC_FAUCET_SECRET_KEY` (the issuer of the pools' test USDC, held by this deployment) | The "Get test USDC" button | The button does not appear |
| `GAIAN_API_KEY`, `GAIAN_API_SECRET`, optional `GAIAN_API_BASE_URL` | Gaian sandbox QR parse and indicative rate | Sandbox: the QR is read locally and the rate is the market rate |
| `SWITCH_INR_ANCHOR_ADDRESS` (optional) | Your own Testnet settlement wallet for payouts | The published Testnet wallet in `testnet.json` |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (schema in `supabase/schema.sql`; V5 needs the `v5_*` tables) | History and saved settings that follow a wallet across devices, and durable V4 records | They stay in the browser, and V4 records go to a local file |
| `COINGECKO_API_KEY` (free demo key) | Token logos on the wallet card | Plain fallback icons |

To make a funded Testnet account for the first two:

```bash
stellar keys generate switch-relayer --network testnet --fund
stellar keys secret switch-relayer
```

You can also create and fund one in [Stellar Lab](https://lab.stellar.org/account/create). `.env.local` is git-ignored and every key is read only by a server route. Never use a `NEXT_PUBLIC_` prefix for these.

### Tests

```bash
cargo test --workspace         # 41 contract integration tests: 15 SwitchRouter + 6 CreditPayRouter + 6 DelegatedCreditVault + 10 PrivateCreditVault + 4 StreamingCreditVault (real Blend V2 pools, no mocked lending)
npm test                       # 22 SDK / sponsor-route / credit-math / delegate unit tests (node:test, no network)
npm run test:v4                # 11 V4 tests: relayer refusals, memos, statements, critic, x402, MCP (no network)
npm run test:zk                # 7 circuit and prover tests
npm run mcp:build              # build @switch/mcp-server
npx tsc --noEmit               # typecheck
npm run sdk:build              # build @switch/sdk
npm run web:build              # production build of the web app
```

The 15 contract tests:

| # | What it proves |
|---|---|
| 1 | Happy migration A → B: debt cleared, balances 0, allowance closed |
| 2 | Bad (stale) destination oracle reverts, positions untouched |
| 3 | Unauthorized `exec_op` reverts |
| 4 | Low destination liquidity reverts |
| 5–7 | Expired intent, user minimum HF, maximum destination debt |
| 8 | Destination price deviating from the reference oracle reverts |
| 9 | Stale/off **source** oracle still evacuates (full repayment succeeds) |
| 10 | Exact nested authorization tree (`env.auths()`) |
| 11 | Interest drift: 1 day inside the buffer succeeds; a year beyond the cap reverts |
| 12 | Destination oracle manipulation (50% spike) reverts; an exact 1% move is allowed |
| 13 | Replay: single-use callback context, same intent cannot double the debt |
| 14 | All allowances end at 0 |
| 15 | Over-repay is refunded to the borrower; router and receiver hold nothing |

CI (`.github/workflows/ci.yml`) builds the contracts, runs `cargo test`, then the typecheck, SDK build, unit tests and web build on every push.

### Build and deploy the contracts (optional)

```bash
stellar contract build            # wasm32v1-none, from the repo root
stellar contract deploy --wasm target/wasm32v1-none/release/switch_router.wasm \
  --source <your-testnet-key> --network testnet -- --config '<Config JSON>'
```

The constructor `Config` holds `pool_a`, `pool_b`, `debt_asset`, `coll_asset`, `ref_oracle`, `receiver`, `max_oracle_age` and `max_deviation_bps`. Put the resulting IDs in `apps/cli/testnet.json`.

### Passkey smart-wallet proof (experimental)

```bash
cd scripts/passkey && npm install && npm run build && npm start
```

Headless Edge with a virtual WebAuthn authenticator creates a passkey wallet, opens its own Blend position, and migrates it through the same router. See [`scripts/passkey/README.md`](./scripts/passkey/README.md).

---

## Project structure

```
SwiftX/
├── contracts/
│   ├── switch-router/        # SwitchRouter.migrate (272 lines) + tests/migrate.rs (15 tests)
│   ├── flash-receiver/       # FlashReceiver.{prepare, exec_op} (99 lines)
│   ├── streaming-credit-vault/ # StreamingCreditVault, salary vesting against a Blend credit line (289 lines, 4 tests)
│   ├── reflector-adapter/    # SEP-40 adapter over the real Reflector feed (67 lines)
│   ├── credit-pay-router/    # V2: borrow + pay in one transaction (166 lines, 6 tests)
│   ├── delegated-credit-vault/ # V3: sponsor vault with capped delegate credit lines (218 lines, 6 tests)
│   ├── switch-names/         # universal IDs: name@switch
│   ├── private-credit-vault/ # V4: private spends proven with zero knowledge (10 tests)
│   ├── mock-oracle/          # Controllable oracle for tests and the first pools
│   └── blend-wasm/           # Pinned Blend V2 pool WASM (contractimport!)
├── sdk/                      # @switch/sdk (shared by web app and CLI)
│   ├── positions.ts  risk.ts  rates.ts  discover.ts
│   ├── guard.ts  policy.ts  history.ts  credit.ts  delegate.ts  tx.ts  index.ts
│   └── package.json  tsconfig.build.json  README.md
├── apps/
│   ├── cli/                  # switch.ts (inspect, quote, compare, watch, history) + testnet.json
│   └── web/                  # Next.js 16, React 19, plain useState, Varial or passkey
│       ├── app/
│       │   ├── page.tsx + _lp/       # Landing
│       │   ├── login/page.tsx        # Sign in (passkey or Varial) and pick name@switch
│       │   ├── app/                  # Guarded app shell: layout.tsx (sidebar, Add USDC / Get test USDC banners)
│       │   │   ├── page.tsx          #   Overview
│       │   │   ├── borrow/  repay/  pay/  switch/
│       │   │   ├── cards/page.tsx    #   Credit lines (Issue credit, My credit line)
│       │   │   ├── activity/  proof/
│       │   ├── proof/                # Public Testnet proof
│       │   └── api/
│       │       ├── sponsor/route.ts  # Fee-bump sponsorship
│       │       ├── activity/route.ts # Saved history (Supabase, optional)
│       │       └── faucet/route.ts   # Test USDC faucet
│       └── lib/                      # wallet.ts (Varial), passkey.ts, passkey-relay.ts, app-context.tsx, ui.tsx, CreditCard.tsx, icons.tsx
├── scripts/
│   ├── proof-failures.ts     # Sends the on-purpose reverting migrations
│   ├── credit-proof.ts       # V2 Testnet proofs (pay, repay, reverts)
│   ├── delegate-proof.ts     # V3 Testnet proofs (vault, lines, spend, reverts)
│   ├── oracle-anomaly.ts     # Controlled oracle-anomaly simulation
│   └── passkey/              # Experimental passkey smart-wallet migration (own package, SDK 16)
├── supabase/schema.sql       # Optional activity table (RLS on, server-side key only)
├── tests/                    # node:test unit tests (sdk, sponsor, credit, delegate)
├── assets/                   # brand/logo.svg, screenshots/ (the product tour above)
└── .github/workflows/ci.yml  # contracts + typecheck + sdk build + tests + web build
```

---

## Security notes

What is in place:

- **Explicit, exact authorization:** the borrower signs one fixed intent; the approval to Pool B is for the exact collateral amount with a short expiry and ends at 0.
- **Callback authentication:** the receiver trusts only Pool B as the direct caller, with a single-use context consumed before any external call. It never trusts the `from` argument as the caller's identity and never calls back into the router or Pool B.
- **No custody:** the router and receiver hold nothing after the call (balance delta 0 per touched token, checked on chain). Refunds and released collateral go to the borrower.
- **No admin or upgrade powers** and no hidden rescue or freeze functions; contracts are pinned to known pools and token IDs.
- **Integer math only:** `i128` / `bigint` with checked operations; Blend's 12-decimal rates handled exactly.
- **Sponsor route hardening:** Testnet signature verification, single allowlisted call, fee cap, expiry cap, rate limit, secret only in server-side `.env.local`.
- **Pinned vault code:** a credit line is shown only if its vault is an instance of the pinned vault WASM (checked on chain), so a look-alike contract cannot display a fake card.
- **Faucet hardening:** Testnet only, fixed amount, needs the trustline, capped by the wallet's balance, rate limited, issuer key only in server-side env.
- **Fail closed in the client:** a submitted transaction is "pending", never "success", until the chain confirms; history is built from on-chain events only.

What SWITCH cannot do:

- It cannot reverse a completed exploit, guarantee access to drained collateral, make price feeds honest, or stop a liquidation that already happened. Atomicity only prevents a half-completed migration.
- It cannot detect every kind of oracle manipulation; it checks freshness and a deviation bound against an independent reference.
- Protocol-level pauses or token restrictions can block a route.
- Existing Blend and oracle trust assumptions remain.

**This is a Testnet build. It is unaudited. A contract handling real collateral needs an independent audit, deployment verification and more operational testing first.**

## Honest limitations

- **Testnet only.** No mainnet deployment and no audit.
- **Scope:** full migration of one debt asset plus one collateral asset between two pinned, compatible Blend V2 pools. Partial migration, swaps and multiple assets are deliberately not built.
- **One router per pool pair.** Pool discovery finds many pools, but only pairs with a deployed SWITCH router can be selected (today: A2 → B2).
- **Reference oracle on Testnet:** the deviation check compares pool B's oracle with the router's configured reference oracle. It is exercised against a separate reference in the contract tests (#8, #12); a production setup needs a genuinely independent reference feed, not two contracts reading the same market.
- **Passkey wallets are experimental.** The Passkey Kit stack is unaudited. A lost passkey means a lost wallet: there is no recovery. A passkey (C-address) wallet cannot take over a loan opened by a Varial (G-address) wallet, and its saved rules and card file stay in one browser. The flows were tested with a virtual authenticator.
- **IDs are first come, first served.** Display names are not verified, so check the ID and address before paying someone new.
- **"Gasless" is not claimed.** The receipt says *Fee-Sponsored* and shows the real fee payer and the XLM charged; sponsorship does not cover reserves, trustlines or the debt itself.
- **Event-based discovery has a 7-day window.** Credit lines and per-line history come from RPC events, which public Testnet keeps for about 7 days. Older lines can still be opened by typing the issuer's wallet address.
- **Credit-line vaults are Testnet instances of one pinned WASM,** unaudited. The issuer carries the liquidation risk of the shared position.
- **Testnet RPC is slow for event queries,** so the history card takes about 15 seconds to fill.
- **Anomaly simulation scope:** it uses the mock-oracle pool, not live Reflector, and checks detection and the policy trigger only; no migration was run during it.

## Roadmap

- [x] Atomic migration router + flash receiver (15 contract tests)
- [x] Intent guards: expiry, minimum HF, maximum destination debt, full reconciliation
- [x] Real Reflector oracle through a SEP-40 adapter, destination-vs-reference deviation check
- [x] PoolGuard radar and evacuation alert (web + CLI)
- [x] Pool discovery, comparison, savings and break-even
- [x] Rescue policy (suggest-only guardrails)
- [x] Fee sponsorship via one strict route, with fallback
- [x] On-chain-only history, honest receipts, pending/expired handling
- [x] `@switch/sdk` package and CLI
- [x] Public Testnet proof (successes and on-chain reverts)
- [x] Passkey smart-wallet migration proof (experimental script)
- [x] Freighter browser migration verified on Testnet
- [x] Controlled oracle-anomaly simulation (mock oracles) with PoolGuard + rescue policy
- [x] V2: Borrow, Pay and Repay with `CreditPayRouter` (6 contract tests)
- [x] V3: credit lines with `DelegatedCreditVault` (6 contract tests), per-wallet vaults, automatic discovery on the spender's wallet
- [x] One-click Add USDC (trustline) and Get test USDC (faucet)
- [x] App redesign: sidebar shell, lines-first credit page, stepper-based switch flow
- [x] Hosted demo deployment (Vercel, Testnet)
- [ ] Independent reference oracle feed and more pool pairs
- [ ] Partial migration (needs dual-health verification on both pools)
- [x] Passkey sign-in with the whole app, and `name@switch` universal IDs
- [ ] Passkey wallet recovery
- [ ] Independent audit and mainnet

---

<div align="center">

Built on the Stellar Network with Blend V2 · Testnet · Unaudited

</div>
