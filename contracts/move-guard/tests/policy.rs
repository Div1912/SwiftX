//! MoveGuard policy checks against a real Blend V2 pool A position (blend-contract-sdk fixture).
use blend_contract_sdk::{
    pool,
    testutils::{default_reserve_config, BlendFixture},
};
use move_guard::{Asset, Error, MigrationIntent, MoveGuard, MoveGuardClient, PriceData, Route, Rule, SignerKey, SCALAR_7};
use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contractimpl, symbol_short,
    testutils::{Address as _, BytesN as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, IntoVal, String, Symbol, Vec,
};

const NOW: u64 = 1_700_000_000;
const UNIT: i128 = 10_000_000;

#[contract]
pub struct MockOracle;
#[contractimpl]
impl MockOracle {
    pub fn set(env: Env, asset: Address, price: i128, timestamp: u64) {
        env.storage().instance().set(&asset, &PriceData { price, timestamp });
    }
    pub fn decimals(_env: Env) -> u32 {
        7
    }
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        match asset {
            Asset::Stellar(a) => env.storage().instance().get(&a),
            Asset::Other(_) => None,
        }
    }
}

/// Stands in for a Passkey Kit wallet: `get_signer` says whether the policy is still installed.
#[contract]
pub struct MockWallet;
#[contractimpl]
impl MockWallet {
    pub fn set_installed(env: Env, yes: bool) {
        env.storage().instance().set(&symbol_short!("inst"), &yes);
    }
    pub fn get_signer(env: Env, _signer_key: SignerKey) -> Option<u32> {
        env.storage().instance().get::<_, bool>(&symbol_short!("inst")).unwrap_or(false).then_some(1)
    }
}

struct S<'a> {
    env: Env,
    guard: MoveGuardClient<'a>,
    route: Route,
    wallet: Address,
    oracle: MockOracleClient<'a>,
    pool_a: pool::Client<'a>,
    pool_b: pool::Client<'a>,
}

fn req(address: &Address, amount: i128, request_type: u32) -> pool::Request {
    pool::Request { address: address.clone(), amount, request_type }
}

fn setup<'a>() -> S<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(NOW);
    env.ledger().set_sequence_number(100);
    let admin = Address::generate(&env);
    let sac = |e: &Env| e.register_stellar_asset_contract_v2(admin.clone()).address();
    let (blnd, usdc, coll) = (sac(&env), sac(&env), sac(&env));
    let blend = BlendFixture::deploy(&env, &admin, &blnd, &usdc);
    let oracle = MockOracleClient::new(&env, &env.register(MockOracle, ()));
    oracle.set(&usdc, &UNIT, &NOW);
    oracle.set(&coll, &UNIT, &NOW);
    let mk = || {
        let id = blend.pool_factory.deploy(&admin, &String::from_str(&env, "p"), &BytesN::<32>::random(&env), &oracle.address, &0_1000000, &4, &1_0000000);
        let p = pool::Client::new(&env, &id);
        for a in [&usdc, &coll] {
            p.queue_set_reserve(a, &default_reserve_config());
            p.set_reserve(a);
        }
        blend.backstop.deposit(&admin, &id, &50_000_0000000);
        p.set_status(&3);
        p.update_status();
        p
    };
    let (pool_a, pool_b) = (mk(), mk());
    let lender = Address::generate(&env);
    StellarAssetClient::new(&env, &usdc).mint(&lender, &(20_000 * UNIT));
    pool_a.submit(&lender, &lender, &lender, &vec![&env, req(&usdc, 10_000 * UNIT, 0)]);
    pool_b.submit(&lender, &lender, &lender, &vec![&env, req(&usdc, 10_000 * UNIT, 0)]);

    let wallet = env.register(MockWallet, ());
    StellarAssetClient::new(&env, &coll).mint(&wallet, &(1_000 * UNIT));
    // 1000 collateral at 1.0, borrow 500: health about 1.12 with the default factors.
    pool_a.submit(&wallet, &wallet, &wallet, &vec![&env, req(&coll, 1_000 * UNIT, 2), req(&usdc, 500 * UNIT, 4)]);
    TokenClient::new(&env, &usdc).transfer(&wallet, &lender, &(500 * UNIT));

    let route = Route {
        router: Address::generate(&env), receiver: Address::generate(&env),
        pool_a: pool_a.address.clone(), pool_b: pool_b.address.clone(), debt_asset: usdc, coll_asset: coll,
    };
    let guard = MoveGuardClient::new(&env, &env.register(MoveGuard, (route.clone(),)));
    guard.set_rule(&wallet, &Rule { trigger_hf: 1_2000000, min_hf_after: 1_1000000, cooldown: 86_400 });
    env.cost_estimate().budget().reset_unlimited();
    S { env, guard, route, wallet, oracle, pool_a, pool_b }
}

fn debt_on_a(s: &S) -> i128 {
    let r = s.pool_a.get_reserve(&s.route.debt_asset);
    (s.pool_a.get_positions(&s.wallet).liabilities.get(r.config.index).unwrap() * r.data.d_rate + 1_000_000_000_000 - 1) / 1_000_000_000_000
}

fn intent(s: &S) -> MigrationIntent {
    let repay = debt_on_a(s) + 1;
    MigrationIntent {
        borrower: s.wallet.clone(), source_pool: s.route.pool_a.clone(), dest_pool: s.route.pool_b.clone(),
        repay_cap: repay, withdraw_cap: 1_000 * UNIT, deposit: 1_000 * UNIT, expiry_ledger: 200, min_hf: 1_1000000,
        max_dest_debt: repay + 10,
    }
}

fn ctx(env: &Env, contract: &Address, f: &str, args: Vec<soroban_sdk::Val>) -> Context {
    Context::Contract(ContractContext { contract: contract.clone(), fn_name: Symbol::new(env, f), args })
}

/// The exact contexts the wallet sees for SwitchRouter.migrate(intent).
fn tree(s: &S, i: &MigrationIntent) -> Vec<Context> {
    let e = &s.env;
    let r = &s.route;
    let flash = pool::FlashLoan { amount: i.repay_cap, asset: r.debt_asset.clone(), contract: r.receiver.clone() };
    vec![
        e,
        ctx(e, &r.router, "migrate", (i.clone(),).into_val(e)),
        ctx(e, &r.coll_asset, "approve", (s.wallet.clone(), r.pool_b.clone(), i.deposit, 2_000u32).into_val(e)),
        ctx(e, &r.pool_b, "flash_loan", (s.wallet.clone(), flash, vec![e, req(&r.coll_asset, i.deposit, 2)]).into_val(e)),
        ctx(e, &r.pool_a, "submit", (s.wallet.clone(), r.receiver.clone(), s.wallet.clone(), vec![e, req(&r.debt_asset, i.repay_cap, 5), req(&r.coll_asset, i.withdraw_cap, 3)]).into_val(e)),
    ]
}

fn key(s: &S) -> SignerKey {
    SignerKey::Policy(s.guard.address.clone())
}

fn err(e: Error) -> Result<Result<(), soroban_sdk::ConversionError>, Result<soroban_sdk::Error, soroban_sdk::InvokeError>> {
    Err(Ok(soroban_sdk::Error::from_contract_error(e as u32)))
}

#[test]
fn approves_the_exact_move_when_health_on_a_is_below_the_trigger() {
    let s = setup();
    assert!(s.guard.triggered(&s.wallet)); // about 1.12 < 1.20
    let i = intent(&s);
    s.guard.policy__(&s.wallet, &key(&s), &tree(&s, &i));
}

#[test]
fn refuses_when_the_loan_is_healthy_and_pool_a_is_active() {
    let s = setup();
    s.oracle.set(&s.route.coll_asset, &(2 * UNIT), &NOW); // collateral doubles: health about 2.25
    assert!(!s.guard.triggered(&s.wallet));
    let i = intent(&s);
    assert_eq!(s.guard.try_policy__(&s.wallet, &key(&s), &tree(&s, &i)), err(Error::NotTriggered));
}

#[test]
fn a_stale_pool_a_price_counts_as_an_alert() {
    let s = setup();
    s.oracle.set(&s.route.coll_asset, &(2 * UNIT), &(NOW - 1_801));
    assert!(s.guard.triggered(&s.wallet));
    let i = intent(&s);
    s.guard.policy__(&s.wallet, &key(&s), &tree(&s, &i));
}

#[test]
fn refuses_intents_that_do_not_move_the_whole_loan_safely() {
    let s = setup();
    let base = intent(&s);
    let bad: [MigrationIntent; 6] = [
        MigrationIntent { min_hf: 1_0500000, ..base.clone() },                            // below the user's floor
        MigrationIntent { repay_cap: base.repay_cap * 2, max_dest_debt: base.repay_cap * 2 + 10, ..base.clone() }, // too much new debt
        MigrationIntent { withdraw_cap: 500 * UNIT, deposit: 500 * UNIT, ..base.clone() }, // partial move
        MigrationIntent { deposit: 900 * UNIT, ..base.clone() },                          // leaves collateral in the wallet
        MigrationIntent { borrower: Address::generate(&s.env), ..base.clone() },           // someone else's loan
        MigrationIntent { dest_pool: Address::generate(&s.env), ..base.clone() },          // another pool
    ];
    for (n, i) in bad.iter().enumerate() {
        assert!(s.guard.try_policy__(&s.wallet, &key(&s), &tree(&s, i)).is_err(), "case {n} was approved");
    }
}

#[test]
fn refuses_any_context_outside_the_move() {
    let s = setup();
    let i = intent(&s);
    let mut t = tree(&s, &i);
    let thief = Address::generate(&s.env);
    t.push_back(ctx(&s.env, &s.route.coll_asset, "transfer", (s.wallet.clone(), thief, 1i128).into_val(&s.env)));
    assert_eq!(s.guard.try_policy__(&s.wallet, &key(&s), &t), err(Error::NotTheMove));

    let mut only_approve = vec![&s.env];
    only_approve.push_back(tree(&s, &i).get(1).unwrap());
    assert_eq!(s.guard.try_policy__(&s.wallet, &key(&s), &only_approve), err(Error::NotTheMove));

    let mut big_approve = tree(&s, &i);
    big_approve.set(1, ctx(&s.env, &s.route.coll_asset, "approve", (s.wallet.clone(), s.route.pool_b.clone(), i.deposit * 10, 2_000u32).into_val(&s.env)));
    assert_eq!(s.guard.try_policy__(&s.wallet, &key(&s), &big_approve), err(Error::NotTheMove));
}

#[test]
fn one_move_per_cooldown() {
    let s = setup();
    let i = intent(&s);
    s.guard.policy__(&s.wallet, &key(&s), &tree(&s, &i));
    assert_eq!(s.guard.try_policy__(&s.wallet, &key(&s), &tree(&s, &i)), err(Error::Cooldown));
    s.env.ledger().set_timestamp(NOW + 86_400);
    s.oracle.set(&s.route.debt_asset, &UNIT, &(NOW + 86_400));
    s.oracle.set(&s.route.coll_asset, &UNIT, &(NOW + 86_400));
    let i = intent(&s);
    s.guard.policy__(&s.wallet, &key(&s), &tree(&s, &i));
}

#[test]
fn debt_already_on_b_raises_the_cap_by_exactly_that_much() {
    let s = setup();
    let coll = s.route.coll_asset.clone();
    StellarAssetClient::new(&s.env, &coll).mint(&s.wallet, &(400 * UNIT));
    s.pool_b.submit(&s.wallet, &s.wallet, &s.wallet, &vec![&s.env, req(&coll, 400 * UNIT, 2), req(&s.route.debt_asset, 100 * UNIT, 4)]);
    let r = s.pool_b.get_reserve(&s.route.debt_asset);
    let on_b = (s.pool_b.get_positions(&s.wallet).liabilities.get(r.config.index).unwrap() * r.data.d_rate + 1_000_000_000_000 - 1) / 1_000_000_000_000;
    let base = intent(&s);
    let too_high = MigrationIntent { max_dest_debt: on_b + base.repay_cap + 11, ..base.clone() };
    assert_eq!(s.guard.try_policy__(&s.wallet, &key(&s), &tree(&s, &too_high)), err(Error::BadIntent));
    let ok = MigrationIntent { max_dest_debt: on_b + base.repay_cap + 10, ..base };
    s.guard.policy__(&s.wallet, &key(&s), &tree(&s, &ok));
}

#[test]
fn only_this_policy_key_and_a_set_rule_count() {
    let s = setup();
    let i = intent(&s);
    let other = SignerKey::Policy(Address::generate(&s.env));
    assert_eq!(s.guard.try_policy__(&s.wallet, &other, &tree(&s, &i)), err(Error::WrongSigner));
    let stranger = s.env.register(MockWallet, ());
    assert_eq!(s.guard.try_policy__(&stranger, &key(&s), &tree(&s, &i)), err(Error::NoRule));
}

#[test]
fn rules_are_set_by_the_wallet_and_checked() {
    let s = setup();
    let bad = Rule { trigger_hf: SCALAR_7 / 2, min_hf_after: 1_1000000, cooldown: 86_400 };
    assert!(s.guard.try_set_rule(&s.wallet, &bad).is_err());
    s.env.set_auths(&[]); // no mocked auth: nobody but the wallet can set its rule
    let ok = Rule { trigger_hf: 1_3000000, min_hf_after: 1_2000000, cooldown: 3_600 };
    assert!(s.guard.try_set_rule(&s.wallet, &ok).is_err());
}

#[test]
fn uninstall_only_after_the_wallet_removed_the_policy() {
    let s = setup();
    let w = MockWalletClient::new(&s.env, &s.wallet);
    w.set_installed(&true);
    assert_eq!(s.guard.try_uninstall(&s.wallet), err(Error::StillInstalled));
    w.set_installed(&false);
    s.guard.uninstall(&s.wallet);
    assert_eq!(s.guard.rule(&s.wallet), None);
}

#[test]
fn a_pool_a_that_is_no_longer_active_counts_as_an_alert() {
    let s = setup();
    s.oracle.set(&s.route.coll_asset, &(2 * UNIT), &NOW); // healthy loan
    assert!(!s.guard.triggered(&s.wallet));
    s.pool_a.set_status(&4); // admin freezes pool A
    assert!(s.guard.triggered(&s.wallet));
    let i = intent(&s);
    s.guard.policy__(&s.wallet, &key(&s), &tree(&s, &i));
}
