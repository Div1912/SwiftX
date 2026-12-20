<div align="center">

<img width="120" alt="SWITCH logo" src="./assets/brand/logo.svg" />

# SWITCH

### Borrow once, then do everything with that credit: move it, pay with it, share it and run a business on it.

**SWITCH is a credit layer on top of Blend V2 on Stellar.** Lock XLM, borrow USDC, and use that credit to pay people and bank QRs, hand out spending cards (public or private with zero-knowledge proofs), let an AI agent buy data over x402, and run payroll from a spreadsheet. When another pool gets cheaper, move your whole loan there in one signature, with no cash to repay first.

**Don't have the right asset?** One screen lets you **swap** on Stellar's exchange, **buy** through a Stellar anchor, or **bridge USDC** to and from Base, Arbitrum and Ethereum with Circle, and you can **repay your loan with XLM**.

The rules that protect your money are enforced by Soroban smart contracts, not by the app.

[![CI](https://github.com/Div1912/SwiftX/actions/workflows/ci.yml/badge.svg)](https://github.com/Div1912/SwiftX/actions) &nbsp;•&nbsp; ![Network](https://img.shields.io/badge/Stellar-Testnet-orange) &nbsp;•&nbsp; ![Status](https://img.shields.io/badge/status-unaudited-red) &nbsp;•&nbsp; ![Contract tests](https://img.shields.io/badge/contract_tests-41-brightgreen) &nbsp;•&nbsp; ![Unit tests](https://img.shields.io/badge/unit_tests-40-brightgreen)

### 🔗 [Live demo: swift-six-peach.vercel.app](https://swift-six-peach.vercel.app/)

<a href="https://swift-six-peach.vercel.app/"><img width="900" alt="SWITCH landing page" src="./assets/screenshots/01-landing.jpg" /></a>

[The problem](#the-problem) · [What you can do](#what-you-can-do) · [How it works](#how-it-works) · [Stellar tools](#stellar-tools-used) · [Contracts](#smart-contracts) · [Proof](#proof-on-testnet) · [Run it](#run-it)

</div>

> **Testnet only, unaudited.** Do not use real funds.

---

## The problem

Borrowing on Stellar is easy to start and hard to live with. A Blend loan sits in one pool, and doing anything with it takes spare cash, several transactions, or handing over your keys.

| If you are | Today you have to |
|---|---|
| Paying more interest than another pool charges | Find cash for the **whole debt**, repay, withdraw, deposit and borrow again |
| Holding XLM but need to pay in USDC | Sell your XLM, or borrow first and send later |
| Owing USDC but holding XLM, or USDC on another chain | Find an exchange or a bridge, move the money yourself, then come back to repay |
| A parent or team lead whose people need to spend | Send money up front, or share a key with no limit and no way to take it back |
| A company that wants cards but not public budgets | Accept that every limit and balance is visible on chain |
| Running payroll | Type each wallet and amount, one payment at a time |
| New to crypto | Install an extension, store a seed phrase and copy 56-character addresses |

Pool risk is real too: in February 2026 a manipulated price drained more than $10 million from one Blend V2 pool ([BlockSec](https://blocksec.com/blog/yieldblox-dao-incident-on-stellar-oracle-misconfiguration-enabled-a-10m-drain)). SWITCH cannot undo such a loss. It warns a borrower and lets them move while a verified way out still exists.

## What you can do

### 1. Move an expensive loan in one signature
Your pool charges more than another one. SWITCH compares the pools, checks the new one, and moves your debt and collateral together. The new pool lends the repayment as a flash loan, so you need **no cash up front**. If any check fails, nothing moves.

<img width="820" alt="Compare pools and move a loan" src="./assets/screenshots/06-switch-compare.jpg" />

### 2. Borrow, pay and repay without selling your XLM
Supply XLM and borrow USDC within a limit that still holds after a 20% price drop. When you pay, your wallet cash is used first and any shortfall is borrowed **in the same transaction**. Repay shows exactly how much brings you back to the health you want. A risk monitor watches both pools while the app is open.

| <img alt="Overview with wallet and loan" src="./assets/screenshots/02-overview.jpg" /> | <img alt="Repay" src="./assets/screenshots/04-repay.jpg" /> |
|---|---|

### 3. Pay anyone: an ID, an address or a bank QR
Type `name@switch` or part of a name, scan a QR, or cash out to INR. Fund it from your wallet and credit, a shared card, a private card or your salary. The blockchain part is real; **the bank leg is simulated** on Testnet.

<img width="820" alt="Pay hub" src="./assets/screenshots/05-pay.jpg" />

### 4. Give someone a spending limit
Issue a capped, expiring USDC line to a family member, teammate or bot. They pay with one signature and own no collateral and no USDC. You see every spend and can cancel at any time.

| <img alt="Issuer view of a credit line" src="./assets/screenshots/07-credit-lines-issuer.jpg" /> | <img alt="Spender view of a credit line" src="./assets/screenshots/09-credit-line-spender.jpg" /> |
|---|---|

### 5. Private cards for your team or your AI agent
**Any user can create their own card vault** from the app, deposit XLM and issue cards. A payment is a zero-knowledge proof: the merchant and amount are public, but **the card, its limit and its balance stay hidden**. The holder needs no XLM.

- **AI agents:** an MCP server gives an agent one card file. It buys data over **x402** (HTTP 402) after a policy check.
- **Accounting:** each payment carries an encrypted invoice note. Share a read-only auditor link, or export CSV and PDF.

<img width="820" alt="Private cards" src="./assets/screenshots/13-private-cards.jpg" />

### 6. Run your company's money
- **Payroll from a file:** upload CSV or Excel, the rows fill themselves, and `G…` wallets are paid together **in one signature** (up to 100 at a time) from your USDC.
- **Salary streams:** pay that vests ledger by ledger against the company's credit. Nothing is borrowed until the employee draws. You can freeze or revoke a stream.
- **Vendors and invoices:** pay only approved vendors, after a rule check.
- **One statement:** payments, borrowing, interest, repayments and on-chain proof, as PDF, QuickBooks CSV, Tally CSV or an auditor link.

| <img alt="Business treasury overview" src="./assets/screenshots/14-business.jpg" /> | <img alt="Payroll from a file" src="./assets/screenshots/15-payroll.jpg" /> |
|---|---|

### 7. Get the asset you need: swap, buy or bridge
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

### 8. Start without a wallet
Create a **passkey** wallet with Face ID, fingerprint or Windows Hello. There is no seed phrase, the app pays the network fee, and you get a `name@switch` ID. [Varial](https://www.freighter.app/) (formerly Freighter) works too.

---

## How it works

Moving a loan is one transaction that you sign once:

```
SwitchRouter.migrate
  └─ Pool B flash loan (borrow the repayment, supply your collateral)
       └─ FlashReceiver: repay Pool A and withdraw your collateral
  └─ Router checks: old debt is 0, nothing left behind, health is above your minimum
```

```mermaid
graph LR
    U["Web app · CLI · AI agent"] --> SDK["@switch/sdk"]
    U --> S["Server routes<br/>fee sponsor · ZK relayer · x402"]
    SDK --> C["SWITCH contracts"]
    S --> C
    C --> B["Blend V2 pools"]
    U --> F["Fund & Swap<br/>Stellar exchange · anchor · Circle CCTP"]
    F -->|repay| B
    O["Reflector oracle"] --> B
    O --> C
```

**What keeps your money safe**

- You sign the exact pools, amounts, expiry and limits. The approval is for the exact amount and ends at zero.
- A move reverts unless the new pool's price is fresh and near a reference price, the old debt is fully cleared and your health limit holds.
- Every card and credit line spend is checked on chain against its limit, expiry, price and a stressed health factor.
- The fee sponsor and relayer only pay fees. They cannot move your money.
- Amounts are integers everywhere. A transaction is never shown as done until the chain confirms it.

## Stellar tools used

| Tool | Used for |
|---|---|
| **Soroban** smart contracts and authorization | Every money rule; one signature covering nested calls |
| **Blend V2**, including `flash_loan` | Lending, borrowing and moving a loan without cash |
| **Reflector** oracle (SEP-40 adapter) | Testnet prices and health checks |
| **BLS12-381 and Poseidon** host functions | Verifying zero-knowledge proofs on chain |
| **Passkey smart wallets** (Passkey Kit) | Sign-in with no seed phrase |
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

All on **Stellar Testnet**. Click an address to open it on Stellar Expert.

| Contract | What it does | Address |
|---|---|---|
| [**SwitchRouter**](./contracts/switch-router) | Moves a whole loan between pools | [`CBRUXKXW…APEK`](https://stellar.expert/explorer/testnet/contract/CBRUXKXWKQR445IZ3VIB5CUYLXCB5RJPGNLCZAP7I5AT5D7EJVKFAPEK) |
| [**FlashReceiver**](./contracts/flash-receiver) | Takes the flash loan and repays the old pool | [`CA2T2455…ZTMH`](https://stellar.expert/explorer/testnet/contract/CA2T2455RO3MUZYTSU24YIPCZFMSYGIAWGNJZEN3G7QIHDOYHZOUZTMH) |
| [**CreditPayRouter**](./contracts/credit-pay-router) | Pays and borrows the shortfall together | [Pool A `CD2PGO7T…5ESK`](https://stellar.expert/explorer/testnet/contract/CD2PGO7TIWE7M4MP2FWBZFJVRIXUISIZ5DYUQPUDPNJOQKUKBRQY5ESK) · [Pool B `CBL347D4…7RMM`](https://stellar.expert/explorer/testnet/contract/CBL347D44AGW5JMO2WAKH7DYUQX7GU4LD6CK7P7SXU5ZLQ2Y3KTP7RMM) |
| [**DelegatedCreditVault**](./contracts/delegated-credit-vault) | Capped credit lines, one vault per owner | [Demo `CDN4J6JA…54KE`](https://stellar.expert/explorer/testnet/contract/CDN4J6JAIT4MYBMBGFAJNXRHDIBTMTXPQBFSAJY6DIEJNVL6MBU354KE) |
| [**PrivateCreditVault**](./contracts/private-credit-vault) | Zero-knowledge card spends, one vault per owner | [Demo `CAJQSMKH…BCDN`](https://stellar.expert/explorer/testnet/contract/CAJQSMKHQFC6LKUW6DEN34DFOIRQ5LJBJIENYOC5MRVMQAZFOYMWBCDN) |
| [**StreamingCreditVault**](./contracts/streaming-credit-vault) | Salary that vests ledger by ledger | [Demo `CAKXTF3P…GZ6X`](https://stellar.expert/explorer/testnet/contract/CAKXTF3PEVCCHAGBKRYBH2BPGL7GYTMWN5IS2CAIC3BUAMBLWALXGZ6X) |
| [**SwitchNames**](./contracts/switch-names) | `name@switch` IDs | [`CALAIPPG…PYDQ`](https://stellar.expert/explorer/testnet/contract/CALAIPPGZN6NIYVVUI564IEU56J2BDVMSHN3KGCGNQ6OOS2LENS5PYDQ) |
| [**ReflectorAdapter**](./contracts/reflector-adapter) | Reflector prices in the form Blend reads | [`CAX2QB43…QE4C`](https://stellar.expert/explorer/testnet/contract/CAX2QB43UZDQVNDLDGK4J2JR6X4FVNS4DZQOI5A2E5RK53DP3OLXQE4C) |
| [**MockOracle**](./contracts/mock-oracle) | Controllable prices for tests | [`CCKOV2W2…NEWC`](https://stellar.expert/explorer/testnet/contract/CCKOV2W2MK7LTUHZXTIYKLN2V22C7V45YQ5HHBRJLGFAHHXVSRMUNEWC) |

The router moves loans from [Pool A](https://stellar.expert/explorer/testnet/contract/CABLICNPMG2NVW5THEIZX7UJA7XGOV77BEBQC3PHDUKI3O2CA2W2HRES) to [Pool B](https://stellar.expert/explorer/testnet/contract/CBZVZOFB5UQ6V4SOAQYSKR27WYKA25JDBLJVY43CVYY47MDGALLDRAPU) (XLM collateral, test USDC debt). Every ID is in [`apps/cli/testnet.json`](./apps/cli/testnet.json).

## Proof on Testnet

| What happened | Transaction |
|---|---|
| Loan moved from pool A to B, signed in the browser | [`bded7be0…35a9`](https://stellar.expert/explorer/testnet/tx/bded7be07ff5140a27ff6420bf5afca1e509e5108b8dfbada867f0946d9135a9) |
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

All successes and on-purpose failures: [**PROOFS.md**](./PROOFS.md) and the [proof page](https://swift-six-peach.vercel.app/proof) in the app.

## Run it

**No install:** open the [live demo](https://swift-six-peach.vercel.app/), create a passkey wallet, then press **Get test XLM** and **Get test USDC**.

**Locally** (Node 22 or newer):

```bash
git clone https://github.com/Div1912/SwiftX.git
cd SwiftX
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
cargo test --workspace     # 41 contract tests on the real Blend V2 pool code
npm test                   # 22 SDK and server tests
npm run test:v4            # 11 private card, relayer and x402 tests
npm run test:zk            # 7 circuit and prover tests
npm run web:build
```

**CLI:** `npm run switch -- inspect <wallet>` (also `quote`, `compare`, `watch`, `history`).

## Project layout

```
contracts/   Soroban contracts (Rust) and their tests
sdk/         @switch/sdk, shared by the web app and CLI (sdk/README.md)
apps/web/    Next.js app
apps/cli/    CLI and the Testnet IDs (testnet.json)
zk/          Circuit and proving keys (zk/README.md)
packages/    MCP server for AI agents (packages/mcp-server/README.md)
scripts/     Scripts that reproduce the Testnet proofs
```

## Honest limitations

- **Testnet only and unaudited.** A contract holding real money needs an independent audit first.
- **Loan moves** cover one debt and one collateral asset between one pair of pools. No partial moves or swaps.
- **Swaps** use the offers on Stellar's Testnet exchange, which are thin and partly posted by us, so the rate is far from the oracle price. The app shows the real rate and says so.
- **Bridging** was run live from Stellar to Base Sepolia. The other direction needs test ETH in a browser wallet and has not been run live yet.
- **Price check on Testnet is weak:** the reference oracle is the same Reflector feed the pools use. The check itself is covered by contract tests; mainnet needs a second feed.
- **Zero-knowledge setup** was done by one person. Whoever kept its randomness could forge proofs, up to a vault's safety floor. Privacy is only as large as the number of cards in a vault.
- **Passkey wallets are experimental.** A lost passkey means a lost wallet. Download your vault's view key: it is kept only in that browser.
- **Bank payouts are simulated.** A real deployment needs a licensed off-ramp partner.
- **Credit and card vaults:** the owner carries the liquidation risk. Chain events cover only about 7 days, so older items come from saved records or a pasted address.
- **Licences:** the proving tools `snarkjs` and `circomlib` are GPL-3.0.

<div align="center">

Built on Stellar with Blend V2 · Testnet · Unaudited

</div>
