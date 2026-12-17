#![no_std]
//! SwitchRouter: atomic Blend V2 loan migration A -> B. Phase 0 skeleton, no logic yet.
use soroban_sdk::{contract, contractimpl, contracttype, Address, Env};

/// Pinned Blend V2 pool interface (release v2.0.0, same code as ref commit 0bf9b74).
pub mod blend_pool {
    soroban_sdk::contractimport!(
        file = "../blend-wasm/pool_v2.0.0.wasm",
        sha256 = "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e"
    );
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MigrationIntent {
    pub borrower: Address,
    pub source_pool: Address,
    pub dest_pool: Address,
    pub repay_cap: i128,
    pub withdraw_cap: i128,
    pub deposit: i128,
}

#[contract]
pub struct SwitchRouter;

#[contractimpl]
impl SwitchRouter {
    /// Phase 1 fills this in (see CLAUDE.md "Core execution").
    pub fn migrate(_env: Env, _intent: MigrationIntent) {}
}
