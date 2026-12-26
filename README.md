<div align="center">

<img width="120" alt="SWITCH logo" src="./assets/brand/logo.svg" />

# SWITCH

### Your savings are in a pool that has no cash. Leave anyway.

**SWITCH is for anyone who saves or borrows on Stellar.** A lending pool or vault lends your savings out and keeps only some cash. When the cash runs out, a withdrawal is refused and you wait. With SWITCH you sign **one offer**: hand me my money now, for a small discount. The discount starts at zero and rises until somebody takes it. In one transaction the buyer's money reaches you, your savings become theirs, and **the pool pays nothing**, so it works when the pool is empty.

**This is happening on Mainnet now.** On Dec 26 the earnUSDC vault held **$37.2M of savings and $1.49M of cash**, 4% of it. The main Blend pool held $27.3M with $3.5M of cash. Read today's numbers yourself with `npm run cash`.

| Try it | What you see |
|---|---|
| `npm install && npm run demo:seat` | On Testnet, with no keys: a saver puts 200 USDC in a Blend pool, a big borrower takes almost all its cash, **Blend refuses the withdrawal**, and the saver leaves anyway. Every hash is printed. |
| **One click in the browser** (`/try` in the app) | The same run, with no wallet. |
| **Can you leave today?** (`/leave`) | Live from Mainnet: savings and cash in four big places, and a check for any address. Read only. |
| **Make or take an offer** (`/offer`) | Sign an offer on your own Testnet deposit and share it as a link. |

**What is new here.** Selling a stuck deposit is known on Ethereum, where a deposit is a token you can send. A Blend deposit on Stellar cannot be sent to anyone. SWITCH moves it by having the buyer deposit and the seller withdraw the same amount inside one transaction, signed by the seller before any buyer exists. The same offer also works for Blend fee vaults and for vaults whose shares are tokens. No pool or vault has to change anything or give permission.

**Borrowers can leave too.** When a pool stops lending or looks risky, SWITCH moves a whole Blend loan to another pool in **one signature** and with no cash up front: `npm run demo`, or paste a Mainnet address into the **Exit desk** (`/exit`). Set a rule once and a keeper, or an AI agent, can make that move for you, while **MoveGuard refuses anything else on chain**.

The same app also lets you use your credit: pay people, spending limits, private cards, payroll, swaps and a bridge ([more](#the-rest-of-the-app)). `/chairs` turns the loan move into a game to play with friends.

The rules that protect your money are enforced by Soroban smart contracts, not by the app.

[![CI](https://github.com/Div1912/Switch/actions/workflows/ci.yml/badge.svg)](https://github.com/Div1912/Switch/actions) &nbsp;•&nbsp; ![Network](https://img.shields.io/badge/Stellar-Testnet-orange) &nbsp;•&nbsp; ![Status](https://img.shields.io/badge/status-unaudited-red) &nbsp;•&nbsp; ![Contract tests](https://img.shields.io/badge/contract_tests-71-brightgreen) &nbsp;•&nbsp; ![Unit tests](https://img.shields.io/badge/unit_tests-63-brightgreen)

### 🔗 [Live demo: swift-six-peach.vercel.app](https://swift-six-peach.vercel.app/) &nbsp;•&nbsp; 🎬 [Demo video](https://youtu.be/juvtsiMYCWI)

<a href="https://swift-six-peach.vercel.app/"><img width="900" alt="SWITCH landing page" src="./assets/screenshots/01-landing.jpg" /></a>

[The problem](#the-problem) · [What you can do](#what-you-can-do) · [How it works](#how-it-works) · [Architecture](#architecture) · [Stellar tools](#stellar-tools-used) · [Contracts](#smart-contracts) · [Proof](#proof-on-testnet) · [How to run](#how-to-run) · [Project layout](#project-layout)

</div>

> **Testnet only, unaudited.** Do not use real funds.

---

## The problem

**Savers.** A pool can only pay you with cash it still has. Read from Mainnet on Dec 26, 2026 (ledger 66195224, `npm run cash`):

| Where | Saved | Cash ready |
|---|---|---|
| [earnUSDC vault](https://stellar.expert/explorer/public/contract/CCL3WITWFFXIHV2I52ECV5DPIEOFSTU3PBPR53ILPLF2IP5KHECXRUTY) | $37,208,279 | $1,489,736 |
| [Blend Fixed v2.1 pool](https://stellar.expert/explorer/public/contract/CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO) | $27,276,138 | $3,484,374 |

In the vault, holders larger than its cash cannot take everything out today: its own `max_withdraw` answers $1.49M to each of them. Its [docs](https://docs.upshift.finance/vault-architecture/stellar) say they wait until the operator brings money back. In the Blend pool, one account owes almost all of the borrowed USDC, and on Dec 24 it took $11.4M within two minutes, which cut the pool's cash from $14.5M to $3.1M. We have not seen a failed withdrawal on chain, because apps check first and never send it.

**Borrowers.** A Blend loan lives in one pool. When that pool stops lending, gets more expensive or looks risky, the only way out today is to find cash for the whole debt, repay, withdraw, deposit and borrow again, in several transactions.

**Mainnet today, read with `npm run scan` (ledger 66109781, Dec 21, 2026):** of 6 Blend V2 pools, only Fixed v2.1 takes new borrowing. Fixed and YieldBlox are On Ice and three more are Frozen, with **$93,692 of debt** still in them. People are leaving those pools by hand: in the 7 days before the scan, borrowers repaid **$13.6M** of debt in the On Ice Fixed pool and 332 accounts took **$44.4M** of collateral out. The biggest single repay was $13.6M on Dec 15, and in Blend that debt has to be repaid before the collateral can leave. SWITCH does that move in one signature with a flash loan, so the borrower needs no cash up front. Anyone holding a Blend loan can paste their Mainnet address into the app's **Exit desk** (`/exit`, or `npm run switch -- exit <address>`) and see every position, which pools no longer lend, and the move to the open pool: the flash loan, health after (counting what they already hold there) and the borrow rate before and after. It reads chain data and sends nothing. Rate savings between pools are near zero right now, because almost all borrowing ($11.9M) already sits in the one open pool. The scan reads the pools and their events, sends nothing, needs no keys, and counts accounts without naming them; the result is on the app's Proof page. The landing page and the Exit desk also show the pool status live (`/api/mainnet`: which known pools take new loans and the debt in the ones that don't, read from Mainnet and cached for five minutes), so the number a judge sees is today's, not the scan's.

Pool risk is real too: in February 2026 a manipulated price drained more than $10 million from one Blend V2 pool ([BlockSec](https://blocksec.com/blog/yieldblox-dao-incident-on-stellar-oracle-misconfiguration-enabled-a-10m-drain)). SWITCH cannot undo such a loss. It warns a borrower and lets them move while a verified way out still exists.

Borrowers hit other walls too, and SWITCH handles these in the same app:

| If you are | Today you have to |
|---|---|
| Holding XLM but need to pay in USDC | Sell your XLM, or borrow first and send later |
| Owing USDC but holding XLM, or USDC on another chain | Find an exchange or a bridge, move the money yourself, then come back to repay |
| A parent or team lead whose people need to spend | Send money up front, or share a key with no limit and no way to take it back |
| A company that wants cards but not public budgets | Accept that every limit and balance is visible on chain |
| Running payroll | Type each wallet and amount, one payment at a time |
| New to crypto | Install an extension, store a seed phrase and copy 56-character addresses |

## What you can do

### 1. Leave a pool or vault that has no cash
You sign one offer: what you hold, the most you would give up, and until when. It names no buyer and sends nothing. Share the link. Whoever opens it sees exactly what they pay and get, and can change nothing. The discount rises in a line from zero, so the first buyer who finds it worth it sets the price. You can cancel at any time.

| Your savings are in | How they change hands |
|---|---|
| A Blend V2 pool, directly | The buyer supplies, you withdraw the same amount to them, in one transaction |
| A Blend fee vault | The same, through the vault's own deposit and withdraw |
| A vault with share tokens (earnUSDC, DeFindex vaults) | The shares move, priced by the vault itself, and never below your minimum |

**For someone who wants to save,** an open offer is the same deposit for less. A new saver's money pays the one who is leaving, and both get what they wanted.

The offer page works with Blend deposits on Testnet today. The other two are in the contract and its tests.

### 2. Move your loan out of a pool in one signature
Your pool stopped lending, costs more than another, or looks risky. SWITCH compares the pools, checks the new one, and moves your debt and collateral together. The new pool lends the repayment as a flash loan, so you need **no cash up front**. If any check fails, nothing moves.

<img width="820" alt="Compare pools and move a loan" src="./assets/screenshots/06-switch-compare.jpg" />

**Or let it move itself.** With a passkey wallet, turn on Automatic moves: you sign twice, once to add MoveGuard as a signer that can only touch the router, the two pools and XLM, and once to set your rule (move when health on Pool A drops below your trigger or Pool A stops taking new loans, keep at least your minimum health after, at most once per cooldown). From then on a keeper can move the loan with no signature from you, and MoveGuard refuses anything else on chain. SWITCH's keeper (`/api/keeper/sweep`) finds every wallet that turned this on and moves the ones whose rule holds; a GitHub Actions schedule calls it every 15 minutes from the main branch. Anyone can run their own keeper with `npm run switch -- keeper <wallet>`.

**AI agents can be the keeper, and the limit is on chain.** SWITCH's MCP server (`packages/mcp-server`) gives an agent such as Claude three loan tools: `switch_exit_plan` reads any Blend position on Mainnet and the exit from closed pools, `switch_guard_state` reads a wallet's rule, and `switch_keeper_move` sends the move. The agent holds only a Testnet key that pays the fee, never a key of the wallet, so MoveGuard decides: a wrong or tricked agent can only be refused. Proven on Testnet with `npx tsx scripts/move-guard-proof.ts --mcp`: an agent moved a loan through the MCP server ([`22843bf2…`](https://stellar.expert/explorer/testnet/tx/22843bf2f8e7e2f6a6991118982548beee625f0d67cee15936484989ba865fa3)) and its second try at once came back "MoveGuard refused: a move already happened within the cooldown".

### The rest of the app

<details>
<summary><b>Borrow and pay, spending limits, private cards, payroll, swaps, a bridge and passkey wallets</b></summary>

### Borrow, pay and repay without selling your XLM
Supply XLM and borrow USDC within a limit that still holds after a 20% price drop. When you pay, your wallet cash is used first and any shortfall is borrowed **in the same transaction**. Repay shows exactly how much brings you back to the health you want. A risk monitor watches both pools while the app is open.

| <img alt="Overview with wallet and loan" src="./assets/screenshots/02-overview.jpg" /> | <img alt="Repay" src="./assets/screenshots/04-repay.jpg" /> |
|---|---|

### Pay anyone: an ID, an address or a bank QR
Type `name@switch` or part of a name, scan a QR, or cash out to INR. Fund it from your wallet and credit, a shared card, a private card or your salary. The blockchain part is real; **the bank leg is simulated** on Testnet.

<img width="820" alt="Pay hub" src="./assets/screenshots/05-pay.jpg" />

### Give someone a spending limit
Issue a capped, expiring USDC line to a family member, teammate or bot. They pay with one signature and own no collateral and no USDC. You see every spend and can cancel at any time.

Working abroad? Instead of sending cash home every month, give your family a monthly limit. They spend from it directly, and you stay in control of how much.

| <img alt="Issuer view of a credit line" src="./assets/screenshots/07-credit-lines-issuer.jpg" /> | <img alt="Spender view of a credit line" src="./assets/screenshots/09-credit-line-spender.jpg" /> |
|---|---|

### Private cards for your team or your AI agent
**Any user can create their own card vault** from the app, deposit XLM and issue cards. A payment is a zero-knowledge proof: the merchant and amount are public, but **the card, its limit and its balance stay hidden**. The holder needs no XLM.

- **AI agents:** an MCP server gives an agent one card file. It buys data over **x402** (HTTP 402) after a policy check.
- **Accounting:** each payment carries an encrypted invoice note. Share a read-only auditor link, or export CSV and PDF.

<img width="820" alt="Private cards" src="./assets/screenshots/13-private-cards.jpg" />

### Run your company's money
- **Payroll from a file:** upload CSV or Excel, the rows fill themselves, and `G…` wallets are paid together **in one signature** (up to 100 at a time) from your USDC.
- **Salary streams:** pay that vests ledger by ledger against the company's credit. Nothing is borrowed until the employee draws. You can freeze or revoke a stream.
- **Vendors and invoices:** pay only approved vendors, after a rule check.
- **One statement:** payments, borrowing, interest, repayments and on-chain proof, as PDF, QuickBooks CSV, Tally CSV or an auditor link.

| <img alt="Business treasury overview" src="./assets/screenshots/14-business.jpg" /> | <img alt="Payroll from a file" src="./assets/screenshots/15-payroll.jpg" /> |
|---|---|

### Get the asset you need: swap, buy or bridge
Everything is on one screen, **Fund & Swap**, linked from Overview, Borrow and Business. It runs on real Testnet services, and each step ends in a transaction you can open.

**Swap, and repay with what you hold**
- Swap XLM, the loan's USDC, Circle USDC and SRT on **Stellar's own exchange**. A missing trustline is added in the same signature.
- **Repay a loan with XLM or Circle USDC:** you type how much debt to clear, the app buys exactly that much USDC, then repays Blend. Two signatures.

**Buy through a Stellar anchor**
- Your wallet signs in to the anchor (**SEP-10**), you pay on the anchor's own page (**SEP-24**), and XLM, Circle USDC or SRT arrives on chain.
- The app follows the deposit until it lands. The Testnet anchor takes test money, not real money.

**Bridge USDC with Circle CCTP V2**
- Between Stellar and **Base, Arbitrum or Ethereum Sepolia**, Fast or Standard, with Circle's live fee shown first. USDC is burned on one side and minted on the other, so there is no wrapped token.
- From Stellar, Circle can deliver it for you, with no gas needed on the other chain. Into Stellar, you can claim it yourself or have it minted at no fee.
- Close the tab and come back: unfinished transfers can be picked up, any burn can be tracked by its hash, and history is read from Stellar.

| <img alt="Repay a loan with XLM or Circle USDC" src="./assets/screenshots/18-fund-repay.jpg" /> | <img alt="Buy through a Stellar anchor" src="./assets/screenshots/19-fund-buy.jpg" /> |
|---|---|

<img width="820" alt="Bridge USDC with Circle CCTP" src="./assets/screenshots/17-fund-bridge.jpg" />

This screen needs a Varial wallet; passkey wallets cannot use it yet.

### Start without a wallet
Create a **passkey** wallet with Face ID, fingerprint or Windows Hello. There is no seed phrase, the app pays the network fee, and you get a `name@switch` ID. [Varial](https://www.freighter.app/) (formerly Freighter) works too.

</details>

---

## How it works

Leaving a pool that has no cash is one transaction. The seller signed their part earlier, and the buyer sends it:

```
SeatSwap.take(offer, buyer, max_price)
  ├─ Blend pool: the buyer supplies 200 USDC, the deposit is now the buyer's
  ├─ Blend pool: the seller withdraws 200 USDC to SeatSwap (signed in the offer, exact amount)
  └─ SeatSwap: pays the seller the price, and the discount back to the buyer
```

The pool's cash is the same before and after. SeatSwap has no admin, keeps nothing between calls and cannot be changed. An offer works once, until its last ledger, or until the seller cancels it.

Moving a loan is one transaction that you sign once:

```
SwitchRouter.migrate
  └─ Pool B flash loan (borrow the repayment, supply your collateral)
       └─ FlashReceiver: repay Pool A and withdraw your collateral
  └─ Router checks: old debt is 0, nothing left behind, health is above your minimum
```

**What keeps your money safe**

- You sign the exact pools, amounts, expiry and limits. The approval is for the exact amount and ends at zero.
- A move reverts unless the new pool's price is fresh and near a reference price, the old debt is fully cleared and your health limit holds.
- Every card and credit line spend is checked on chain against its limit, expiry, price and a stressed health factor.
- The fee sponsor and relayer only pay fees. They cannot move your money.
- Amounts are integers everywhere. A transaction is never shown as done until the chain confirms it.

## Architecture

```mermaid
graph TD
    classDef client fill:#101a16,stroke:#0f7a62,stroke-width:2px,color:#fff;
    classDef server fill:#101a16,stroke:#94A1F9,stroke-width:2px,color:#fff;
    classDef chain fill:#101a16,stroke:#facc15,stroke-width:2px,color:#fff;
    classDef ext fill:#101a16,stroke:#f87171,stroke-width:2px,color:#fff;

    subgraph Clients
        WEB["Web app (Next.js)<br/>landing · login · /app/* · /proof"]
        CLI["CLI<br/>inspect · quote · compare · watch · history"]
        AG["AI agent<br/>MCP server"]
    end

    SDK["@switch/sdk (TypeScript)<br/>positions · risk · credit · delegate · private · streaming<br/>swap · sep24 · cctp · tx"]

    subgraph Server["Server routes (Testnet only)"]
        FEE["/api/sponsor · /api/passkey<br/>fee payers"]
        RLY["/api/relay<br/>submits ZK spends"]
        X402["/api/x402<br/>paid data, HTTP 402"]
        FUND["/api/swap · /api/sep24 · /api/cctp<br/>quotes, anchor, bridge"]
        BIZ["/api/business · /api/cashout · /api/gaian<br/>vendors, invoices, payouts"]
        DATA["/api/activity · /api/data<br/>saved history and settings"]
    end

    subgraph Stellar["Stellar Testnet"]
        RTR["SwitchRouter<br/>move a loan A to B"]
        RCV["FlashReceiver<br/>single-use context"]
        CPR["CreditPayRouter<br/>borrow and pay"]
        DCV["DelegatedCreditVault<br/>capped lines"]
        ZKV["PrivateCreditVault<br/>ZK card spends"]
        SCV["StreamingCreditVault<br/>salary that vests"]
        NAM["SwitchNames<br/>name@switch"]
        PA["Blend V2 Pool A"]
        PB["Blend V2 Pool B"]
        ADP["Reflector adapter (SEP-40)"]
        DEX["Stellar exchange<br/>offers, path payments"]
        CCTP["Circle CCTP V2 contracts<br/>domain 27"]
    end

    subgraph External
        WAL["Varial wallet or passkey"]
        REF["Reflector price feed"]
        ANC["testanchor.stellar.org<br/>SEP-10 · SEP-24"]
        CIR["Circle attestation service"]
        EVM["Base · Arbitrum · Ethereum Sepolia"]
        GAI["Gaian sandbox"]
        DB["Supabase (optional)"]
    end

    WEB --> SDK
    CLI --> SDK
    AG --> RLY
    AG --> X402
    WEB -->|sign| WAL
    WEB --> Server
    SDK -->|simulate and send| Stellar
    FEE --> RTR
    RLY --> ZKV
    RTR -->|prepare| RCV
    RTR -->|flash_loan| PB
    PB -->|exec_op callback| RCV
    RCV -->|repay and withdraw| PA
    CPR -->|borrow| PA
    CPR -->|borrow| PB
    DCV -->|owns a position| PB
    ZKV -->|owns a position| PB
    SCV -->|owns a position| PB
    PB -.->|oracle| ADP
    ADP --> REF
    SDK --> DEX
    FUND --> ANC
    FUND --> CIR
    CIR -.->|attests burns| CCTP
    EVM <-->|burn and mint| CCTP
    BIZ --> GAI
    DATA --> DB
    class WEB,CLI,AG client;
    class FEE,RLY,X402,FUND,BIZ,DATA server;
    class RTR,RCV,CPR,DCV,ZKV,SCV,NAM,PA,PB,ADP,DEX,CCTP chain;
    class WAL,REF,ANC,CIR,EVM,GAI,DB ext;
```

**Trust boundary:** the SDK and the servers only *estimate* and *relay*; the contracts *enforce*. A sponsor or relayer only pays the fee for something a signature or a proof already authorises.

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

Only the borrower signs, and only this tree. There is no other address and no extra call:

```
SwitchRouter.migrate(intent)
  ├─ collateral.approve(borrower → Pool B, S, expiry bucket)     exact S, never unlimited
  └─ PoolB.flash_loan(borrower, FlashLoan{R, receiver}, [SupplyCollateral S])
       └─ PoolA.submit(borrower, spender = receiver, to = borrower, [Repay R, WithdrawCollateral W])
```

The receiver pre-authorizes only the exact deeper call `debt.transfer(receiver → Pool A, R)` with `authorize_as_current_contract`.

## Stellar tools used

| Tool | Used for |
|---|---|
| **Soroban** smart contracts and authorization | Every money rule; one signature covering nested calls |
| **Blend V2**, including `flash_loan` | Lending, borrowing and moving a loan without cash |
| **Reflector** oracle (SEP-40 adapter) | Testnet prices and health checks |
| **RedStone** and **Chainlink** Data Feeds, with Reflector | PriceGuard: a move only goes through when the three feeds agree |
| **BLS12-381 and Poseidon** host functions | Verifying zero-knowledge proofs on chain |
| **Passkey smart wallets** (Passkey Kit), including policy signers | Sign-in with no seed phrase; MoveGuard lets a keeper move a loan under the owner's rule |
| **Varial** wallet (formerly Freighter) | Wallet sign-in and signing |
| **Fee-bump** transactions | Sponsoring fees |
| **Stellar Asset Contract**, classic payments and trustlines | XLM and USDC; one-signature payroll |
| **Stellar's exchange** (offers, path payments) | Swaps and repaying with another asset |
| **SEP-10** and **SEP-24** anchor standards | Buying assets through an anchor |
| **Circle CCTP V2** | Moving USDC to and from EVM chains |
| **x402** and **MCP** | Paid data for AI agents |
| **Soroban RPC, Horizon, `@stellar/stellar-sdk`** | Simulation, submission, events and history |
| **SEP-7** links, **SEP-53** message signing | Payment QRs; proving wallet ownership |

Also: **Gaian v2** sandbox for reading local bank QRs, and **Supabase** for saved history and records.

## Smart contracts

Twelve Soroban contracts on **Stellar Testnet**. Click an address to open it on Stellar Expert.

| # | Contract | What it does | Testnet address | Code |
|---|---|---|---|---|
| 1 | **SwitchRouter** | Moves a whole loan from pool A to pool B in one call | [`CCJ7ZDPEM2W2TYSSDJVMOWDFEKPJJFIMVOZFJTHZ5YQLQ4RTT47OC3JK`](https://stellar.expert/explorer/testnet/contract/CCJ7ZDPEM2W2TYSSDJVMOWDFEKPJJFIMVOZFJTHZ5YQLQ4RTT47OC3JK) | [272 lines, 15 tests + 2 property tests](./contracts/switch-router) |
| 2 | **FlashReceiver** | Takes Blend's flash loan and repays pool A | [`CA3D7HY2TCREEJOW4S3ICUC2BAG5FXVVRHHDT74J4OFWO6J6R65FFX2P`](https://stellar.expert/explorer/testnet/contract/CA3D7HY2TCREEJOW4S3ICUC2BAG5FXVVRHHDT74J4OFWO6J6R65FFX2P) | [99 lines](./contracts/flash-receiver) |
| 3 | **CreditPayRouter** | Pays in USDC and borrows the shortfall in the same transaction | [`Pool A2: CD2PGO7T…5ESK`](https://stellar.expert/explorer/testnet/contract/CD2PGO7TIWE7M4MP2FWBZFJVRIXUISIZ5DYUQPUDPNJOQKUKBRQY5ESK)<br/>[`Pool B2: CBL347D4…7RMM`](https://stellar.expert/explorer/testnet/contract/CBL347D44AGW5JMO2WAKH7DYUQX7GU4LD6CK7P7SXU5ZLQ2Y3KTP7RMM) | [166 lines, 6 tests](./contracts/credit-pay-router) |
| 4 | **DelegatedCreditVault** | A capped, expiring credit line another wallet can spend. One vault per owner | [`Demo vault: CDN4J6JA…54KE`](https://stellar.expert/explorer/testnet/contract/CDN4J6JAIT4MYBMBGFAJNXRHDIBTMTXPQBFSAJY6DIEJNVL6MBU354KE) | [218 lines, 6 tests](./contracts/delegated-credit-vault) |
| 5 | **PrivateCreditVault** | Private card spends, verified with a zero-knowledge proof | [`CAJQSMKHQFC6LKUW6DEN34DFOIRQ5LJBJIENYOC5MRVMQAZFOYMWBCDN`](https://stellar.expert/explorer/testnet/contract/CAJQSMKHQFC6LKUW6DEN34DFOIRQ5LJBJIENYOC5MRVMQAZFOYMWBCDN) | [332 lines, 10 tests](./contracts/private-credit-vault) |
| 6 | **SwitchNames** | `name@switch` universal IDs | [`CALAIPPGZN6NIYVVUI564IEU56J2BDVMSHN3KGCGNQ6OOS2LENS5PYDQ`](https://stellar.expert/explorer/testnet/contract/CALAIPPGZN6NIYVVUI564IEU56J2BDVMSHN3KGCGNQ6OOS2LENS5PYDQ) | [112 lines](./contracts/switch-names) |
| 7 | **ReflectorAdapter** | Turns the Reflector price feed into the SEP-40 oracle Blend reads | [`CAX2QB43UZDQVNDLDGK4J2JR6X4FVNS4DZQOI5A2E5RK53DP3OLXQE4C`](https://stellar.expert/explorer/testnet/contract/CAX2QB43UZDQVNDLDGK4J2JR6X4FVNS4DZQOI5A2E5RK53DP3OLXQE4C) | [67 lines](./contracts/reflector-adapter) |
| 8 | **MockOracle** | Controllable prices, for tests and the first pools only | [`CCKOV2W2MK7LTUHZXTIYKLN2V22C7V45YQ5HHBRJLGFAHHXVSRMUNEWC`](https://stellar.expert/explorer/testnet/contract/CCKOV2W2MK7LTUHZXTIYKLN2V22C7V45YQ5HHBRJLGFAHHXVSRMUNEWC) | [48 lines](./contracts/mock-oracle) |
| 9 | **StreamingCreditVault** | Salary that vests ledger by ledger against the company's credit | [`Demo vault: CAKXTF3P…GZ6X`](https://stellar.expert/explorer/testnet/contract/CAKXTF3PEVCCHAGBKRYBH2BPGL7GYTMWN5IS2CAIC3BUAMBLWALXGZ6X) | [289 lines, 4 tests](./contracts/streaming-credit-vault) |
| 10 | **PriceGuard** | Median of Reflector, RedStone and Chainlink; gives no price when fewer than two are fresh or they differ by more than 1.5%. The router checks every move against it. No admin | [`CDK6B46UPN2VEHKXI4WMT3S4I3DA2UPRVPAEGRY5IGPJVTGZE4KZQUPI`](https://stellar.expert/explorer/testnet/contract/CDK6B46UPN2VEHKXI4WMT3S4I3DA2UPRVPAEGRY5IGPJVTGZE4KZQUPI) | [8 tests + 1 property test](./contracts/price-guard) |
| 11 | **MoveGuard** | Lets a keeper move a smart wallet's loan with no signature from the owner, only when the owner's rule holds (health on pool A below their trigger, or pool A no longer Active). Approves exactly one `SwitchRouter.migrate` of the whole loan, with the owner's minimum health after, once per cooldown. A Passkey Kit policy signer | [`CBJ4FKBGAMUMJXTG5PIGAPO2ZPU7FLM5LYS6M3ERNOPPK727QZ7EBWOW`](https://stellar.expert/explorer/testnet/contract/CBJ4FKBGAMUMJXTG5PIGAPO2ZPU7FLM5LYS6M3ERNOPPK727QZ7EBWOW) | [11 tests](./contracts/move-guard) |
| 12 | **SeatSwap** | Lets a saver leave a pool or vault with no cash by handing the savings to a buyer, at a discount that rises over time. No admin, holds nothing | [`CBQTUWB7FAWA6ET3CI5TBEOHODZBZJBXBYF4OFPDYZNXSHONA3QO6RRM`](https://stellar.expert/explorer/testnet/contract/CBQTUWB7FAWA6ET3CI5TBEOHODZBZJBXBYF4OFPDYZNXSHONA3QO6RRM) | [269 lines, 8 tests](./contracts/seat-swap) |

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
2. **Destination oracle fresh and valid:** SEP-40 `lastprice` exists, price > 0, timestamp not in the future and within max age, for both assets, *before* calling Pool B; B's price must also be within `max_deviation_bps` of the independent reference oracle, which on Testnet is PriceGuard (the median of Reflector, RedStone and Chainlink). The source oracle deviation is only *reported* in the event (so an evacuation from a failing source still works).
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
| `contracts/price-guard` | SEP-40 view that reads Reflector, RedStone and Chainlink, rescales each to 7 decimals and returns the median of the fresh ones. No price when fewer than two are fresh or the spread is above 150 bps; a feed that errors counts as missing. `readings(asset)` shows every feed. Deployed by `scripts/deploy-guard.ts` with no admin. |
| `contracts/move-guard` | Passkey Kit policy signer for automatic moves. `set_rule(wallet, Rule{trigger_hf, min_hf_after, cooldown})` is signed by the wallet. `policy__` approves only the exact contexts of one `SwitchRouter.migrate` (router, collateral approve to pool B, pool B `flash_loan`, pool A `submit`) for this wallet's whole loan, checks the trigger with pool A's own oracle, then the cooldown. Uninstall is open to anyone once the wallet has removed the signer. No admin. |
| `contracts/mock-oracle` (48 lines) | Controllable oracle for tests and the first Testnet pools. |
| `contracts/blend-wasm/pool_v2.0.0.wasm` | Pinned Blend V2 pool WASM (sha256 `a41fc53d…350e`), imported with `contractimport!`. The full Blend repo is never cloned or compiled. |

</details>

<details>
<summary><b>CreditPayRouter: what it checks on chain</b></summary>

`borrow_and_pay(intent)` is signed once by the borrower. The auth tree is exactly `Pool.submit(Borrow B)` then `USDC.transfer(borrower -> recipient, P)`. The router holds nothing and needs no token approval. It reverts everything unless the price is fresh and near the reference, the recipient received exactly P, the collateral is unchanged, the debt is at most `max_final_debt` and the stressed health factor is at least `min_stress_hf`. One instance is pinned per pool.

Errors: 1 BadPool, 2 BadAmount, 3 BadOracle, 4 Expired, 5 StressHf, 6 DebtTooHigh, 7 BalanceDelta, 8 CollateralChanged, 9 Underpaid, 10 OracleDeviation.

</details>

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

<details>
<summary><b>PrivateCreditVault: calls and checks</b></summary>

| Call | Signed by | What it does |
|---|---|---|
| `deposit_collateral` / `withdraw_collateral` | sponsor | move XLM collateral in or out of the vault's Blend position |
| `set_active_cards_root` | sponsor | replace the set of active cards (issue or revoke) |
| `zk_spend(proof, public_inputs, recipient, max_final_debt, tx_expiry, memo_hash)` | **nobody, the proof is the permission** | the vault borrows USDC and Blend pays it to the recipient |
| `repay(payer, amount)` | payer (anyone) | pay down the vault debt |

A spend is accepted only if the Groth16 proof verifies, the card set is the current one, the state root is known, the nullifier is unused, and the recipient, memo, debt cap and vault match what was proven. After borrowing it also checks the price, the exact amount received, the debt cap and the stressed health factor. **Public:** amount, recipient, vault, time and vault debt. **Private:** the card secret, its limit, what is left and which card spent. See [`zk/README.md`](./zk/README.md).

Errors: 1 InvalidProof, 2 StaleActiveRoot, 3 UnknownStateRoot, 4 NullifierSpent, 5 Expired, 6 TreeFull, 7 BadRecipient, 8 BadOracle, 9 OracleDeviation, 10 StressHf, 11 DebtTooHigh, 12 Reconcile, 13 NonCanonicalInput, 14 BadAmount, 15 BadConfig, 16 ContextMismatch.

</details>

<details>
<summary><b>StreamingCreditVault: calls and checks</b></summary>

| Call | Signed by | What it does |
|---|---|---|
| `deposit_collateral` / `withdraw_collateral` | sponsor | move XLM collateral |
| `create_stream(employee, total, start, cliff, end)` | sponsor | a salary that vests ledger by ledger |
| `terminate_stream(employee, freeze_earned)` | sponsor | keep the earned part drawable, or revoke at once |
| `roll_cycle(employee, …)` | sponsor | start the next pay cycle |
| `draw(employee, recipient, amount, max_final_debt, tx_expiry, memo_hash)` | **employee** | borrow earned salary at that moment and pay it out |
| `repay(payer, amount)` | payer (anyone) | pay down the vault debt |

A draw cannot exceed what has vested and not yet been drawn. It also checks the price, the exact amount received, the debt cap and the vault's stressed health floor.

Errors: 1 StreamNotFound, 2 LineRevoked, 3 BadParams, 4 ExceedsVested, 5 Expired, 6 BadRecipient, 7 BadOracle, 8 OracleDeviation, 9 StressHf, 10 Reconcile.

</details>

<details>
<summary><b>SwitchNames: calls</b></summary>

`claim(owner, name, label)` binds a `name@switch` ID to one wallet, once, signed by the owner. `resolve(name)`, `name_of(owner)`, `count()` and `list(from, limit)` are read-only, for paying and search.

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

**Circle CCTP V2 contracts used by the bridge** (Circle's, not ours): [TokenMessengerMinter](https://stellar.expert/explorer/testnet/contract/CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP) · [MessageTransmitter](https://stellar.expert/explorer/testnet/contract/CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY) · [CctpForwarder](https://stellar.expert/explorer/testnet/contract/CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ)

## Proof on Testnet

**Verified bytecode:** SeatSwap and every contract on the loan move path (SwitchRouter v4, FlashReceiver, PriceGuard, MoveGuard) run byte for byte the WASM this commit builds. CI rebuilds all 12 contracts with the pinned toolchain (`rust-toolchain.toml`, stellar-cli 30.1.0) and fails if any hash differs from [`contracts/wasm-hashes.json`](./contracts/wasm-hashes.json), and `npm run verify:deployed` compares those hashes to the WASM on Testnet. The Reflector adapter and the credit, card, names and streaming demo contracts were deployed from earlier builds of the same contracts, so their on chain bytes differ from today's build; the script lists them as DIFFERENT.

The app's Proof page shows a live count of loan moves read from router events (`/api/moves`). It counts every move since the RPC's event window starts, about 7 days back, and that includes our own test runs, every `npm run demo` and every run of the app's Try it page.

| What happened | Transaction |
|---|---|
| A saver left a pool that had 71 USDC of cash with 199.98 USDC, paid by the buyer (`npm run demo:seat`): the cash is borrowed out, then the swap | [`01a9080f…132b`](https://stellar.expert/explorer/testnet/tx/01a9080f58293c39686859881b4f01f8029d200c865aa6cccf8d5fcae815132b) · [`a46e764a…fb37`](https://stellar.expert/explorer/testnet/tx/a46e764ae44b79f0c9fc471ea8f63ad68a3548e7535b6c6721d42bcccec0fb37) |
| SeatSwap deployed (no admin) | [`9db5a343…3c12`](https://stellar.expert/explorer/testnet/tx/9db5a343e9c138e36aec72b150324445f743cbf5f88ae807315d066d480a3c12) |
| Loan moved from pool A to B, signed in the browser | [`bded7be0…35a9`](https://stellar.expert/explorer/testnet/tx/bded7be07ff5140a27ff6420bf5afca1e509e5108b8dfbada867f0946d9135a9) |
| `npm run demo` from a fresh account: loan opened on pool A, then moved to B by the router that checks PriceGuard | [`de34026f…f0b6`](https://stellar.expert/explorer/testnet/tx/de34026fbf758ad1a65d5b6b705ec21b5bb78fe4e1a279f3de41ed87c94bf0b6) · [`8195db41…bec`](https://stellar.expert/explorer/testnet/tx/8195db4185b3a1e3c5361af24a4b12c663991e3cc536716b7998c2e681ed9bec) |
| PriceGuard deployed with its three feeds (no admin) | [`4d7bdb8b…e460`](https://stellar.expert/explorer/testnet/tx/4d7bdb8bafd66a5032c9f107101c1444981bf14ea3ded457ccadf6f04570e460) |
| A keeper moved a smart wallet's loan with no owner signature, approved by MoveGuard; a second try at once was refused (cooldown) | [`d2773aba…` rule](https://stellar.expert/explorer/testnet/tx/d2773abac165d4450be7161ec5db1c9e0be707d554783d47ded436ca793c9405) · [`fd14fd8f…` move](https://stellar.expert/explorer/testnet/tx/fd14fd8f37b60886d5e6f906582de25db5e28135f24a7d36bf01db0c7f57bdbc) |
| An AI agent moved a loan through the SWITCH MCP server with only a fee key, under the deployed MoveGuard; its second try was refused (cooldown) | [`9192e009…` rule](https://stellar.expert/explorer/testnet/tx/9192e009ad2a80e1a3d292a159a89cd134aa9f23b108300184e00972fe2f1ed5) · [`22843bf2…` move](https://stellar.expert/explorer/testnet/tx/22843bf2f8e7e2f6a6991118982548beee625f0d67cee15936484989ba865fa3) |
| Move reverted: health below the user's minimum | [`e095bd5a…3e4a`](https://stellar.expert/explorer/testnet/tx/e095bd5a54d4e6a255ebae6e2ce6d47178fb3c1c02b7364a0059a89557a43e4a) |
| Paid 7 USDC: cash plus borrowing in one transaction | [`585d7d58…5859`](https://stellar.expert/explorer/testnet/tx/585d7d583895e6691f942b8de69df095e6b42516edff7593964335e3caf05859) |
| A spender with no collateral paid on a credit line | [`a2063add…8560`](https://stellar.expert/explorer/testnet/tx/a2063adddc634cad64b3a6dfce499bdd509bf9869aa7be82b0aa9ead74638560) |
| Gasless private card spend | [`35732ce3…3f6b`](https://stellar.expert/explorer/testnet/tx/35732ce35ecbb175c561824225fd5ce463f05033aba287104ff6542ff1fa3f6b) |
| Tampered private spend rejected | [`9ce2ccfa…0a38`](https://stellar.expert/explorer/testnet/tx/9ce2ccfabf1524fbae45c28837588abd10338e0dc819f621985315be70050a38) |
| Spend from a vault a new user created in the app | [`6e8869c3…5149`](https://stellar.expert/explorer/testnet/tx/6e8869c33e28bf4e05efd223da0dfeef761520d680ecd616f38858e7f88f5149) |
| Three salaries from a file in one signature | [`3958f190…eac3`](https://stellar.expert/explorer/testnet/tx/3958f190537461b4fb54f14346523293aac35f52691aa47bca1a1a29a60beac3) |
| Repaid a loan with XLM: swap, then repay | [`af358f4c…133c`](https://stellar.expert/explorer/testnet/tx/af358f4c9eceb2da41ddf9149b52ba625a2d70fab5fb5b43125385f74597133c) · [`1ee8b69d…27e0`](https://stellar.expert/explorer/testnet/tx/1ee8b69da4553a436e875be05ed4b3f8d1b533216bb62d2a72e684c42cef27e0) |
| Bought XLM through a Stellar anchor | [`708f0072…890c`](https://stellar.expert/explorer/testnet/tx/708f007200544f2d903c49d991c9b529b3f5a448471062e0042b013f9d6e890c) |
| Bridged 1 USDC to Base Sepolia: burn, then mint | [`1f9b88cd…6827`](https://stellar.expert/explorer/testnet/tx/1f9b88cd34bd5c00d8fc9c1b7c25fc638f05623bd1d7b38d93d589bf62086827) · [`0x4b4bfa34…32e9`](https://sepolia.basescan.org/tx/0x4b4bfa34311906eada0e5fb9bd67500ede97caf58086c4c22b97ebd844a132e9) |
| Employee drew from a salary stream | [`9ff98368…0ef7`](https://stellar.expert/explorer/testnet/tx/9ff98368de6b5e2ae35ed05f07f35eb96dc5989b6130b8b6dfc8e27398e90ef7) |

Two of them as Stellar Expert shows them on Testnet: the loan move signed in the browser, and a gasless private card spend with its zero knowledge proof.

<a href="https://stellar.expert/explorer/testnet/tx/bded7be07ff5140a27ff6420bf5afca1e509e5108b8dfbada867f0946d9135a9"><img width="900" alt="Stellar Expert: loan moved from pool A to B in one transaction" src="./assets/screenshots/20-stellar-expert-move.jpg" /></a>

<a href="https://stellar.expert/explorer/testnet/tx/35732ce35ecbb175c561824225fd5ce463f05033aba287104ff6542ff1fa3f6b"><img width="900" alt="Stellar Expert: gasless private card spend with a zero knowledge proof" src="./assets/screenshots/21-stellar-expert-private-spend.jpg" /></a>

All successes and on-purpose failures: [**PROOFS.md**](./PROOFS.md) and the [proof page](https://swift-six-peach.vercel.app/proof) in the app.

## How to run

**One command, no keys and no wallet** (Node 22 or newer):

```bash
git clone https://github.com/Div1912/Switch.git
cd Switch
npm install
npm run demo:seat    # a saver leaves an empty pool
npm run demo         # a loan moves between pools
```

`npm run demo:seat` makes three fresh accounts. A saver puts 200 USDC in Pool A, a big borrower takes almost all of its cash, Blend refuses the saver's withdrawal, and then a buyer takes the saver's signed offer. At the end everyone pays back, so the next run starts the same way.

`npm run demo` makes a fresh Testnet account, funds it from Friendbot, opens a Blend loan on Pool A (200 XLM in, 5 USDC out), checks the route, then moves the loan to Pool B in one transaction. Each step prints its transaction hash and a Stellar Expert link, so you can check every claim on chain. The secret key stays in memory and is never saved. If PriceGuard has fewer than two fresh feeds at that moment (RedStone and Chainlink update Testnet slowly), router v4 would refuse on purpose, so the demo says so and moves the loan with router v3, which checks Pool B against Reflector only. Judges and AI agents: see [AGENTS.md](./AGENTS.md).

**No install:** open the [live demo](https://swift-six-peach.vercel.app/), create a passkey wallet, then press **Get test XLM** and **Get test USDC**.

**The web app locally** (Node 22 or newer):

```bash
git clone https://github.com/Div1912/Switch.git
cd Switch
npm install
cp apps/web/.env.example apps/web/.env.local
npm run web        # http://localhost:3000
```

With no keys you can already connect Varial and borrow, repay, pay, move a loan and use credit lines. Optional server keys (Testnet, in `.env.local`, never `NEXT_PUBLIC_`):

| Variable | Enables |
|---|---|
| `SWITCH_RELAYER_SECRET` | Passkey wallets, private card spends and no-fee bridge mints (this funded account pays their fees) |
| `SPONSOR_SECRET_KEY` | Sponsored fees for loan moves |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Saved history and records (schema in [`supabase/schema.sql`](./supabase/schema.sql)) |
| `USDC_FAUCET_SECRET_KEY` | The "Get test USDC" button (issuer of the test USDC) |
| `GAIAN_API_KEY`, `GAIAN_API_SECRET` | Gaian sandbox QR reading and rates |
| `COINGECKO_API_KEY` | Token logos |
| `SEP24_ANCHOR_DOMAIN`, `CCTP_IRIS_API_URL` | A different anchor or Circle attestation service (both default to Testnet) |

**Test and build**

```bash
cargo test --workspace     # 71 contract tests on the real Blend V2 pool code, 3 of them property tests over 348 seeded random cases
npm test                   # 45 SDK and server tests
npm run cash               # read only: savings and cash on Mainnet now; add an address to check it
npm run scan               # read only Blend Mainnet scan, writes apps/web/public/mainnet-scan.json
npm run check:proofs       # every Testnet transaction cited here exists and matches its row (worked or reverted)
npm run verify:deployed    # downloads each deployed contract's WASM and compares it to contracts/wasm-hashes.json
npm run test:v4            # 11 private card, relayer and x402 tests
npm run test:zk            # 7 circuit and prover tests
npm run web:build
```

**CLI:** `npm run switch -- inspect <wallet>` (also `quote`, `compare`, `watch`, `history`). `npm run switch -- prices` shows the PriceGuard price and each feed behind it. `npm run switch -- moves` counts every loan move on Testnet from router events. `npm run switch -- keeper <wallet>` acts as a keeper for a wallet that turned on Automatic moves.

## Project layout

```
Switch/
├── contracts/
│   ├── seat-swap/                # SeatSwap.take: leave a pool or vault that has no cash (269 lines, 8 tests)
│   ├── switch-router/            # SwitchRouter.migrate (272 lines, 15 tests)
│   ├── flash-receiver/           # FlashReceiver.{prepare, exec_op} (99 lines)
│   ├── credit-pay-router/        # borrow and pay in one transaction (166 lines, 6 tests)
│   ├── delegated-credit-vault/   # capped credit lines (218 lines, 6 tests)
│   ├── private-credit-vault/     # zero-knowledge card spends (332 lines, 10 tests)
│   ├── streaming-credit-vault/   # salary that vests (289 lines, 4 tests)
│   ├── switch-names/             # name@switch IDs
│   ├── price-guard/              # median of Reflector, RedStone and Chainlink, no admin
│   ├── move-guard/               # policy signer: a keeper may move the loan when the owner's rule holds
│   ├── reflector-adapter/        # SEP-40 adapter over the Reflector feed
│   ├── mock-oracle/              # controllable prices for tests
│   └── blend-wasm/               # pinned Blend V2 pool WASM (contractimport!)
├── sdk/                          # @switch/sdk, shared by the web app and CLI
│   ├── positions  risk  rates  discover  guard  policy  history  tx
│   ├── seat  seat-demo  cash    # leaving an empty pool: offers, the demo, Mainnet cash
│   ├── credit  delegate  private  private-vault  streaming  names  statements
│   ├── swap  sep24  cctp         # Fund & Swap: exchange, anchor, bridge
│   └── zk  poseidon  memo  card  agent  critic  x402
├── apps/
│   ├── cli/                      # switch.ts and testnet.json (every Testnet ID)
│   └── web/                      # Next.js, React, plain useState
│       ├── app/
│       │   ├── page.tsx, login/, proof/
│       │   ├── app/              # signed-in app: Overview, borrow, repay, pay, switch,
│       │   │                     # fund, cards, private, activity, business, proof
│       │   └── api/              # sponsor, passkey, relay, x402, swap, sep24, cctp,
│       │                         # business, cashout, gaian, activity, data, faucet, v4
│       └── lib/                  # wallet, passkey, server helpers, shared UI
├── zk/                           # circuit, proving keys and scripts
├── packages/mcp-server/          # MCP server for AI agents: cards, x402, exit plans, guarded loan moves
├── scripts/                      # scripts that reproduce the Testnet proofs
├── supabase/schema.sql           # optional tables (row level security on)
├── tests/                        # node:test unit tests
├── assets/                       # logo and screenshots
└── .github/workflows/ci.yml      # contracts, type check, builds, tests
```

## Honest limitations

- **Testnet only and unaudited.** A contract holding real money needs an independent audit first.
- **Leaving needs a buyer.** SWITCH makes the offer safe to share; it cannot promise that somebody takes it, and in a panic buyers may want more than your limit. A pool that is Frozen, or at its deposit limit, refuses the buyer's deposit, so the swap stops too.
- **The buyer takes over the risk** of the pool or vault, and may have to wait before withdrawing. A vault's share price is what its operator reports.
- **Offers in an app's own wallet** need that app to ask its user for one more signature. The offer page takes Blend deposits only, and taking an offer needs a Varial wallet for now. Fee vaults and share vaults are tested against small stand ins, not on Testnet.
- **Loan moves** cover one debt and one collateral asset between one pair of pools. No partial moves or swaps.
- **Swaps** use the offers on Stellar's Testnet exchange, which are thin and partly posted by us, so the rate is far from the oracle price. The app shows the real rate and says so.
- **Bridging** was run live from Stellar to Base Sepolia. The other direction needs test ETH in a browser wallet and has not been run live yet.
- **Price check:** the router checks pool B's price against PriceGuard, which needs two of Reflector, RedStone and Chainlink to be fresh and within 1.5% of each other. RedStone and Chainlink write on price moves plus a daily heartbeat, so PriceGuard accepts their prices for up to 24 hours, and the router still needs the newest reading to be under 30 minutes old. The pools themselves still read Reflector alone through the adapter.
- **Zero-knowledge setup** was done by one person. Whoever kept its randomness could forge proofs, up to a vault's safety floor. Privacy is only as large as the number of cards in a vault.
- **Automatic moves:** MoveGuard, the keeper code and the relay rules are proven on Testnet with an Ed25519 signer standing in for the passkey (`scripts/move-guard-proof.ts`, and with `--mcp` through the MCP server). The in-app Turn on flow asks a real passkey to sign and was not run by an automated test. SWITCH's keeper runs when you press Run the keeper now and, from the main branch, every 15 minutes on a GitHub Actions schedule; GitHub may delay scheduled runs.
- **Passkey wallets are experimental.** A lost passkey means a lost wallet. Download your vault's view key: it is kept only in that browser.
- **Bank payouts are simulated.** A real deployment needs a licensed off-ramp partner.
- **Credit and card vaults:** the owner carries the liquidation risk. Chain events cover only about 7 days, so older items come from saved records or a pasted address.
- **Licences:** the proving tools `snarkjs` and `circomlib` are GPL-3.0.

<div align="center">

Built on Stellar with Blend V2 · Testnet · Unaudited

</div>
