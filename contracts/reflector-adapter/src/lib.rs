#![no_std]
//! SEP-40 view of the real Reflector oracle for our Testnet tokens.
//! Reflector's CEX feed prices symbols (`Other("XLM")`, USD base, 14 decimals); Blend pools and the
//! router ask for `Stellar(token)`. This maps token -> symbol and rescales to 7 decimals. No price storage.
use soroban_sdk::{contract, contractclient, contractimpl, contracttype, Address, Env, Symbol};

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

#[contractclient(name = "ReflectorClient")]
pub trait Reflector {
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    fn decimals(env: Env) -> u32;
}

#[contracttype]
enum Key {
    Admin,
    Reflector,
    Symbol(Address),
}

const DECIMALS: u32 = 7;

#[contract]
pub struct ReflectorAdapter;

#[contractimpl]
impl ReflectorAdapter {
    pub fn __constructor(env: Env, admin: Address, reflector: Address) {
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage().instance().set(&Key::Reflector, &reflector);
    }

    /// Admin maps a token contract to the Reflector symbol that prices it.
    pub fn set_symbol(env: Env, token: Address, symbol: Symbol) {
        env.storage().instance().get::<_, Address>(&Key::Admin).unwrap().require_auth();
        env.storage().instance().set(&Key::Symbol(token), &symbol);
    }

    pub fn decimals(_env: Env) -> u32 {
        DECIMALS
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        let symbol = match asset {
            Asset::Stellar(token) => env.storage().instance().get::<_, Symbol>(&Key::Symbol(token))?,
            Asset::Other(s) => s,
        };
        let r = ReflectorClient::new(&env, &env.storage().instance().get(&Key::Reflector).unwrap());
        let p = r.lastprice(&Asset::Other(symbol))?;
        let d = r.decimals();
        let price = if d >= DECIMALS { p.price / 10i128.pow(d - DECIMALS) } else { p.price * 10i128.pow(DECIMALS - d) };
        Some(PriceData { price, timestamp: p.timestamp })
    }
}
