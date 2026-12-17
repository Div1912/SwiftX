# Passkey wallet migration: Testnet Experimental (Unaudited Passkey Kit)

A standalone proof, not part of the web app. A passkey smart wallet (a C-address) opens **its own** Blend
position and migrates it from pool A2 to pool B2 through the unchanged SwitchRouter. It does not move a Freighter
(G-address) loan.

- Passkey Kit 0.20.1 is unaudited and needs `@stellar/stellar-sdk` 16, so it has its own `package.json`, separate
  from the repo's SDK 17.
- The passkey is created by a **virtual WebAuthn authenticator** in headless Edge (Playwright + CDP). No real
  device is involved.
- A funded Testnet G account (`sw-passkey-payer` in the stellar CLI keystore) is the tx source and pays all fees.
  The wallet only signs its own auth entries. The key is read from the CLI and never printed.

Run (Windows, Edge installed, `stellar` CLI at D:\tools\stellar):

```
npm install
npm run build
npm start
```

Steps:
1. Create the passkey.
2. Deploy the wallet with the canonical wasm `97ce0478…764e`.
3. Verify and connect it.
4. Fund it with 3500 XLM.
5. The wallet supplies 3000 XLM and borrows 100 USDC on A2.
6. `switch quote` builds the intent, and the wallet migrates it to B2.
