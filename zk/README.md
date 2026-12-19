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

## Gate 2 must do

- Reject any public input `>= r` before using it: the host reduces it, so `nullifier + r` verifies too
  (`soroban-check` proves this).
- Keep spend-tree leaves readable on-chain or in an indexer: RPC events are only kept for about 7 days.
- Note `tx_expiry` is not inside the proof; `min_ledger_bound` is what a relayer cannot move.
- A card secret moved to another slot gets a fresh first-spend nullifier, so its spent total restarts.

Budget reading (host functions only): verify 52.2M + one tree append 23.0M instructions; Testnet allows 400M per tx.
