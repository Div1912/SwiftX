//! Integration tests (cap 15, Div 2026-12-17). #1-#4 P0, #5-#9 intent v2 guards, #10-#15 P2 security.
use blend_contract_sdk::{
    pool,
    testutils::{default_reserve_config, BlendFixture},
};
use flash_receiver::{FlashCtx, FlashReceiver, FlashReceiverClient};
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, AuthorizedFunction, AuthorizedInvocation, BytesN as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, IntoVal, String, Symbol,
    xdr::{ScErrorCode, ScErrorType},
};
use switch_router::{Asset, Config, Error, MigrationIntent, PriceData, SwitchRouter, SwitchRouterClient};

const NOW: u64 = 1_700_000_000;
const MAX_AGE: u64 = 1_800;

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

struct Setup<'a> {
    env: Env,
    borrower: Address,
    usdc: Address,
    coll: Address,
    oracle: MockOracleClient<'a>,   // pool B's oracle
    oracle_a: MockOracleClient<'a>, // pool A's oracle
    ref_oracle: MockOracleClient<'a>,
    pool_a: pool::Client<'a>,
    pool_b: pool::Client<'a>,
    router: SwitchRouterClient<'a>,
    receiver: Address,
}

fn new_pool<'a>(env: &Env, blend: &BlendFixture, admin: &Address, oracle: &Address, assets: [&Address; 2]) -> pool::Client<'a> {
    let id = blend.pool_factory.deploy(
        admin,
        &String::from_str(env, "p"),
        &BytesN::<32>::random(env),
        oracle,
        &0_1000000,
        &4,
        &1_0000000,
    );
    let p = pool::Client::new(env, &id);
    for a in assets {
        p.queue_set_reserve(a, &default_reserve_config());
        p.set_reserve(a);
    }
    blend.backstop.deposit(admin, &id, &50_000_0000000);
    p.set_status(&3);
    p.update_status();
    p
}

fn req(address: &Address, amount: i128, request_type: u32) -> pool::Request {
    pool::Request { address: address.clone(), amount, request_type }
}

fn setup<'a>() -> Setup<'a> {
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
        o.set(&usdc, &1_0000000, &NOW);
        o.set(&coll, &1_0000000, &NOW);
        o
    };
    let (oracle, oracle_a, ref_oracle) = (mk(), mk(), mk());
    let pool_a = new_pool(&env, &blend, &admin, &oracle_a.address, [&usdc, &coll]);
    let pool_b = new_pool(&env, &blend, &admin, &oracle.address, [&usdc, &coll]);

    // Lender gives both pools USDC liquidity.
    let lender = Address::generate(&env);
    StellarAssetClient::new(&env, &usdc).mint(&lender, &20_000_0000000);
    for p in [&pool_a, &pool_b] {
        p.submit(&lender, &lender, &lender, &vec![&env, req(&usdc, 10_000_0000000, 0)]);
    }

    // Borrower: 1000 collateral on A, borrow 300 USDC, then spend it (0 free USDC left).
    let borrower = Address::generate(&env);
    StellarAssetClient::new(&env, &coll).mint(&borrower, &1_000_0000000);
    pool_a.submit(&borrower, &borrower, &borrower, &vec![&env, req(&coll, 1_000_0000000, 2), req(&usdc, 300_0000000, 4)]);
    TokenClient::new(&env, &usdc).transfer(&borrower, &lender, &300_0000000);

    let receiver = Address::generate(&env);
    let router_id = env.register(
        SwitchRouter,
        (Config {
            pool_a: pool_a.address.clone(),
            pool_b: pool_b.address.clone(),
            debt_asset: usdc.clone(),
            coll_asset: coll.clone(),
            ref_oracle: ref_oracle.address.clone(),
            receiver: receiver.clone(),
            max_oracle_age: MAX_AGE,
            max_deviation_bps: 100,
        },),
    );
    env.register_at(&receiver, FlashReceiver, (router_id.clone(), pool_a.address.clone(), pool_b.address.clone()));
    let router = SwitchRouterClient::new(&env, &router_id);
    env.cost_estimate().budget().reset_unlimited();
    Setup { env, borrower, usdc, coll, oracle, oracle_a, ref_oracle, pool_a, pool_b, router, receiver }
}

fn intent(s: &Setup) -> MigrationIntent {
    MigrationIntent {
        borrower: s.borrower.clone(),
        source_pool: s.pool_a.address.clone(),
        dest_pool: s.pool_b.address.clone(),
        repay_cap: 300_0000100, // debt + small buffer; over-repay is refunded to borrower
        withdraw_cap: 1_000_0000000,
        deposit: 1_000_0000000,
        expiry_ledger: 200,
        min_hf: 1_1000000,
        max_dest_debt: 301_0000000,
    }
}

#[test]
fn test_1_happy_migration_a_to_b() {
    let s = setup();
    assert_eq!(TokenClient::new(&s.env, &s.usdc).balance(&s.borrower), 0);
    s.router.migrate(&intent(&s));

    let a = s.pool_a.get_positions(&s.borrower);
    assert!(a.liabilities.is_empty(), "source debt must be 0");
    assert!(a.collateral.is_empty(), "source collateral moved out");
    let b = s.pool_b.get_positions(&s.borrower);
    assert!(b.liabilities.get(0).unwrap_or(0) > 0, "debt now on B");
    assert!(b.collateral.get(1).unwrap_or(0) > 0, "collateral now on B");
    for t in [&s.usdc, &s.coll] {
        let tc = TokenClient::new(&s.env, t);
        assert_eq!(tc.balance(&s.router.address), 0);
        assert_eq!(tc.balance(&s.receiver), 0);
    }
    assert_eq!(TokenClient::new(&s.env, &s.coll).balance(&s.borrower), 0);
}

#[test]
fn test_2_bad_dest_oracle_reverts() {
    let s = setup();
    let before_a = s.pool_a.get_positions(&s.borrower);
    s.oracle.set(&s.coll, &1_0000000, &(NOW - MAX_AGE - 1)); // stale collateral price
    assert_eq!(s.router.try_migrate(&intent(&s)), Err(Ok(soroban_sdk::Error::from_contract_error(Error::BadOracle as u32))));
    assert_eq!(s.pool_a.get_positions(&s.borrower), before_a);
    assert!(s.pool_b.get_positions(&s.borrower).liabilities.is_empty());
}

#[test]
fn test_3_unauthorized_exec_op_reverts() {
    let s = setup();
    let rc = FlashReceiverClient::new(&s.env, &s.receiver);
    let i = intent(&s);
    // A real ctx is stored (router auth mocked), then exec_op is called directly instead of by pool B.
    rc.prepare(&FlashCtx {
        borrower: s.borrower.clone(),
        debt_asset: s.usdc.clone(),
        coll_asset: s.coll.clone(),
        repay: i.repay_cap,
        withdraw: i.withdraw_cap,
    });
    let before_a = s.pool_a.get_positions(&s.borrower);
    s.env.set_auths(&[]); // no mocked auth: only pool B as direct invoker passes pool_b.require_auth()
    // Host log: "Unauthorized function call for address <pool B>"; try_ surfaces it as (Context, InvalidAction).
    let auth_err = soroban_sdk::Error::from_type_and_code(ScErrorType::Context, ScErrorCode::InvalidAction);
    assert_eq!(rc.try_exec_op(&s.borrower, &s.usdc, &i.repay_cap, &0), Err(Ok(auth_err)));
    assert_eq!(s.pool_a.get_positions(&s.borrower), before_a);
}

#[test]
fn test_4_low_dest_liquidity_reverts() {
    let s = setup();
    // Whale takes B to 94% utilization; flash-borrowing R would push it past max_util (95%).
    let whale = Address::generate(&s.env);
    StellarAssetClient::new(&s.env, &s.coll).mint(&whale, &20_000_0000000);
    s.pool_b.submit(&whale, &whale, &whale, &vec![&s.env, req(&s.coll, 20_000_0000000, 2), req(&s.usdc, 9_400_0000000, 4)]);
    let before_a = s.pool_a.get_positions(&s.borrower);
    assert!(s.router.try_migrate(&intent(&s)).is_err());
    assert_eq!(s.pool_a.get_positions(&s.borrower), before_a);
    assert!(s.pool_b.get_positions(&s.borrower).liabilities.is_empty());
}

fn contract_err(e: Error) -> Result<Result<(), soroban_sdk::ConversionError>, Result<soroban_sdk::Error, soroban_sdk::InvokeError>> {
    Err(Ok(soroban_sdk::Error::from_contract_error(e as u32)))
}

fn assert_unchanged(s: &Setup, before_a: &pool::Positions) {
    assert_eq!(&s.pool_a.get_positions(&s.borrower), before_a);
    assert!(s.pool_b.get_positions(&s.borrower).liabilities.is_empty());
}

#[test]
fn test_5_expired_intent_reverts() {
    let s = setup();
    let before_a = s.pool_a.get_positions(&s.borrower);
    s.env.ledger().set_sequence_number(201);
    assert_eq!(s.router.try_migrate(&intent(&s)), contract_err(Error::Expired));
    assert_unchanged(&s, &before_a);
}

#[test]
fn test_6_user_min_hf_enforced() {
    let s = setup();
    let before_a = s.pool_a.get_positions(&s.borrower);
    let mut i = intent(&s);
    i.min_hf = 2_0000000; // resulting HF on B is ~1.87
    assert_eq!(s.router.try_migrate(&i), contract_err(Error::HfTooLow));
    assert_unchanged(&s, &before_a);
}

#[test]
fn test_7_max_dest_debt_enforced() {
    let s = setup();
    let before_a = s.pool_a.get_positions(&s.borrower);
    let mut i = intent(&s);
    i.max_dest_debt = 299_0000000; // new debt on B is ~300
    assert_eq!(s.router.try_migrate(&i), contract_err(Error::DestDebtTooHigh));
    assert_unchanged(&s, &before_a);
}

#[test]
fn test_8_dest_oracle_deviation_from_ref_reverts() {
    let s = setup();
    let before_a = s.pool_a.get_positions(&s.borrower);
    s.oracle.set(&s.coll, &1_0200000, &NOW); // B's oracle 2% above the independent oracle (cap 1%)
    assert_eq!(s.router.try_migrate(&intent(&s)), contract_err(Error::OracleDeviation));
    assert_unchanged(&s, &before_a);
}

#[test]
fn test_9_stale_source_oracle_still_evacuates() {
    let s = setup();
    // Source oracle is stale for the router (> max age) and off by 5%: still allowed, only reported.
    s.oracle_a.set(&s.coll, &1_0500000, &(NOW - MAX_AGE - 1));
    s.router.migrate(&intent(&s));
    assert!(s.pool_a.get_positions(&s.borrower).liabilities.is_empty());
    assert!(s.pool_b.get_positions(&s.borrower).liabilities.get(0).unwrap_or(0) > 0);
    let _ = &s.ref_oracle;
}


/// Advance time and give every oracle a fresh price at the new time (prices unchanged).
fn advance(s: &Setup, secs: u64) {
    let now = s.env.ledger().timestamp() + secs;
    s.env.ledger().set_timestamp(now);
    for o in [&s.oracle, &s.oracle_a, &s.ref_oracle] {
        o.set(&s.usdc, &1_0000000, &now);
        o.set(&s.coll, &1_0000000, &now);
    }
}

#[test]
fn test_10_exact_nested_auth_tree() {
    let s = setup();
    let i = intent(&s);
    s.router.migrate(&i);
    let e = &s.env;
    let call = |c: &Address, f: &str, args: soroban_sdk::Vec<soroban_sdk::Val>, sub: std::vec::Vec<AuthorizedInvocation>| AuthorizedInvocation {
        function: AuthorizedFunction::Contract((c.clone(), Symbol::new(e, f), args)),
        sub_invocations: sub,
    };
    let flash = pool::FlashLoan { amount: i.repay_cap, asset: s.usdc.clone(), contract: s.receiver.clone() };
    let supply = vec![e, req(&s.coll, i.deposit, 2)];
    let repay = vec![e, req(&s.usdc, i.repay_cap, 5), req(&s.coll, i.withdraw_cap, 3)];
    let expected = call(&s.router.address, "migrate", (i.clone(),).into_val(e), std::vec![
        // Exact S to B, short expiry bucket; never unlimited.
        call(&s.coll, "approve", (s.borrower.clone(), s.pool_b.address.clone(), i.deposit, 2000u32).into_val(e), std::vec![]),
        call(&s.pool_b.address, "flash_loan", (s.borrower.clone(), flash, supply).into_val(e), std::vec![
            // Inside the callback: A repays R and releases W, spender = receiver, refund + collateral to borrower.
            call(&s.pool_a.address, "submit", (s.borrower.clone(), s.receiver.clone(), s.borrower.clone(), repay).into_val(e), std::vec![]),
        ]),
    ]);
    // Only the borrower signs, and exactly this tree (no other address, no extra call).
    assert_eq!(s.env.auths(), std::vec![(s.borrower.clone(), expected)]);
}

#[test]
fn test_11_interest_drift_within_buffer_ok_beyond_cap_reverts() {
    // Within the quote buffer (10 bps): one day of interest is covered, source debt ends at exactly 0.
    let s = setup();
    advance(&s, 86_400);
    let debt = s.pool_a.get_positions(&s.borrower).liabilities.get(0).unwrap();
    let mut i = intent(&s);
    i.repay_cap = 300_0000000 + 300_0000000 / 1_000 + 1;
    i.max_dest_debt = i.repay_cap + 10;
    s.router.migrate(&i);
    assert!(s.pool_a.get_positions(&s.borrower).liabilities.is_empty(), "source debt must be 0 after drift");
    assert!(debt > 0);
    for t in [&s.usdc, &s.coll] {
        assert_eq!(TokenClient::new(&s.env, t).balance(&s.router.address), 0);
        assert_eq!(TokenClient::new(&s.env, t).balance(&s.receiver), 0);
    }

    // Beyond the cap: a year of interest makes debt > repay_cap, so the whole migration reverts, nothing moves.
    let s = setup();
    advance(&s, 365 * 86_400);
    let before_a = s.pool_a.get_positions(&s.borrower);
    assert!(s.router.try_migrate(&intent(&s)).is_err());
    assert_unchanged(&s, &before_a);
}

#[test]
fn test_12_dest_oracle_manipulation_spike_reverts() {
    // B's oracle suddenly prices the debt asset 50% lower (debt looks cheap, HF looks great): blocked.
    let s = setup();
    let before_a = s.pool_a.get_positions(&s.borrower);
    s.oracle.set(&s.usdc, &0_5000000, &NOW);
    assert_eq!(s.router.try_migrate(&intent(&s)), contract_err(Error::OracleDeviation));
    assert_unchanged(&s, &before_a);
    // A move of exactly the allowed 1% is not treated as manipulation.
    s.oracle.set(&s.usdc, &1_0100000, &NOW);
    s.router.migrate(&intent(&s));
    assert!(s.pool_a.get_positions(&s.borrower).liabilities.is_empty());
}

#[test]
fn test_13_exec_op_replay_and_intent_replay_rejected() {
    let s = setup();
    let i = intent(&s);
    s.router.migrate(&i);
    let b_debt = s.pool_b.get_positions(&s.borrower).liabilities.get(0).unwrap();
    // The flash context is single-use: replaying the callback (even with pool B's auth) finds no ctx.
    let rc = FlashReceiverClient::new(&s.env, &s.receiver);
    let no_ctx = soroban_sdk::Error::from_contract_error(flash_receiver::RecvError::NoCtx as u32);
    assert_eq!(rc.try_exec_op(&s.borrower, &s.usdc, &i.repay_cap, &0), Err(Ok(no_ctx)));
    // Replaying the same intent cannot move or double the debt.
    assert!(s.router.try_migrate(&i).is_err());
    assert_eq!(s.pool_b.get_positions(&s.borrower).liabilities.get(0).unwrap(), b_debt);
}

#[test]
fn test_14_allowances_end_at_zero() {
    let s = setup();
    s.router.migrate(&intent(&s));
    let (coll, usdc) = (TokenClient::new(&s.env, &s.coll), TokenClient::new(&s.env, &s.usdc));
    assert_eq!(coll.allowance(&s.borrower, &s.pool_b.address), 0, "B used exactly S");
    assert_eq!(coll.allowance(&s.borrower, &s.router.address), 0);
    assert_eq!(usdc.allowance(&s.borrower, &s.router.address), 0);
    assert_eq!(usdc.allowance(&s.receiver, &s.pool_a.address), 0);
    assert_eq!(coll.allowance(&s.receiver, &s.pool_b.address), 0);
}

#[test]
fn test_15_over_repay_refunded_to_borrower() {
    let s = setup();
    let usdc = TokenClient::new(&s.env, &s.usdc);
    assert_eq!(usdc.balance(&s.borrower), 0);
    let mut i = intent(&s);
    i.repay_cap = 350_0000000; // 50 USDC more than the debt
    i.max_dest_debt = 351_0000000;
    s.router.migrate(&i);
    assert!(s.pool_a.get_positions(&s.borrower).liabilities.is_empty());
    let refund = usdc.balance(&s.borrower);
    assert!(refund > 49_9999000 && refund <= 50_0000000, "refund {refund} must be the over-repay, to the borrower");
    assert_eq!(usdc.balance(&s.router.address), 0);
    assert_eq!(usdc.balance(&s.receiver), 0);
}
