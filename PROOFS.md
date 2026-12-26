# SWITCH: Testnet proofs

Every row is a real Stellar Testnet transaction; open any hash on Stellar Expert. Failures were sent on purpose, so each guard has a real failed transaction you can inspect. The short list is in the [README](./README.md#proof-on-testnet).

## Own card vaults and payroll

| What | Transaction |
|---|---|
| Three salaries paid from a payroll file in one signature (3 payments in one transaction) | [`3958f190…beac3`](https://stellar.expert/explorer/testnet/tx/3958f190537461b4fb54f14346523293aac35f52691aa47bca1a1a29a60beac3) |
| Gasless private spend from a vault a new user created in the app | [`6e8869c3…5149`](https://stellar.expert/explorer/testnet/tx/6e8869c33e28bf4e05efd223da0dfeef761520d680ecd616f38858e7f88f5149) |
| x402 agent payment from the same vault | [`0adb97ee…425b`](https://stellar.expert/explorer/testnet/tx/0adb97eedc3ece14eba94cd80adea2c272530aeb459d4d97c2f107a99638425b) |
| Card vault created by a new passkey wallet, fee paid by the app | [`e44481c2…b54f`](https://stellar.expert/explorer/testnet/tx/e44481c2b83c116f996969440ee9248cbdc565432fe465a051cf795e7265b54f) |

## Moving a loan

### Automatic moves (MoveGuard)

MoveGuard [`CBJ4FKBG…BWOW`](https://stellar.expert/explorer/testnet/contract/CBJ4FKBGAMUMJXTG5PIGAPO2ZPU7FLM5LYS6M3ERNOPPK727QZ7EBWOW). A second keeper try right after the move was refused in simulation with MoveGuard error 7 (Cooldown), so it never reached the chain. Rerun everything with `npx tsx scripts/move-guard-proof.ts`.

| What | Transaction |
|---|---|
| MoveGuard deployed (route pinned to router v4, pools A and B) | [`8523bab5…391a`](https://stellar.expert/explorer/testnet/tx/8523bab5b60282cec52d289ff6178435f3b10510d5ec6252300ddae6e2e5391a) |
| Owner's smart wallet (Passkey Kit wallet code) opened a loan on pool A | [`a6598905…8f75`](https://stellar.expert/explorer/testnet/tx/a6598905e57ca4b75dfb88a27f539ab4562ea3ebfe9c324d49976c327d598f75) |
| Owner added MoveGuard as a policy signer, limited to the router, both pools and XLM | [`1ad83168…adbf`](https://stellar.expert/explorer/testnet/tx/1ad831680f3f47006e22238cffee9aac0b4b5f8109804cb3d57e7423ce55adbf) |
| Owner set the rule: move when health on A is below 5.0, at least 1.1 after, once a day | [`d2773aba…9405`](https://stellar.expert/explorer/testnet/tx/d2773abac165d4450be7161ec5db1c9e0be707d554783d47ded436ca793c9405) |
| A keeper sent SwitchRouter.migrate with only a Policy signature; the whole loan moved to pool B | [`fd14fd8f…bdbc`](https://stellar.expert/explorer/testnet/tx/fd14fd8f37b60886d5e6f906582de25db5e28135f24a7d36bf01db0c7f57bdbc) |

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

## Borrow, pay and repay (the first row signed in the browser with Freighter, the rest with a stellar-cli test key via `scripts/credit-proof.ts`)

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

## Credit lines (signed with stellar-cli test keys via `scripts/delegate-proof.ts`)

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

## Private cards and x402 (`scripts/v4-zk-proof.ts`, spends sent through `/api/relay`)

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

## Salary streams, payouts and invoices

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

## Swaps and repaying with another asset

| What | Transaction |
|---|---|
| Real offers posted on Stellar's exchange by the market-maker account | [`9d5843c7…2a08`](https://stellar.expert/explorer/testnet/tx/9d5843c70bd83dc7ff1ed401ca478ca64b99201068f858bbfb1e540efecd2a08) |
| Swap of XLM to Circle USDC, trustline added in the same signature | [`4c65eff1…3841`](https://stellar.expert/explorer/testnet/tx/4c65eff142e696e3cf2088b6e0d14a7377d22ff26c4f3110cd213754d7d73841) |
| Repay with XLM, step 1: XLM swapped into exactly 5 USDC | [`af358f4c…133c`](https://stellar.expert/explorer/testnet/tx/af358f4c9eceb2da41ddf9149b52ba625a2d70fab5fb5b43125385f74597133c) |
| Repay with XLM, step 2: Blend Pool A loan repaid | [`1ee8b69d…27e0`](https://stellar.expert/explorer/testnet/tx/1ee8b69da4553a436e875be05ed4b3f8d1b533216bb62d2a72e684c42cef27e0) |
| Repay with Circle USDC, step 1: swapped into exactly 3 USDC | [`d199960d…4782`](https://stellar.expert/explorer/testnet/tx/d199960de543574a6de81d0b4e56d440d34b18ba148f4005c0813cc8f5764782) |
| Repay with Circle USDC, step 2: Blend Pool A loan repaid | [`f1b4b9ef…797e`](https://stellar.expert/explorer/testnet/tx/f1b4b9efe399e2be22c974d8934d4d231d9f3314dcb2c012cbc279838b41797e) |

## Buying through a Stellar anchor (SEP-10 and SEP-24, testanchor.stellar.org)

| What | Transaction |
|---|---|
| Wallet signed in to the anchor, deposited on its page, 1.8 XLM arrived | [`708f0072…890c`](https://stellar.expert/explorer/testnet/tx/708f007200544f2d903c49d991c9b529b3f5a448471062e0042b013f9d6e890c) |
| Same for the anchor's SRT token, after adding the trustline in the app | [`1ed7db50…34de`](https://stellar.expert/explorer/testnet/tx/1ed7db50f981e0ff66b8a277a6aa843e5deacc9ed1afc42f50a85eafcb7534de) |

## Bridging USDC with Circle CCTP V2 (Stellar domain 27)

| What | Transaction |
|---|---|
| Stellar to Base Sepolia, 1 USDC: approve (Stellar) | [`ab4be7c5…d7e7`](https://stellar.expert/explorer/testnet/tx/ab4be7c5dacd3ae1202dcae41083d0af14aa845ceac5bb83fd4f8be47a4ed7e7) |
| Burn on Stellar, asking Circle to deliver it | [`1f9b88cd…6827`](https://stellar.expert/explorer/testnet/tx/1f9b88cd34bd5c00d8fc9c1b7c25fc638f05623bd1d7b38d93d589bf62086827) |
| Minted on Base Sepolia by Circle's forwarding service | [`0x4b4bfa34…32e9`](https://sepolia.basescan.org/tx/0x4b4bfa34311906eada0e5fb9bd67500ede97caf58086c4c22b97ebd844a132e9) |
| Same route from the app's Bridge tab: burn | [`968bec52…b5f1`](https://stellar.expert/explorer/testnet/tx/968bec525b69d60634c53aaa0317782795f49152f4eb10b2e626f897d6a3b5f1) |
| Same route from the app's Bridge tab: mint on Base Sepolia | [`0xfc515221…7509`](https://sepolia.basescan.org/tx/0xfc515221ec5618a9d6ddc0a7f65e42efbbd2db76a8b1a0e0cbf5b3a44a727509) |

The relayer route (`/api/cctp/relay-mint`) was also tried against live Testnet with bad input. It refused a burn for another chain, a message that is not a CCTP burn, a transfer that was already minted, and a real message with a forged recipient (rejected in simulation). Nothing was sent in those cases.

Not yet run live: the direction from an EVM chain to Stellar, which needs test ETH and a browser wallet. The approve and `depositForBurnWithHook` calls the app builds were simulated successfully against the Base Sepolia contracts.

Contract addresses come from [Circle's documentation](https://developers.circle.com/cctp/references/stellar-contracts) and are pinned in [`apps/cli/testnet.json`](./apps/cli/testnet.json).
