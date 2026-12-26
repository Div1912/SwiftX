#![no_std]
//! MoveGuard: a Passkey Kit wallet policy that lets anyone run a SWITCH loan move for the wallet, but only
//! the exact move, only when the user's own trigger fires, and at most once per cooldown.
//!
//! The user adds this contract to their smart wallet as a Policy signer limited to the router, the two pools and
//! the collateral token, then calls `set_rule`. A keeper (anyone) can then submit `SwitchRouter.migrate` with a
//! `Signature::Policy` entry: it carries no secret, so every rule is enforced here, on chain, in `policy__`:
//!  - the authorization is exactly the move's tree (router.migrate, collateral.approve, PoolB.flash_loan,
//!    PoolA.submit), for this wallet, from the pinned pool A to the pinned pool B, moving the whole loan;
//!  - the intent asks for at least the user's minimum health on B and at most a small repay buffer;
//!  - the trigger holds now: pool A is no longer active, or the wallet's health on pool A is below the user's
//!    trigger (a missing or stale pool A price counts as an alert, so a broken source can still be left);
//!  - no other move was approved for this wallet within the cooldown.
//! The router still runs all of its own checks (PriceGuard, reconciliation, the user's minimum health).
use soroban_sdk::{
    auth::Context, contract, contractclient, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    symbol_short, Address, Bytes, BytesN, Env, IntoVal, Symbol, TryFromVal, Val, Vec,
};

pub mod blend_pool {
    soroban_sdk::contractimport!(
        file = "../blend-wasm/pool_v2.0.0.wasm",
        sha256 = "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e"
    );
}

/// Passkey Kit wallet signer key (smart-wallet-interface `SignerKey`).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum SignerKey {
    Policy(Address),
    Ed25519(BytesN<32>),
    Secp256r1(Bytes),
}

/// Must match switch_router::MigrationIntent field for field.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MigrationIntent {
    pub borrower: Address,
    pub source_pool: Address,
    pub dest_pool: Address,
    pub repay_cap: i128,
    pub withdraw_cap: i128,
    pub deposit: i128,
    pub expiry_ledger: u32,
    pub min_hf: i128,
    pub max_dest_debt: i128,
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

/// Pinned at deploy: the one route this policy can approve.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Route {
    pub router: Address,
    pub receiver: Address,
    pub pool_a: Address,
    pub pool_b: Address,
    pub debt_asset: Address,
    pub coll_asset: Address,
}

/// The user's own rule, set by the wallet.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Rule {
    pub trigger_hf: i128,   // move when health on pool A falls below this (7 decimals)
    pub min_hf_after: i128, // the intent must ask the router for at least this health on pool B
    pub cooldown: u64,      // seconds between approved moves
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NoRule = 1,
    BadRule = 2,
    WrongSigner = 3,
    NotTheMove = 4,
    BadIntent = 5,
    NotTriggered = 6,
    Cooldown = 7,
    StillInstalled = 8,
}

#[contractevent]
pub struct MoveApproved {
    #[topic]
    pub wallet: Address,
    pub health_a: i128, // i128::MAX when there is no debt, -1 when pool A's price is unavailable
    pub pool_a_status: u32,
}

#[contracttype]
enum Key {
    Route,
    Rule(Address),
    Last(Address),
}

pub const SCALAR_7: i128 = 1_0000000;
const SCALAR_12: i128 = 1_000_000_000_000;
const MAX_PRICE_AGE: u64 = 1_800;
/// Repay cap may exceed the live debt by at most this, for interest that accrues before the move lands.
pub const MAX_BUFFER_BPS: i128 = 50;

#[contract]
pub struct MoveGuard;

#[contractimpl]
impl MoveGuard {
    pub fn __constructor(env: Env, route: Route) {
        env.storage().instance().set(&Key::Route, &route);
    }

    pub fn route(env: Env) -> Route {
        env.storage().instance().get(&Key::Route).unwrap()
    }

    /// The wallet sets or changes its rule.
    pub fn set_rule(env: Env, wallet: Address, rule: Rule) {
        wallet.require_auth();
        if rule.trigger_hf < SCALAR_7 || rule.min_hf_after < 1_0500000 || rule.cooldown < 3_600 {
            panic_with_error!(&env, Error::BadRule);
        }
        env.storage().persistent().set(&Key::Rule(wallet), &rule);
    }

    pub fn rule(env: Env, wallet: Address) -> Option<Rule> {
        env.storage().persistent().get(&Key::Rule(wallet))
    }

    /// Whether a keeper could get a move approved for this wallet right now (no state change).
    pub fn triggered(env: Env, wallet: Address) -> bool {
        let (Some(rule), route) = (Self::rule(env.clone(), wallet.clone()), Self::route(env.clone())) else { return false };
        let (hf, status) = source_state(&env, &route, &wallet);
        status > 1 || hf < rule.trigger_hf
    }

    /// Passkey Kit policy check, called by the wallet inside `__check_auth`.
    #[allow(non_snake_case)]
    pub fn policy__(env: Env, source: Address, signer: SignerKey, contexts: Vec<Context>) {
        if signer != SignerKey::Policy(env.current_contract_address()) {
            panic_with_error!(&env, Error::WrongSigner);
        }
        let rule: Rule = Self::rule(env.clone(), source.clone()).unwrap_or_else(|| panic_with_error!(&env, Error::NoRule));
        let route = Self::route(env.clone());

        // 1. Cooldown since the last move this policy approved for the wallet.
        let now = env.ledger().timestamp();
        let last: u64 = env.storage().persistent().get(&Key::Last(source.clone())).unwrap_or(0);
        if last != 0 && now < last + rule.cooldown {
            panic_with_error!(&env, Error::Cooldown);
        }

        // 2. The authorization is exactly one move's tree, for this wallet.
        let intent = check_tree(&env, &route, &source, &contexts);

        // 3. The intent moves the whole loan, asks for enough health, and caps the debt on B at what is already
        //    there plus this loan.
        let pa = blend_pool::Client::new(&env, &route.pool_a);
        let debt = position(&pa, &source, &route.debt_asset, true);
        let on_b = position(&blend_pool::Client::new(&env, &route.pool_b), &source, &route.debt_asset, true);
        let coll = position(&pa, &source, &route.coll_asset, false);
        if debt <= 0
            || intent.repay_cap < debt
            || intent.repay_cap > debt + debt * MAX_BUFFER_BPS / 10_000 + 1
            || intent.withdraw_cap != coll
            || intent.deposit != coll
            || intent.min_hf < rule.min_hf_after
            || intent.max_dest_debt > on_b + intent.repay_cap + 10
        {
            panic_with_error!(&env, Error::BadIntent);
        }

        // 4. The user's trigger holds now.
        let (hf, status) = source_state(&env, &route, &source);
        if !(status > 1 || hf < rule.trigger_hf) {
            panic_with_error!(&env, Error::NotTriggered);
        }

        // The wallet is the direct invoker here, so its own auth is satisfied by the call itself.
        source.require_auth();
        env.storage().persistent().set(&Key::Last(source.clone()), &now);
        MoveApproved { wallet: source, health_a: hf, pool_a_status: status }.publish(&env);
    }

    /// Passkey Kit hook on add_signer. Nothing to do: the wallet sets its rule with `set_rule`.
    pub fn install(_env: Env, _wallet: Address) {}

    /// Permissionless clean up once the wallet has removed this policy.
    pub fn uninstall(env: Env, wallet: Address) {
        let key = SignerKey::Policy(env.current_contract_address());
        let args: Vec<Val> = (key,).into_val(&env);
        let still = env.try_invoke_contract::<Val, soroban_sdk::Error>(&wallet, &Symbol::new(&env, "get_signer"), args);
        if let Ok(Ok(v)) = still {
            if !v.is_void() {
                panic_with_error!(&env, Error::StillInstalled);
            }
        }
        env.storage().persistent().remove(&Key::Rule(wallet.clone()));
        env.storage().persistent().remove(&Key::Last(wallet));
    }
}

fn arg<T: TryFromVal<Env, Val>>(env: &Env, args: &Vec<Val>, i: u32) -> T {
    let v = args.get(i).unwrap_or_else(|| panic_with_error!(env, Error::NotTheMove));
    T::try_from_val(env, &v).unwrap_or_else(|_| panic_with_error!(env, Error::NotTheMove))
}

/// Every context must belong to the move's tree, and each of the four calls must appear exactly once.
fn check_tree(env: &Env, r: &Route, wallet: &Address, contexts: &Vec<Context>) -> MigrationIntent {
    let mut intent: Option<MigrationIntent> = None;
    for c in contexts.iter() {
        if let Context::Contract(cc) = &c {
            if cc.contract == r.router && cc.fn_name == symbol_short!("migrate") && cc.args.len() == 1 {
                if intent.is_some() {
                    panic_with_error!(env, Error::NotTheMove);
                }
                intent = Some(arg(env, &cc.args, 0));
            }
        }
    }
    let i = intent.unwrap_or_else(|| panic_with_error!(env, Error::NotTheMove));
    if i.borrower != *wallet || i.source_pool != r.pool_a || i.dest_pool != r.pool_b {
        panic_with_error!(env, Error::BadIntent);
    }
    let (mut approve, mut flash, mut submit) = (0u32, 0u32, 0u32);
    for c in contexts.iter() {
        let Context::Contract(cc) = c else { panic_with_error!(env, Error::NotTheMove) };
        let f = cc.fn_name.clone();
        if cc.contract == r.router && f == symbol_short!("migrate") {
            continue;
        } else if cc.contract == r.coll_asset && f == symbol_short!("approve") && cc.args.len() == 4 {
            let (from, spender, amount): (Address, Address, i128) = (arg(env, &cc.args, 0), arg(env, &cc.args, 1), arg(env, &cc.args, 2));
            if from != *wallet || spender != r.pool_b || amount != i.deposit {
                panic_with_error!(env, Error::NotTheMove);
            }
            approve += 1;
        } else if cc.contract == r.pool_b && f == Symbol::new(env, "flash_loan") && cc.args.len() == 3 {
            let from: Address = arg(env, &cc.args, 0);
            let fl: blend_pool::FlashLoan = arg(env, &cc.args, 1);
            let reqs: Vec<blend_pool::Request> = arg(env, &cc.args, 2);
            let ok = from == *wallet
                && fl.contract == r.receiver && fl.asset == r.debt_asset && fl.amount == i.repay_cap
                && reqs.len() == 1
                && reqs.get(0).map(|q| q.address == r.coll_asset && q.amount == i.deposit && q.request_type == 2).unwrap_or(false);
            if !ok {
                panic_with_error!(env, Error::NotTheMove);
            }
            flash += 1;
        } else if cc.contract == r.pool_a && f == symbol_short!("submit") && cc.args.len() == 4 {
            let (from, spender, to): (Address, Address, Address) = (arg(env, &cc.args, 0), arg(env, &cc.args, 1), arg(env, &cc.args, 2));
            let reqs: Vec<blend_pool::Request> = arg(env, &cc.args, 3);
            let ok = from == *wallet && spender == r.receiver && to == *wallet
                && reqs.len() == 2
                && reqs.get(0).map(|q| q.address == r.debt_asset && q.amount == i.repay_cap && q.request_type == 5).unwrap_or(false)
                && reqs.get(1).map(|q| q.address == r.coll_asset && q.amount == i.withdraw_cap && q.request_type == 3).unwrap_or(false);
            if !ok {
                panic_with_error!(env, Error::NotTheMove);
            }
            submit += 1;
        } else {
            panic_with_error!(env, Error::NotTheMove);
        }
    }
    if approve > 1 || flash != 1 || submit != 1 {
        panic_with_error!(env, Error::NotTheMove);
    }
    i
}

/// Underlying amount the wallet holds on a pool: liability (rounded up) or collateral (rounded down).
fn position(pool: &blend_pool::Client, who: &Address, asset: &Address, liability: bool) -> i128 {
    let r = pool.get_reserve(asset);
    let p = pool.get_positions(who);
    if liability {
        (p.liabilities.get(r.config.index).unwrap_or(0) * r.data.d_rate + SCALAR_12 - 1) / SCALAR_12
    } else {
        p.collateral.get(r.config.index).unwrap_or(0) * r.data.b_rate / SCALAR_12
    }
}

/// (health factor on pool A with A's own oracle, pool A status). Health is -1 when a price is missing or stale,
/// so a broken source oracle reads as an alert.
fn source_state(env: &Env, r: &Route, wallet: &Address) -> (i128, u32) {
    let pa = blend_pool::Client::new(env, &r.pool_a);
    let cfg = pa.get_config();
    let oracle = OracleClient::new(env, &cfg.oracle);
    let list = pa.get_reserve_list();
    let pos = pa.get_positions(wallet);
    let now = env.ledger().timestamp();
    let mut broken = false;
    let mut value = |idx: u32, amount: i128, liability: bool| -> i128 {
        let res = pa.get_reserve(&list.get(idx).unwrap());
        let price = match oracle.try_lastprice(&Asset::Stellar(res.asset.clone())) {
            Ok(Ok(Some(p))) if p.price > 0 && p.timestamp <= now && now - p.timestamp <= MAX_PRICE_AGE => p.price,
            _ => {
                broken = true;
                return 0;
            }
        };
        let scale = 10i128.pow(res.config.decimals);
        if liability {
            let u = (amount * res.data.d_rate + SCALAR_12 - 1) / SCALAR_12;
            u * SCALAR_7 / res.config.l_factor as i128 * price / scale
        } else {
            amount * res.data.b_rate / SCALAR_12 * res.config.c_factor as i128 / SCALAR_7 * price / scale
        }
    };
    let (mut coll, mut liab) = (0i128, 0i128);
    for (idx, b) in pos.collateral.iter() {
        coll += value(idx, b, false);
    }
    for (idx, d) in pos.liabilities.iter() {
        liab += value(idx, d, true);
    }
    let hf = if broken { -1 } else if liab == 0 { i128::MAX } else { coll * SCALAR_7 / liab };
    (hf, cfg.status)
}
