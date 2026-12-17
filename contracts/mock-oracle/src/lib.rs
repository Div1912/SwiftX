#![no_std]
//! Testnet-only SEP-40 mock oracle (admin sets prices). Not part of the product; Phase 2 helper.
use soroban_sdk::{contract, contractimpl, contracttype, Address, Env, Symbol};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

const ADMIN: Symbol = soroban_sdk::symbol_short!("ADMIN");

#[contract]
pub struct MockOracle;

#[contractimpl]
impl MockOracle {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&ADMIN, &admin);
    }

    /// Sets price (7 decimals) for a Stellar asset, stamped with the current ledger time.
    pub fn set_price(env: Env, asset: Address, price: i128) {
        let admin: Address = env.storage().instance().get(&ADMIN).unwrap();
        admin.require_auth();
        let data = PriceData { price, timestamp: env.ledger().timestamp() };
        env.storage().persistent().set(&asset, &data);
    }

    pub fn decimals(_env: Env) -> u32 {
        7
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        match asset {
            Asset::Stellar(a) => env.storage().persistent().get(&a),
            Asset::Other(_) => None,
        }
    }
}
