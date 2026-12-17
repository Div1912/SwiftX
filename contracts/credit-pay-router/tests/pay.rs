//! CreditPayRouter integration tests (V2 cap: 6). 1 happy mixed pay + exact auth tree, 2 stressed-HF revert,
//! 3 stale/deviating oracle, 4 expired + no signature, 5 failed transfer rolls the borrow back, 6 zero-cash pay.
use blend_contract_sdk::{pool, testutils::{default_reserve_config, BlendFixture}};
use credit_pay_router::{Asset, Config, CreditPayIntent, CreditPayRouter, CreditPayRouterClient, Error, PriceData};
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, AuthorizedFunction, AuthorizedInvocation, BytesN as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, IntoVal, String, Symbol,
};

const NOW: u64 = 1_700_000_000;
const U: i128 = 1_0000000; // 1 USDC

#[contract]
pub struct MockOracle;
#[contractimpl]
impl MockOracle {
    pub fn set(env: Env, asset: Address, price: i128, timestamp: u64) { env.storage().instance().set(&asset, &PriceData { price, timestamp }); }
    pub fn decimals(_env: Env) -> u32 { 7 }
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        match asset { Asset::Stellar(a) => env.storage().instance().get(&a), Asset::Other(_) => None }
    }
}

struct S<'a> {
    env: Env, borrower: Address, recipient: Address, usdc: Address,
    oracle: MockOracleClient<'a>, ref_oracle: MockOracleClient<'a>, pool: pool::Client<'a>, router: CreditPayRouterClient<'a>,
}

fn req(address: &Address, amount: i128, request_type: u32) -> pool::Request { pool::Request { address: address.clone(), amount, request_type } }

/// Borrower: 1000 collateral on the pool, no debt, 20 USDC cash. Pool has 10,000 USDC liquidity.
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
    let mk = || {
        let o = MockOracleClient::new(&env, &env.register(MockOracle, ()));
        o.set(&usdc, &U, &NOW);
        o.set(&coll, &U, &NOW);
        o
    };
    let (oracle, ref_oracle) = (mk(), mk());
    let id = blend.pool_factory.deploy(&admin, &String::from_str(&env, "p"), &BytesN::<32>::random(&env), &oracle.address, &0_1000000, &4, &1_0000000);
    let pool = pool::Client::new(&env, &id);
    for a in [&usdc, &coll] {
        pool.queue_set_reserve(a, &default_reserve_config());
        pool.set_reserve(a);
    }
    blend.backstop.deposit(&admin, &id, &50_000_0000000);
    pool.set_status(&3);
    pool.update_status();
    let lender = Address::generate(&env);
    StellarAssetClient::new(&env, &usdc).mint(&lender, &(10_000 * U));
    pool.submit(&lender, &lender, &lender, &vec![&env, req(&usdc, 10_000 * U, 0)]);
    let borrower = Address::generate(&env);
    StellarAssetClient::new(&env, &coll).mint(&borrower, &(1_000 * U));
    pool.submit(&borrower, &borrower, &borrower, &vec![&env, req(&coll, 1_000 * U, 2)]);
    StellarAssetClient::new(&env, &usdc).mint(&borrower, &(20 * U));
    let router_id = env.register(CreditPayRouter, (Config {
        pool: id, debt_asset: usdc.clone(), coll_asset: coll, ref_oracle: ref_oracle.address.clone(), max_oracle_age: 1_800, max_deviation_bps: 100,
    },));
    let router = CreditPayRouterClient::new(&env, &router_id);
    env.cost_estimate().budget().reset_unlimited();
    S { recipient: Address::generate(&env), env, borrower, usdc, oracle, ref_oracle, pool, router }
}

fn intent(s: &S, cash: i128, borrow: i128) -> CreditPayIntent {
    CreditPayIntent {
        borrower: s.borrower.clone(), recipient: s.recipient.clone(), pool: s.pool.address.clone(), debt_asset: s.usdc.clone(),
        payment_amount: cash + borrow, cash_amount: cash, borrow_amount: borrow, max_final_debt: borrow + U,
        shock_bps: 2_000, min_stress_hf: 1_3000000, expiry_ledger: 200,
    }
}
fn bal(s: &S, who: &Address) -> i128 { TokenClient::new(&s.env, &s.usdc).balance(who) }
fn contract_err(e: Error) -> Result<Result<(), soroban_sdk::ConversionError>, Result<soroban_sdk::Error, soroban_sdk::InvokeError>> {
    Err(Ok(soroban_sdk::Error::from_contract_error(e as u32)))
}
fn nothing_happened(s: &S) {
    assert!(s.pool.get_positions(&s.borrower).liabilities.is_empty(), "no debt");
    assert_eq!((bal(s, &s.recipient), bal(s, &s.borrower), bal(s, &s.router.address)), (0, 20 * U, 0));
}

#[test]
fn test_1_happy_mixed_pay_exact_auth_and_zero_router_delta() {
    let s = setup();
    let i = intent(&s, 20 * U, 20 * U); // pay 40: 20 from cash, 20 borrowed
    s.router.borrow_and_pay(&i);
    let e = &s.env;
    let call = |c: &Address, f: &str, args: soroban_sdk::Vec<soroban_sdk::Val>| AuthorizedInvocation {
        function: AuthorizedFunction::Contract((c.clone(), Symbol::new(e, f), args)), sub_invocations: std::vec![],
    };
    let expected = AuthorizedInvocation {
        function: AuthorizedFunction::Contract((s.router.address.clone(), Symbol::new(e, "borrow_and_pay"), (i.clone(),).into_val(e))),
        sub_invocations: std::vec![
            call(&s.pool.address, "submit", (s.borrower.clone(), s.borrower.clone(), s.borrower.clone(), vec![e, req(&s.usdc, 20 * U, 4)]).into_val(e)),
            call(&s.usdc, "transfer", (s.borrower.clone(), s.recipient.clone(), 40 * U).into_val(e)),
        ],
    };
    assert_eq!(s.env.auths(), std::vec![(s.borrower.clone(), expected)]); // only the borrower signs, exactly this tree
    assert_eq!((bal(&s, &s.recipient), bal(&s, &s.borrower), bal(&s, &s.router.address)), (40 * U, 0, 0));
    let p = s.pool.get_positions(&s.borrower);
    assert_eq!(p.collateral.get(1).unwrap_or(0) + p.collateral.get(0).unwrap_or(0) > 0, true);
    assert_eq!(p.liabilities.len(), 1);
}

#[test]
fn test_2_stressed_hf_over_budget_reverts() {
    // Borrow ~402: Blend's own HF is 1.40 (allowed), but a 20% price drop gives 1.12 < 1.30, so the router reverts.
    let s = setup();
    assert_eq!(s.router.try_borrow_and_pay(&intent(&s, 0, 401 * U)), contract_err(Error::StressHf));
    nothing_happened(&s);
}

#[test]
fn test_3_stale_or_deviating_oracle_reverts() {
    let s = setup();
    s.oracle.set(&s.usdc, &U, &(NOW - 3_600)); // pool oracle older than max age
    assert_eq!(s.router.try_borrow_and_pay(&intent(&s, 0, 10 * U)), contract_err(Error::BadOracle));
    s.oracle.set(&s.usdc, &U, &NOW);
    s.ref_oracle.set(&s.usdc, &1_1000000, &NOW); // pool price 9% away from the independent oracle
    assert_eq!(s.router.try_borrow_and_pay(&intent(&s, 0, 10 * U)), contract_err(Error::OracleDeviation));
    nothing_happened(&s);
}

#[test]
fn test_4_expired_intent_and_missing_signature_revert() {
    let s = setup();
    let mut i = intent(&s, 0, 10 * U);
    i.expiry_ledger = 99; // current ledger is 100
    assert_eq!(s.router.try_borrow_and_pay(&i), contract_err(Error::Expired));
    s.env.set_auths(&[]); // nobody signed: the borrower's authorization is required
    assert!(s.router.try_borrow_and_pay(&intent(&s, 0, 10 * U)).is_err());
    nothing_happened(&s);
}

#[test]
fn test_5_failed_transfer_rolls_the_borrow_back() {
    // Claims 30 cash but the wallet holds 20: the borrow succeeds, the payment transfer fails, everything reverts.
    let s = setup();
    assert!(s.router.try_borrow_and_pay(&intent(&s, 30 * U, 10 * U)).is_err());
    nothing_happened(&s);
}

#[test]
fn test_6_zero_cash_pay_is_all_credit() {
    let s = setup();
    s.router.borrow_and_pay(&intent(&s, 0, 25 * U));
    assert_eq!((bal(&s, &s.recipient), bal(&s, &s.borrower), bal(&s, &s.router.address)), (25 * U, 20 * U, 0));
    assert_eq!(s.pool.get_positions(&s.borrower).liabilities.len(), 1);
}
