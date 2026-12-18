#![no_std]
//! DelegatedCreditVault: one vault per sponsor owns a Blend position; delegates spend capped USDC lines with zero collateral.
use soroban_sdk::{contract, contractclient, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token, vec, Address, Env, Symbol};

/// Pinned Blend V2 pool interface (release v2.0.0).
pub mod blend_pool {
    soroban_sdk::contractimport!(
        file = "../blend-wasm/pool_v2.0.0.wasm",
        sha256 = "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e"
    );
}

/// Pinned at deploy: one sponsor, one pool, one debt asset, one collateral asset. No admin, no upgrade.
#[contracttype] #[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub sponsor: Address, pub pool: Address, pub debt_asset: Address, pub coll_asset: Address, pub ref_oracle: Address,
    pub max_oracle_age: u64, pub max_deviation_bps: i128, pub vault_min_stress_hf: i128,
}

#[contracttype] #[derive(Clone, Debug, Eq, PartialEq)]
pub struct CreditLine {
    pub limit: i128, pub spent: i128, pub expiry_ledger: u32, // cumulative USDC borrow cap, used so far, last valid ledger
    pub shock_bps: i128, pub min_stress_hf: i128, pub active: bool, // stress test for this delegate, HF floor (7 decimals), revoke flag
}

#[contracttype] #[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey { Config, Line(Address) }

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
    Unauthorized = 1, LineRevoked = 2, LineExpired = 3, LimitExceeded = 4, BadRecipient = 5,
    BadOracle = 6, OracleDeviation = 7, StressHf = 8, DebtTooHigh = 9, Reconcile = 10,
}

#[contractevent] pub struct LineGranted { #[topic] pub delegate: Address, pub limit: i128, pub expiry_ledger: u32 }
#[contractevent] pub struct LineRevoked { #[topic] pub delegate: Address }
#[contractevent] pub struct VaultRepaid { #[topic] pub payer: Address, pub amount: i128 }
#[contractevent] pub struct DelegatedSpend { #[topic] pub delegate: Address, pub recipient: Address, pub amount: i128, pub new_debt: i128, pub stressed_hf: i128 }

const SCALAR_7: i128 = 1_0000000;
const SCALAR_12: i128 = 1_000_000_000_000;

fn fail(env: &Env, e: Error) -> ! {
    panic_with_error!(env, e)
}

fn cfg(env: &Env) -> Config {
    env.storage().instance().extend_ttl(518_400, 3_000_000);
    env.storage().instance().get(&DataKey::Config).unwrap()
}

fn save(env: &Env, delegate: &Address, line: &CreditLine) {
    let k = DataKey::Line(delegate.clone());
    env.storage().persistent().set(&k, line);
    env.storage().persistent().extend_ttl(&k, 518_400, 3_000_000);
}

fn line(env: &Env, delegate: &Address) -> CreditLine {
    let k = DataKey::Line(delegate.clone());
    env.storage().persistent().get(&k).unwrap_or_else(|| fail(env, Error::Unauthorized))
}

/// One Blend request on the vault's own position: `spender` supplies tokens, `to` receives them (Blend V2 submit).
fn submit(env: &Env, c: &Config, spender: &Address, to: &Address, request_type: u32, asset: &Address, amount: i128) {
    let me = env.current_contract_address();
    let r = blend_pool::Request { address: asset.clone(), amount, request_type };
    blend_pool::Client::new(env, &c.pool).submit(&me, spender, to, &vec![env, r]);
}

#[contract]
pub struct DelegatedCreditVault;

#[contractimpl]
impl DelegatedCreditVault {
    pub fn __constructor(env: Env, config: Config) {
        let bad = config.max_oracle_age == 0 || config.vault_min_stress_hf <= SCALAR_7 || config.max_deviation_bps < 0;
        if bad || config.pool == config.debt_asset || config.debt_asset == config.coll_asset { fail(&env, Error::BadRecipient); }
        env.storage().instance().set(&DataKey::Config, &config);
    }

    /// Sponsor only. XLM goes from the sponsor straight into the vault's Blend position; the vault never holds it.
    pub fn deposit_collateral(env: Env, amount: i128) {
        let c = cfg(&env);
        c.sponsor.require_auth();
        if amount <= 0 { fail(&env, Error::LimitExceeded); }
        submit(&env, &c, &c.sponsor, &env.current_contract_address(), 2, &c.coll_asset, amount);
    }

    /// Sponsor only; Blend itself reverts a withdrawal that would break the vault's health.
    pub fn withdraw_collateral(env: Env, amount: i128) {
        let c = cfg(&env);
        c.sponsor.require_auth();
        if amount <= 0 { fail(&env, Error::LimitExceeded); }
        submit(&env, &c, &env.current_contract_address(), &c.sponsor, 3, &c.coll_asset, amount);
    }

    /// Sponsor only. Creates or replaces a delegate's line; `spent` is kept unless `reset_spent`.
    pub fn grant_line(env: Env, delegate: Address, limit: i128, expiry_ledger: u32, shock_bps: i128, min_stress_hf: i128, reset_spent: bool) {
        let c = cfg(&env);
        c.sponsor.require_auth();
        let bad = delegate == c.sponsor || delegate == env.current_contract_address() || delegate == c.pool;
        if bad || shock_bps <= 0 || shock_bps >= 10_000 || min_stress_hf < c.vault_min_stress_hf {
            fail(&env, Error::BadRecipient);
        }
        if limit <= 0 { fail(&env, Error::LimitExceeded); }
        let spent = if reset_spent { 0 } else { env.storage().persistent().get::<_, CreditLine>(&DataKey::Line(delegate.clone())).map_or(0, |l| l.spent) };
        save(&env, &delegate, &CreditLine { limit, spent, expiry_ledger, shock_bps, min_stress_hf, active: true });
        LineGranted { delegate, limit, expiry_ledger }.publish(&env);
    }

    /// Sponsor only, effective on the next ledger.
    pub fn revoke_line(env: Env, delegate: Address) {
        cfg(&env).sponsor.require_auth();
        let mut l = line(&env, &delegate);
        l.active = false;
        save(&env, &delegate, &l);
        LineRevoked { delegate }.publish(&env);
    }

    pub fn get_line(env: Env, delegate: Address) -> Option<CreditLine> { env.storage().persistent().get(&DataKey::Line(delegate)) }
    pub fn get_config(env: Env) -> Config { cfg(&env) }

    /// Delegate signs once. The vault borrows USDC on its own position and Blend pays it straight to the recipient.
    pub fn spend(env: Env, delegate: Address, recipient: Address, amount: i128, max_final_debt: i128, tx_expiry: u32) {
        delegate.require_auth();
        let c = cfg(&env);
        let (me, now) = (env.current_contract_address(), env.ledger().sequence());
        if now > tx_expiry { fail(&env, Error::LineExpired); }
        if recipient == me || recipient == c.pool { fail(&env, Error::BadRecipient); }
        let mut l = line(&env, &delegate);
        if !l.active { fail(&env, Error::LineRevoked); }
        if now > l.expiry_ledger { fail(&env, Error::LineExpired); }
        if amount <= 0 || l.spent + amount > l.limit { fail(&env, Error::LimitExceeded); }
        // Prices: pool oracle fresh for both assets and within max deviation of the independent oracle.
        let pool = blend_pool::Client::new(&env, &c.pool);
        let oracle = pool.get_config().oracle;
        for asset in [&c.debt_asset, &c.coll_asset] {
            let p = fresh_price(&env, &c, &oracle, asset).unwrap_or_else(|| fail(&env, Error::BadOracle));
            let r = fresh_price(&env, &c, &c.ref_oracle, asset).unwrap_or_else(|| fail(&env, Error::BadOracle));
            let (pn, rn) = (p.0 * 10i128.pow(r.1), r.0 * 10i128.pow(p.1));
            if (pn - rn).abs() * 10_000 / rn > c.max_deviation_bps { fail(&env, Error::OracleDeviation); }
        }
        let tok = token::Client::new(&env, &c.debt_asset);
        let (vault0, recipient0) = (tok.balance(&me), tok.balance(&recipient));
        let coll0 = position(&pool, &me, &c.coll_asset, false);
        submit(&env, &c, &me, &recipient, 4, &c.debt_asset, amount); // Blend checks its own HF
        let paid = tok.balance(&recipient) - recipient0 == amount;
        if !paid || tok.balance(&me) != vault0 || position(&pool, &me, &c.coll_asset, false) != coll0 { fail(&env, Error::Reconcile); }
        let new_debt = position(&pool, &me, &c.debt_asset, true);
        if new_debt > max_final_debt { fail(&env, Error::DebtTooHigh); }
        let stressed_hf = stressed_hf(&env, &c, &pool, &oracle, &me, l.shock_bps);
        if stressed_hf < l.min_stress_hf.max(c.vault_min_stress_hf) { fail(&env, Error::StressHf); }
        l.spent += amount;
        save(&env, &delegate, &l);
        DelegatedSpend { delegate, recipient, amount, new_debt, stressed_hf }.publish(&env);
    }

    /// Anyone may pay down the vault's debt; Blend refunds any over-repayment straight to the payer.
    pub fn repay(env: Env, payer: Address, amount: i128) {
        payer.require_auth();
        let c = cfg(&env);
        if amount <= 0 { fail(&env, Error::LimitExceeded); }
        let (tok, me) = (token::Client::new(&env, &c.debt_asset), env.current_contract_address());
        let vault0 = tok.balance(&me);
        submit(&env, &c, &payer, &payer, 5, &c.debt_asset, amount);
        if tok.balance(&me) != vault0 { fail(&env, Error::Reconcile); }
        VaultRepaid { payer, amount }.publish(&env);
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
