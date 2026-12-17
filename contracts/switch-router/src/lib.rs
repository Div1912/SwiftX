#![no_std]
//! SwitchRouter: atomic Blend V2 loan migration A -> B in one tx, no upfront repay capital.
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, token, vec, Address, Env, Symbol,
};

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

/// Pinned at deploy (P0 = one debt/collateral pair).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub pool_a: Address,
    pub pool_b: Address,
    pub debt_asset: Address,
    pub coll_asset: Address,
    pub oracle: Address,
    pub receiver: Address,
    pub max_oracle_age: u64,
}

/// Must match flash_receiver::FlashCtx field-for-field.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FlashCtx {
    pub borrower: Address,
    pub debt_asset: Address,
    pub coll_asset: Address,
    pub repay: i128,
    pub withdraw: i128,
}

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

#[contractclient(name = "OracleClient")]
pub trait Sep40 {
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
}

#[contractclient(name = "ReceiverClient")]
pub trait Receiver {
    fn prepare(env: Env, ctx: FlashCtx);
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    BadPool = 1,
    BadAmount = 2,
    BadOracle = 3,
    SourceDebtLeft = 4,
    BalanceDelta = 5,
}

#[contractevent]
pub struct Migrated {
    #[topic]
    pub borrower: Address,
    pub repay: i128,
    pub withdraw: i128,
    pub deposit: i128,
}

const CONFIG: Symbol = soroban_sdk::symbol_short!("CONFIG");

#[contract]
pub struct SwitchRouter;

#[contractimpl]
impl SwitchRouter {
    pub fn __constructor(env: Env, config: Config) {
        if config.pool_a == config.pool_b {
            panic_with_error!(&env, Error::BadPool);
        }
        env.storage().instance().set(&CONFIG, &config);
    }

    pub fn migrate(env: Env, intent: MigrationIntent) {
        let i = intent;
        i.borrower.require_auth();
        let c: Config = env.storage().instance().get(&CONFIG).unwrap();
        if i.source_pool != c.pool_a || i.dest_pool != c.pool_b {
            panic_with_error!(&env, Error::BadPool);
        }
        if i.repay_cap <= 0 || i.withdraw_cap <= 0 || i.deposit <= 0 || i.deposit > i.withdraw_cap {
            panic_with_error!(&env, Error::BadAmount);
        }
        // Invariant 2: destination oracle fresh/valid for both assets before calling B.
        check_price(&env, &c, &c.debt_asset);
        check_price(&env, &c, &c.coll_asset);

        let debt = token::Client::new(&env, &c.debt_asset);
        let coll = token::Client::new(&env, &c.coll_asset);
        let before = balances(&env, &c, &debt, &coll);

        // B pulls S via transfer_from (allowance ends at 0). Expiry is bucketed so the signed arg matches sim.
        coll.approve(&i.borrower, &c.pool_b, &i.deposit, &((env.ledger().sequence() / 1000 + 2) * 1000));
        ReceiverClient::new(&env, &c.receiver).prepare(&FlashCtx {
            borrower: i.borrower.clone(),
            debt_asset: c.debt_asset.clone(),
            coll_asset: c.coll_asset.clone(),
            repay: i.repay_cap,
            withdraw: i.withdraw_cap,
        });
        let flash = blend_pool::FlashLoan {
            amount: i.repay_cap,
            asset: c.debt_asset.clone(),
            contract: c.receiver.clone(),
        };
        let supply = vec![
            &env,
            blend_pool::Request { address: c.coll_asset.clone(), amount: i.deposit, request_type: 2 }, // SupplyCollateral S
        ];
        blend_pool::Client::new(&env, &c.pool_b).flash_loan(&i.borrower, &flash, &supply);

        // Invariant 3: source debt fully gone, router + receiver token deltas zero per token.
        let pool_a = blend_pool::Client::new(&env, &c.pool_a);
        let idx = pool_a.get_reserve(&c.debt_asset).config.index;
        if pool_a.get_positions(&i.borrower).liabilities.get(idx).unwrap_or(0) != 0 {
            panic_with_error!(&env, Error::SourceDebtLeft);
        }
        if balances(&env, &c, &debt, &coll) != before {
            panic_with_error!(&env, Error::BalanceDelta);
        }
        Migrated {
            borrower: i.borrower,
            repay: i.repay_cap,
            withdraw: i.withdraw_cap,
            deposit: i.deposit,
        }
        .publish(&env);
    }
}

fn check_price(env: &Env, c: &Config, asset: &Address) {
    let p = OracleClient::new(env, &c.oracle)
        .lastprice(&Asset::Stellar(asset.clone()))
        .unwrap_or_else(|| panic_with_error!(env, Error::BadOracle));
    let now = env.ledger().timestamp();
    if p.price <= 0 || p.timestamp > now || now - p.timestamp > c.max_oracle_age {
        panic_with_error!(env, Error::BadOracle);
    }
}

fn balances(env: &Env, c: &Config, debt: &token::Client, coll: &token::Client) -> [i128; 4] {
    let me = env.current_contract_address();
    [debt.balance(&me), debt.balance(&c.receiver), coll.balance(&me), coll.balance(&c.receiver)]
}
