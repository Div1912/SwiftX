#![no_std]
//! StreamingCreditVault (V5): one vault per sponsor owns a Blend position; each employee's borrow limit vests ledger by ledger.
//! Nothing is locked or borrowed until the employee draws. Same guards as the V3 vault: zero custody, two oracles, stressed HF.
use soroban_sdk::{contract, contractclient, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token, vec, Address, BytesN, Env, Symbol};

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
    pub max_oracle_age: u64, pub max_deviation_bps: i128, pub vault_min_stress_hf: i128, pub shock_bps: i128,
}

#[contracttype] #[derive(Clone, Debug, Eq, PartialEq)]
pub struct StreamingLine {
    pub employee: Address,
    pub total_allocation: i128, // USDC stroops that vest over the whole pay cycle
    pub start_ledger: u32, pub cliff_ledger: u32, pub end_ledger: u32, // nothing before the cliff, everything from the end
    pub drawn: i128,            // drawn so far in this cycle
    pub cycle_id: u32,
    pub active: bool,           // false after a hard revoke
    pub frozen_cap: Option<i128>, // set by a soft termination: what had been earned by then
}

#[contracttype] #[derive(Clone, Debug, Eq, PartialEq)]
pub struct StreamQuote { pub line: StreamingLine, pub vested_now: i128, pub available_now: i128, pub vault_safe_capacity: i128 }

#[contracttype] #[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey { Config, Stream(Address) }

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
    StreamNotFound = 1, LineRevoked = 2, BadParams = 3, ExceedsVested = 4, Expired = 5,
    BadRecipient = 6, BadOracle = 7, OracleDeviation = 8, StressHf = 9, Reconcile = 10,
}

#[contractevent] pub struct StreamCreated { #[topic] pub employee: Address, pub total_allocation: i128, pub start_ledger: u32, pub cliff_ledger: u32, pub end_ledger: u32, pub cycle_id: u32 }
#[contractevent] pub struct StreamTerminated { #[topic] pub employee: Address, pub freeze_earned: bool, pub frozen_cap: i128 }
#[contractevent] pub struct StreamDraw { #[topic] pub employee: Address, pub recipient: Address, pub amount: i128, pub drawn: i128, pub vested: i128, pub memo_hash: BytesN<32>, pub new_debt: i128, pub stressed_hf: i128 }
#[contractevent] pub struct VaultRepaid { #[topic] pub payer: Address, pub amount: i128 }

const SCALAR_7: i128 = 1_0000000;
const SCALAR_12: i128 = 1_000_000_000_000;
const LINE_TTL: u32 = 500_000;

fn fail(env: &Env, e: Error) -> ! {
    panic_with_error!(env, e)
}

fn cfg(env: &Env) -> Config {
    env.storage().instance().extend_ttl(100_000, LINE_TTL);
    env.storage().instance().get(&DataKey::Config).unwrap()
}

fn find(env: &Env, employee: &Address) -> Option<StreamingLine> {
    env.storage().persistent().get(&DataKey::Stream(employee.clone()))
}

fn line(env: &Env, employee: &Address) -> StreamingLine {
    find(env, employee).unwrap_or_else(|| fail(env, Error::StreamNotFound))
}

fn save(env: &Env, l: &StreamingLine) {
    let k = DataKey::Stream(l.employee.clone());
    env.storage().persistent().set(&k, l);
    env.storage().persistent().extend_ttl(&k, LINE_TTL, LINE_TTL);
}

/// Linear vesting, rounded down, so an employee can never draw more than has been earned.
pub fn compute_vested(l: &StreamingLine, now: u32) -> i128 {
    if !l.active { return 0; }
    let raw = if now < l.cliff_ledger || now <= l.start_ledger {
        0
    } else if now >= l.end_ledger {
        l.total_allocation
    } else {
        // cannot overflow: `open` rejects totals for which total * duration does not fit
        l.total_allocation * (now - l.start_ledger) as i128 / (l.end_ledger - l.start_ledger) as i128
    };
    l.frozen_cap.map_or(raw, |cap| raw.min(cap))
}

/// Validates a pay cycle and writes a fresh line for it (nothing drawn, not frozen).
fn open(env: &Env, employee: Address, total: i128, start: u32, cliff: u32, end: u32, cycle_id: u32) {
    let ordered = start <= cliff && cliff <= end && end > start;
    if total <= 0 || !ordered || total.checked_mul((end - start) as i128).is_none() { fail(env, Error::BadParams); }
    save(env, &StreamingLine { employee: employee.clone(), total_allocation: total, start_ledger: start, cliff_ledger: cliff, end_ledger: end, drawn: 0, cycle_id, active: true, frozen_cap: None });
    StreamCreated { employee, total_allocation: total, start_ledger: start, cliff_ledger: cliff, end_ledger: end, cycle_id }.publish(env);
}

/// One Blend request on the vault's own position: `spender` supplies tokens, `to` receives them (Blend V2 submit).
fn submit(env: &Env, c: &Config, spender: &Address, to: &Address, request_type: u32, asset: &Address, amount: i128) {
    let me = env.current_contract_address();
    let r = blend_pool::Request { address: asset.clone(), amount, request_type };
    blend_pool::Client::new(env, &c.pool).submit(&me, spender, to, &vec![env, r]);
}

#[contract]
pub struct StreamingCreditVault;

#[contractimpl]
impl StreamingCreditVault {
    pub fn __constructor(env: Env, config: Config) {
        let bad = config.max_oracle_age == 0 || config.vault_min_stress_hf <= SCALAR_7 || config.max_deviation_bps < 0
            || config.shock_bps <= 0 || config.shock_bps >= 10_000;
        if bad || config.pool == config.debt_asset || config.debt_asset == config.coll_asset { fail(&env, Error::BadParams); }
        env.storage().instance().set(&DataKey::Config, &config);
    }

    /// Sponsor only. Collateral goes from the sponsor straight into the vault's Blend position; the vault never holds it.
    pub fn deposit_collateral(env: Env, amount: i128) {
        let c = cfg(&env);
        c.sponsor.require_auth();
        if amount <= 0 { fail(&env, Error::BadParams); }
        submit(&env, &c, &c.sponsor, &env.current_contract_address(), 2, &c.coll_asset, amount);
    }

    /// Sponsor only; Blend itself reverts a withdrawal that would break the vault's health.
    pub fn withdraw_collateral(env: Env, amount: i128) {
        let c = cfg(&env);
        c.sponsor.require_auth();
        if amount <= 0 { fail(&env, Error::BadParams); }
        submit(&env, &c, &env.current_contract_address(), &c.sponsor, 3, &c.coll_asset, amount);
    }

    /// Sponsor only. Refused while the employee already has a live stream: use `roll_cycle` for the next one.
    pub fn create_stream(env: Env, employee: Address, total_allocation: i128, start_ledger: u32, cliff_ledger: u32, end_ledger: u32) {
        let c = cfg(&env);
        c.sponsor.require_auth();
        if employee == env.current_contract_address() || employee == c.pool { fail(&env, Error::BadRecipient); }
        let old = find(&env, &employee);
        if old.as_ref().is_some_and(|l| l.active) { fail(&env, Error::BadParams); }
        open(&env, employee, total_allocation, start_ledger, cliff_ledger, end_ledger, old.map_or(1, |l| l.cycle_id + 1));
    }

    /// Sponsor only. `freeze_earned`: keep what was earned up to now drawable, stop further vesting. Otherwise revoke at once.
    pub fn terminate_stream(env: Env, employee: Address, freeze_earned: bool) {
        cfg(&env).sponsor.require_auth();
        let mut l = line(&env, &employee);
        if freeze_earned {
            if !l.active { fail(&env, Error::LineRevoked); }
            l.frozen_cap = Some(compute_vested(&l, env.ledger().sequence()));
        } else {
            l.active = false;
        }
        save(&env, &l);
        StreamTerminated { employee, freeze_earned, frozen_cap: l.frozen_cap.unwrap_or(0) }.publish(&env);
    }

    /// Sponsor only. Starts the next pay cycle for an existing employee: nothing drawn, nothing frozen, active again.
    pub fn roll_cycle(env: Env, employee: Address, new_allocation: i128, new_start: u32, new_cliff: u32, new_end: u32) {
        cfg(&env).sponsor.require_auth();
        let old = line(&env, &employee);
        open(&env, employee, new_allocation, new_start, new_cliff, new_end, old.cycle_id + 1);
    }

    /// Employee signs once. The vault borrows on its own position and Blend pays `recipient` directly.
    pub fn draw(env: Env, employee: Address, recipient: Address, amount: i128, max_final_debt: i128, tx_expiry: u32, memo_hash: BytesN<32>) {
        employee.require_auth();
        let c = cfg(&env);
        let (me, now) = (env.current_contract_address(), env.ledger().sequence());
        if now > tx_expiry { fail(&env, Error::Expired); }
        if amount <= 0 { fail(&env, Error::BadParams); }
        if recipient == me || recipient == c.pool { fail(&env, Error::BadRecipient); }
        let mut l = line(&env, &employee);
        if !l.active { fail(&env, Error::LineRevoked); }
        let vested = compute_vested(&l, now);
        if amount > vested - l.drawn { fail(&env, Error::ExceedsVested); }
        // Prices: pool oracle fresh for both assets and within max deviation of the independent oracle.
        let pool = blend_pool::Client::new(&env, &c.pool);
        let oracle = pool.get_config().oracle;
        for asset in [&c.debt_asset, &c.coll_asset] {
            let p = fresh_price(&env, &c, &oracle, asset).unwrap_or_else(|| fail(&env, Error::BadOracle));
            let r = fresh_price(&env, &c, &c.ref_oracle, asset).unwrap_or_else(|| fail(&env, Error::BadOracle));
            let (pn, rn) = (p.0 * 10i128.pow(r.1), r.0 * 10i128.pow(p.1));
            if (pn - rn).abs() * 10_000 / rn > c.max_deviation_bps { fail(&env, Error::OracleDeviation); }
        }
        // Effects before the pool call.
        l.drawn += amount;
        save(&env, &l);
        let tok = token::Client::new(&env, &c.debt_asset);
        let (vault0, recipient0) = (tok.balance(&me), tok.balance(&recipient));
        let coll0 = position(&pool, &me, &c.coll_asset, false);
        submit(&env, &c, &me, &recipient, 4, &c.debt_asset, amount); // Blend checks its own HF and max utilization
        let paid = tok.balance(&recipient) - recipient0 == amount;
        if !paid || tok.balance(&me) != vault0 || position(&pool, &me, &c.coll_asset, false) != coll0 { fail(&env, Error::Reconcile); }
        let new_debt = position(&pool, &me, &c.debt_asset, true);
        if new_debt > max_final_debt { fail(&env, Error::Reconcile); }
        let (coll, liab) = values(&env, &c, &pool, &oracle, &me);
        let stressed_hf = if liab == 0 { i128::MAX } else { coll * (10_000 - c.shock_bps) / 10_000 * SCALAR_7 / liab };
        if stressed_hf < c.vault_min_stress_hf { fail(&env, Error::StressHf); }
        StreamDraw { employee, recipient, amount, drawn: l.drawn, vested, memo_hash, new_debt, stressed_hf }.publish(&env);
    }

    /// Anyone may pay down the vault's debt; Blend refunds any over-repayment straight to the payer.
    pub fn repay(env: Env, payer: Address, amount: i128) {
        payer.require_auth();
        let c = cfg(&env);
        if amount <= 0 { fail(&env, Error::BadParams); }
        let (tok, me) = (token::Client::new(&env, &c.debt_asset), env.current_contract_address());
        let vault0 = tok.balance(&me);
        submit(&env, &c, &payer, &payer, 5, &c.debt_asset, amount);
        if tok.balance(&me) != vault0 { fail(&env, Error::Reconcile); }
        VaultRepaid { payer, amount }.publish(&env);
    }

    pub fn get_config(env: Env) -> Config { cfg(&env) }
    pub fn get_stream(env: Env, employee: Address) -> Option<StreamingLine> { find(&env, &employee) }

    /// What the employee has earned and can take now, and what the vault itself could still safely borrow.
    pub fn quote_available(env: Env, employee: Address) -> StreamQuote {
        let c = cfg(&env);
        let line = line(&env, &employee);
        let vested_now = compute_vested(&line, env.ledger().sequence());
        let available_now = (vested_now - line.drawn).max(0);
        StreamQuote { vault_safe_capacity: safe_capacity(&env, &c), line, vested_now, available_now }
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

/// Blend-style effective (collateral, liability) values of a position in oracle units. Liabilities round up.
fn values(env: &Env, c: &Config, pool: &blend_pool::Client, oracle: &Address, who: &Address) -> (i128, i128) {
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
    (pos.collateral.iter().map(|(i, b)| value(i, b, false)).sum(), pos.liabilities.iter().map(|(i, d)| value(i, d, true)).sum())
}

/// Extra debt asset the vault can borrow right now: within the stressed-HF floor, the pool's cash and its max utilization.
/// Zero while the pool oracle has no fresh price for either asset.
fn safe_capacity(env: &Env, c: &Config) -> i128 {
    let pool = blend_pool::Client::new(env, &c.pool);
    let oracle = pool.get_config().oracle;
    let (Some((price, _)), Some(_)) = (fresh_price(env, c, &oracle, &c.debt_asset), fresh_price(env, c, &oracle, &c.coll_asset)) else { return 0 };
    let (coll, liab) = values(env, c, &pool, &oracle, &env.current_contract_address());
    let room = coll * (10_000 - c.shock_bps) / 10_000 * SCALAR_7 / c.vault_min_stress_hf - liab;
    let r = pool.get_reserve(&c.debt_asset);
    let by_collateral = room.max(0) * r.config.l_factor as i128 / SCALAR_7 * 10i128.pow(r.config.decimals) / price;
    let supplied = r.data.b_supply * r.data.b_rate / SCALAR_12;
    let borrowed = r.data.d_supply * r.data.d_rate / SCALAR_12;
    let headroom = supplied * r.config.max_util as i128 / SCALAR_7 - borrowed;
    let cash = token::Client::new(env, &c.debt_asset).balance(&c.pool);
    by_collateral.min(headroom).min(cash).max(0)
}
