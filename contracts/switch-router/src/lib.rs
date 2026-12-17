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
    pub repay_cap: i128,     // R: flash amount = max new debt on B
    pub withdraw_cap: i128,  // W: collateral out of A
    pub deposit: i128,       // S: collateral into B, S <= W
    pub expiry_ledger: u32,  // revert after this ledger
    pub min_hf: i128,        // user floor for B health factor after (7 decimals)
    pub max_dest_debt: i128, // user cap for total debt-asset liability on B after
}

/// Pinned at deploy (one debt/collateral pair).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub pool_a: Address,
    pub pool_b: Address,
    pub debt_asset: Address,
    pub coll_asset: Address,
    pub ref_oracle: Address, // independent SEP-40 oracle used to verify B's oracle
    pub receiver: Address,
    pub max_oracle_age: u64,
    pub max_deviation_bps: i128,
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
    fn decimals(env: Env) -> u32;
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
    Expired = 6,
    HfTooLow = 7,
    DestDebtTooHigh = 8,
    OracleDeviation = 9,
    Reconcile = 10,
}

#[contractevent]
pub struct Migrated {
    #[topic]
    pub borrower: Address,
    pub repay: i128,
    pub withdraw: i128,
    pub deposit: i128,
    pub dest_debt: i128,
    pub dest_hf: i128,
    pub source_dev_bps: i128, // A's oracle vs ref oracle, max over both assets; -1 = A oracle unavailable/stale
}

const CONFIG: Symbol = soroban_sdk::symbol_short!("CONFIG");
const SCALAR_7: i128 = 1_0000000;
const SCALAR_12: i128 = 1_000_000_000_000;
const BLEND_MIN_HF: i128 = 1_0000100;
const DUST: i128 = 10; // rounding tolerance (stroops) for b-token <-> underlying conversions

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
        if i.repay_cap <= 0 || i.withdraw_cap <= 0 || i.deposit <= 0 || i.deposit > i.withdraw_cap || i.max_dest_debt <= 0 {
            panic_with_error!(&env, Error::BadAmount);
        }
        if env.ledger().sequence() > i.expiry_ledger {
            panic_with_error!(&env, Error::Expired);
        }
        let pa = blend_pool::Client::new(&env, &c.pool_a);
        let pb = blend_pool::Client::new(&env, &c.pool_b);
        let (oracle_a, oracle_b) = (pa.get_config().oracle, pb.get_config().oracle);

        // Invariant 2: B's oracle fresh/valid AND within max deviation of the independent oracle.
        // Source oracle deviation is detected and reported, never blocking (an evacuation must still work).
        let mut source_dev_bps: i128 = -1;
        for asset in [&c.debt_asset, &c.coll_asset] {
            let b = fresh_price(&env, &c, &oracle_b, asset).unwrap_or_else(|| panic_with_error!(&env, Error::BadOracle));
            let r = fresh_price(&env, &c, &c.ref_oracle, asset).unwrap_or_else(|| panic_with_error!(&env, Error::BadOracle));
            if deviation_bps(b, r) > c.max_deviation_bps {
                panic_with_error!(&env, Error::OracleDeviation);
            }
            if let Some(a) = fresh_price(&env, &c, &oracle_a, asset) {
                source_dev_bps = source_dev_bps.max(deviation_bps(a, r));
            }
        }

        let debt = token::Client::new(&env, &c.debt_asset);
        let coll = token::Client::new(&env, &c.coll_asset);
        let before = balances(&env, &c, &debt, &coll);
        let a_coll0 = position(&pa, &i.borrower, &c.coll_asset, false);
        let b_coll0 = position(&pb, &i.borrower, &c.coll_asset, false);
        let wallet_coll0 = coll.balance(&i.borrower);

        // B pulls S via transfer_from (allowance ends at 0). Expiry is bucketed so the signed arg matches sim.
        coll.approve(&i.borrower, &c.pool_b, &i.deposit, &((env.ledger().sequence() / 1000 + 2) * 1000));
        ReceiverClient::new(&env, &c.receiver).prepare(&FlashCtx {
            borrower: i.borrower.clone(),
            debt_asset: c.debt_asset.clone(),
            coll_asset: c.coll_asset.clone(),
            repay: i.repay_cap,
            withdraw: i.withdraw_cap,
        });
        let flash = blend_pool::FlashLoan { amount: i.repay_cap, asset: c.debt_asset.clone(), contract: c.receiver.clone() };
        let supply = vec![
            &env,
            blend_pool::Request { address: c.coll_asset.clone(), amount: i.deposit, request_type: 2 }, // SupplyCollateral S
        ];
        pb.flash_loan(&i.borrower, &flash, &supply);

        // Invariant 3 + reconciliation.
        if position(&pa, &i.borrower, &c.debt_asset, true) != 0 {
            panic_with_error!(&env, Error::SourceDebtLeft);
        }
        if balances(&env, &c, &debt, &coll) != before {
            panic_with_error!(&env, Error::BalanceDelta);
        }
        let a_out = a_coll0 - position(&pa, &i.borrower, &c.coll_asset, false);
        let b_in = position(&pb, &i.borrower, &c.coll_asset, false) - b_coll0;
        let wallet_in = coll.balance(&i.borrower) - wallet_coll0;
        // A released at least min(W, held); B received S; nothing lost: wallet + B gain covers A release.
        if a_out + DUST < i.withdraw_cap.min(a_coll0) || b_in + DUST < i.deposit || wallet_in < 0 || wallet_in + b_in + DUST < a_out {
            panic_with_error!(&env, Error::Reconcile);
        }
        let dest_debt = position(&pb, &i.borrower, &c.debt_asset, true);
        if dest_debt > i.max_dest_debt {
            panic_with_error!(&env, Error::DestDebtTooHigh);
        }
        let dest_hf = health(&env, &c, &pb, &oracle_b, &i.borrower);
        if dest_hf < i.min_hf.max(BLEND_MIN_HF) {
            panic_with_error!(&env, Error::HfTooLow);
        }
        Migrated {
            borrower: i.borrower,
            repay: i.repay_cap,
            withdraw: i.withdraw_cap,
            deposit: i.deposit,
            dest_debt,
            dest_hf,
            source_dev_bps,
        }
        .publish(&env);
    }
}

/// Fresh price as (price, oracle decimals), or None if missing, non-positive, future or too old.
/// A trapping oracle also yields None (callers decide whether that blocks).
fn fresh_price(env: &Env, c: &Config, oracle: &Address, asset: &Address) -> Option<(i128, u32)> {
    let o = OracleClient::new(env, oracle);
    let p = o.try_lastprice(&Asset::Stellar(asset.clone())).ok()?.ok()??;
    let d = o.try_decimals().ok()?.ok()?;
    let now = env.ledger().timestamp();
    (p.price > 0 && p.timestamp <= now && now - p.timestamp <= c.max_oracle_age).then_some((p.price, d))
}

/// |x - y| / y in basis points, after normalizing oracle decimals.
fn deviation_bps(x: (i128, u32), y: (i128, u32)) -> i128 {
    let xn = x.0 * 10i128.pow(y.1);
    let yn = y.0 * 10i128.pow(x.1);
    (xn - yn).abs() * 10_000 / yn
}

/// Underlying amount of `asset` the user holds on `pool`: liability (rounded up) or collateral (rounded down).
fn position(pool: &blend_pool::Client, who: &Address, asset: &Address, liability: bool) -> i128 {
    let r = pool.get_reserve(asset);
    let p = pool.get_positions(who);
    if liability {
        let d = p.liabilities.get(r.config.index).unwrap_or(0);
        (d * r.data.d_rate + SCALAR_12 - 1) / SCALAR_12
    } else {
        p.collateral.get(r.config.index).unwrap_or(0) * r.data.b_rate / SCALAR_12
    }
}

/// Blend-style health factor (7 decimals) over every collateral and liability the user holds on `pool`.
fn health(env: &Env, c: &Config, pool: &blend_pool::Client, oracle: &Address, who: &Address) -> i128 {
    let list = pool.get_reserve_list();
    let pos = pool.get_positions(who);
    let value = |idx: u32, amount: i128, liability: bool| -> i128 {
        let r = pool.get_reserve(&list.get(idx).unwrap());
        let (price, _) = fresh_price(env, c, oracle, &r.asset).unwrap_or_else(|| panic_with_error!(env, Error::BadOracle));
        let scale = 10i128.pow(r.config.decimals);
        if liability {
            let u = (amount * r.data.d_rate + SCALAR_12 - 1) / SCALAR_12;
            u * SCALAR_7 / r.config.l_factor as i128 * price / scale
        } else {
            amount * r.data.b_rate / SCALAR_12 * r.config.c_factor as i128 / SCALAR_7 * price / scale
        }
    };
    let (mut coll, mut liab) = (0i128, 0i128);
    for (idx, b) in pos.collateral.iter() {
        coll += value(idx, b, false);
    }
    for (idx, d) in pos.liabilities.iter() {
        liab += value(idx, d, true);
    }
    if liab == 0 { i128::MAX } else { coll * SCALAR_7 / liab }
}

fn balances(env: &Env, c: &Config, debt: &token::Client, coll: &token::Client) -> [i128; 4] {
    let me = env.current_contract_address();
    [debt.balance(&me), debt.balance(&c.receiver), coll.balance(&me), coll.balance(&c.receiver)]
}
