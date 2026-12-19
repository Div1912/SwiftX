# SWITCH V4 private spend (Gate 1: circuit, prover, Soroban bytes)

Testnet only, unaudited, single-contributor Groth16 setup. No contract is deployed for this yet.

| Path | What it is |
|---|---|
| `circuits/private_spend.circom` | BLS12-381 circuit: depth-8 active card tree, depth-16 spend state tree, 8 public inputs (`IC[9]`), 7,511 constraints |
| `circuits/poseidon.circom`, `poseidon_constants.circom` | Poseidon over the BLS12-381 scalar field (constants generated from `sdk/poseidon.ts`) |
| `build/` | committed `private_spend.wasm` + `.zkey`, `vkey.json`, Soroban-encoded `vk.soroban.json`, one sample proof |
| `soroban-check/` | runs those bytes on a soroban-sdk 25.3.2 host (its own workspace, not part of the contract tests) |

```
npm run test:zk                               # real proofs: valid, chained, tampered, over-limit, revoked
cargo test --manifest-path zk/soroban-check/Cargo.toml -- --nocapture
npm run zk:setup                              # new keys (needs circom 2.2.x, or CIRCOM=path); also rewrites build/
```

Re-running the setup makes new keys, so a deployed vault's verifying key would no longer match `build/`.

## Differences from the V4 PDF

- **Domain tags** (in the Poseidon capacity cell): active leaf 1, state leaf 2, first nullifier 3, spend nullifier 4.
  Without them, a card in slot 1 has `state leaf = Poseidon(secret, spent, salt, 1) = nullifier`, so publishing the
  nullifier would reveal which commitment was consumed. The hash inputs are otherwise the PDF's.
- **`state_index`** is a private input the PDF omits; a Merkle path needs the leaf's position.
- **Public inputs** are 8 (`IC[9]`). `vault_context_hash` = sha256(network_id | vault ScVal XDR | memo_hash |
  max_final_debt i128 BE), top byte cleared. `recipient_hash` = sha256(recipient ScVal XDR), top byte cleared.
- **Poseidon parameters** are Stellar's `soroban-poseidon` ones (8 full, 56 partial rounds).

## Gate 2: `contracts/private-credit-vault`

```
npm run zk:fixtures                                   # real proofs for the Rust tests (only if the keys change)
cargo test -p private-credit-vault                    # 10 tests, real Blend V2 WASM and real BLS12-381 proofs
stellar contract build
cargo test -p private-credit-vault --test bench -- --ignored --nocapture   # full zk_spend cost
```

- Public inputs `>= r` are rejected (`NonCanonicalInput`) before the nullifier lookup and the pairing check.
- Every commitment is stored on-chain (`get_leaf`), because RPC events are only kept for about 7 days.
- `tx_expiry` is not inside the proof; `min_ledger_bound` is what a relayer cannot move (`ledger <= bound`).
- A card secret moved to another slot gets a fresh first-spend nullifier, so its spent total restarts.
- Error codes: 1 InvalidProof, 2 StaleActiveRoot, 3 UnknownStateRoot, 4 NullifierSpent, 5 Expired, 6 TreeFull,
  7 BadRecipient, 8 BadOracle, 9 OracleDeviation, 10 StressHf, 11 DebtTooHigh, 12 Reconcile,
  13 NonCanonicalInput, 14 BadAmount, 15 BadConfig, 16 ContextMismatch.

Deployed on Testnet (`apps/cli/testnet.json`, key `private`; proofs in the root README). A confirmed `zk_spend`
there used 87.5M instructions and 8.1 MB of memory.

Measured locally with every contract as WASM (stand-in Reflector feed): `zk_spend` = 80.7M instructions of 400M,
21.1 MB memory of 41.9 MB, 7 entries written, 3,280 bytes written.
