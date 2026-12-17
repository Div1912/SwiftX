#![no_std]
//! CreditPayRouter: pay a recipient with wallet cash plus a Blend borrow in ONE atomic tx. No custody, no approvals.
use soroban_sdk::{contract, contractclient, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token, vec, Address, Env, Symbol};

/// Pinned Blend V2 pool interface (release v2.0.0).
pub mod blend_pool {
    soroban_sdk::contractimport!(
        file = "../blend-wasm/pool_v2.0.0.wasm",
        sha256 = "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e"
    );
}

#[contracttype] #[derive(Clone, Debug, Eq, PartialEq)]
pub struct CreditPayIntent {
    pub borrower: Address,
    pub recipient: Address,
    pub pool: Address,
    pub debt_asset: Address,
    pub payment_amount: i128, // P = cash + borrow, exactly what the recipient receives
    pub cash_amount: i128,    // W: from the borrower's wallet
    pub borrow_amount: i128,  // B: new Blend debt
    pub max_final_debt: i128, // user cap on total debt-asset liability after
    pub shock_bps: i128,      // collateral drawdown for the stress test
    pub min_stress_hf: i128,  // stressed HF floor, 7 decimals
    pub expiry_ledger: u32,
}

/// Pinned at deploy (one pool, one debt asset, one collateral asset).
#[contracttype] #[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub pool: Address, pub debt_asset: Address, pub coll_asset: Address, pub ref_oracle: Address,
    pub max_oracle_age: u64, pub max_deviation_bps: i128,
}

#[contracttype] #[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset { Stellar(Address), Other(Symbol) }

#[contracttype] #[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData { pub price: i128, pub timestamp: u64 }

#[contractclient(name = "OracleClient")]
pub trait Sep40 { fn lastprice(env: Env, asset: Asset) -> Option<PriceData>; fn decimals(env: Env) -> u32; }

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    BadPool = 1, BadAmount = 2, BadOracle = 3, Expired = 4, StressHf = 5,
    DebtTooHigh = 6, BalanceDelta = 7, CollateralChanged = 8, Underpaid = 9, OracleDeviation = 10,
}

#[contractevent]
pub struct Paid {
    #[topic]
    pub borrower: Address,
    pub recipient: Address, pub payment: i128, pub cash: i128, pub borrowed: i128, pub final_debt: i128, pub stressed_hf: i128,
}

const CONFIG: Symbol = soroban_sdk::symbol_short!("CONFIG");
const SCALAR_7: i128 = 1_0000000;
const SCALAR_12: i128 = 1_000_000_000_000;

fn fail(env: &Env, e: Error) -> ! {
    panic_with_error!(env, e)
}

#[contract]
pub struct CreditPayRouter;

#[contractimpl]
impl CreditPayRouter {
    pub fn __constructor(env: Env, config: Config) {
        env.storage().instance().set(&CONFIG, &config);
    }

    pub fn borrow_and_pay(env: Env, i: CreditPayIntent) {
        i.borrower.require_auth();
        let c: Config = env.storage().instance().get(&CONFIG).unwrap();
        let me = env.current_contract_address();
        if i.pool != c.pool || i.debt_asset != c.debt_asset {
            fail(&env, Error::BadPool);
        }
        let split_ok = i.cash_amount >= 0 && i.borrow_amount > 0 && i.cash_amount + i.borrow_amount == i.payment_amount;
        let who_ok = i.recipient != i.borrower && i.recipient != c.pool && i.recipient != me;
        if !split_ok || !who_ok || i.max_final_debt <= 0 || i.shock_bps < 0 || i.shock_bps >= 10_000 {
            fail(&env, Error::BadAmount);
        }
        if env.ledger().sequence() > i.expiry_ledger {
            fail(&env, Error::Expired);
        }
        // Prices: pool oracle fresh for both assets and within max deviation of the independent oracle.
        let pool = blend_pool::Client::new(&env, &c.pool);
        let oracle = pool.get_config().oracle;
        for asset in [&c.debt_asset, &c.coll_asset] {
            let p = fresh_price(&env, &c, &oracle, asset).unwrap_or_else(|| fail(&env, Error::BadOracle));
            let r = fresh_price(&env, &c, &c.ref_oracle, asset).unwrap_or_else(|| fail(&env, Error::BadOracle));
            let (pn, rn) = (p.0 * 10i128.pow(r.1), r.0 * 10i128.pow(p.1));
            if (pn - rn).abs() * 10_000 / rn > c.max_deviation_bps {
                fail(&env, Error::OracleDeviation);
            }
        }
        let tok = token::Client::new(&env, &c.debt_asset);
        let (router0, recipient0) = (tok.balance(&me), tok.balance(&i.recipient));
        let coll0 = position(&pool, &i.borrower, &c.coll_asset, false);
        // 1. Borrow B to the borrower (Blend checks its own HF). 2. Borrower pays P to the recipient.
        pool.submit(&i.borrower, &i.borrower, &i.borrower, &vec![&env, blend_pool::Request { address: c.debt_asset.clone(), amount: i.borrow_amount, request_type: 4 }]);
        tok.transfer(&i.borrower, &i.recipient, &i.payment_amount);

        if tok.balance(&me) != router0 {
            fail(&env, Error::BalanceDelta);
        }
        if tok.balance(&i.recipient) - recipient0 != i.payment_amount {
            fail(&env, Error::Underpaid);
        }
        if position(&pool, &i.borrower, &c.coll_asset, false) != coll0 {
            fail(&env, Error::CollateralChanged);
        }
        let final_debt = position(&pool, &i.borrower, &c.debt_asset, true);
        if final_debt > i.max_final_debt {
            fail(&env, Error::DebtTooHigh);
        }
        let stressed_hf = stressed_hf(&env, &c, &pool, &oracle, &i.borrower, i.shock_bps);
        if stressed_hf < i.min_stress_hf {
            fail(&env, Error::StressHf);
        }
        Paid { borrower: i.borrower, recipient: i.recipient, payment: i.payment_amount, cash: i.cash_amount, borrowed: i.borrow_amount, final_debt, stressed_hf }.publish(&env);
    }
}

/// Fresh price as (price, oracle decimals), or None if missing, non-positive, future or too old.
fn fresh_price(env: &Env, c: &Config, oracle: &Address, asset: &Address) -> Option<(i128, u32)> {
    let o = OracleClient::new(env, oracle);
    let p = o.try_lastprice(&Asset::Stellar(asset.clone())).ok()?.ok()??;
    let d = o.try_decimals().ok()?.ok()?;
    let now = env.ledger().timestamp();
    (p.price > 0 && p.timestamp <= now && now - p.timestamp <= c.max_oracle_age).then_some((p.price, d))
}

/// Underlying amount of `asset` held on `pool`: liability (rounded up) or collateral (rounded down).
fn position(pool: &blend_pool::Client, who: &Address, asset: &Address, liability: bool) -> i128 {
    let r = pool.get_reserve(asset);
    let p = pool.get_positions(who);
    if liability {
        (p.liabilities.get(r.config.index).unwrap_or(0) * r.data.d_rate + SCALAR_12 - 1) / SCALAR_12
    } else {
        p.collateral.get(r.config.index).unwrap_or(0) * r.data.b_rate / SCALAR_12
    }
}

/// Blend-style HF (7 decimals) after collateral value falls by `shock_bps`. Liabilities round up.
fn stressed_hf(env: &Env, c: &Config, pool: &blend_pool::Client, oracle: &Address, who: &Address, shock_bps: i128) -> i128 {
    let (list, pos) = (pool.get_reserve_list(), pool.get_positions(who));
    let value = |idx: u32, amount: i128, liability: bool| -> i128 {
        let r = pool.get_reserve(&list.get(idx).unwrap());
        let (price, _) = fresh_price(env, c, oracle, &r.asset).unwrap_or_else(|| fail(env, Error::BadOracle));
        let scale = 10i128.pow(r.config.decimals);
        if liability {
            (amount * r.data.d_rate + SCALAR_12 - 1) / SCALAR_12 * SCALAR_7 / r.config.l_factor as i128 * price / scale
        } else {
            amount * r.data.b_rate / SCALAR_12 * r.config.c_factor as i128 / SCALAR_7 * price / scale
        }
    };
    let coll: i128 = pos.collateral.iter().map(|(i, b)| value(i, b, false)).sum();
    let liab: i128 = pos.liabilities.iter().map(|(i, d)| value(i, d, true)).sum();
    if liab == 0 { i128::MAX } else { coll * (10_000 - shock_bps) / 10_000 * SCALAR_7 / liab }
}
