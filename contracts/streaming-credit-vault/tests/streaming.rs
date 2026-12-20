//! StreamingCreditVault invariants against the real pinned Blend V2 pool WASM.
//! 1 vesting caps the draw and only the employee signs, 2 soft and hard termination, 3 no silent overwrite + roll_cycle, 4 stressed HF.
use blend_contract_sdk::{pool, testutils::{default_reserve_config, BlendFixture}};
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, BytesN as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, IntoVal, String,
};
use streaming_credit_vault::{Asset, Config, Error, PriceData, StreamingCreditVault, StreamingCreditVaultClient};

const NOW: u64 = 1_700_000_000;
const U: i128 = 1_0000000;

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

struct S<'a> { env: Env, employee: Address, shop: Address, usdc: Address, pool: pool::Client<'a>, vault: StreamingCreditVaultClient<'a> }

fn req(address: &Address, amount: i128, request_type: u32) -> pool::Request { pool::Request { address: address.clone(), amount, request_type } }

/// Pool with 10,000 USDC, a vault holding 1000 collateral, ledger 100.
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
    let sponsor = Address::generate(&env);
    StellarAssetClient::new(&env, &coll).mint(&sponsor, &(1_000 * U));
    let vault_id = env.register(StreamingCreditVault, (Config {
        sponsor, pool: id, debt_asset: usdc.clone(), coll_asset: coll, ref_oracle: ref_oracle.address.clone(),
        max_oracle_age: 1_800, max_deviation_bps: 100, vault_min_stress_hf: 1_3000000, shock_bps: 2_000,
    },));
    let vault = StreamingCreditVaultClient::new(&env, &vault_id);
    vault.deposit_collateral(&(1_000 * U));
    env.cost_estimate().budget().reset_unlimited();
    S { employee: Address::generate(&env), shop: Address::generate(&env), env, usdc, pool, vault }
}

type Call = Result<Result<(), soroban_sdk::ConversionError>, Result<soroban_sdk::Error, soroban_sdk::InvokeError>>;
fn err(e: Error) -> Call { Err(Ok(soroban_sdk::Error::from_contract_error(e as u32))) }
fn memo(s: &S) -> BytesN<32> { BytesN::from_array(&s.env, &[7; 32]) }
fn draw(s: &S, amount: i128) -> Call { s.vault.try_draw(&s.employee, &s.shop, &amount, &(1_000 * U), &10_000, &memo(s)) }
fn ledger(s: &S, n: u32) { s.env.ledger().set_sequence_number(n); }
fn bal(s: &S, who: &Address) -> i128 { TokenClient::new(&s.env, &s.usdc).balance(who) }
/// 100 USDC vesting from ledger 100 to 1100, cliff at 200.
fn stream(s: &S) { s.vault.create_stream(&s.employee, &(100 * U), &100, &200, &1_100); }

#[test]
fn test_1_only_vested_money_can_be_drawn() {
    let s = setup();
    stream(&s);
    ledger(&s, 199); // before the cliff
    assert_eq!(draw(&s, 1), err(Error::ExceedsVested));
    ledger(&s, 600); // half way: 50 USDC earned
    assert_eq!(s.vault.quote_available(&s.employee).available_now, 50 * U);
    let args = (s.employee.clone(), s.shop.clone(), 30 * U, 1_000 * U, 10_000u32, memo(&s));
    s.env.mock_auths(&[MockAuth { address: &s.employee, invoke: &MockAuthInvoke { contract: &s.vault.address, fn_name: "draw", args: args.clone().into_val(&s.env), sub_invokes: &[] } }]);
    s.vault.draw(&args.0, &args.1, &args.2, &args.3, &args.4, &args.5);
    assert_eq!(s.env.auths().len(), 1); // the employee alone signs
    assert_eq!((bal(&s, &s.shop), bal(&s, &s.vault.address), bal(&s, &s.employee)), (30 * U, 0, 0));
    s.env.mock_all_auths();
    let debt = s.pool.get_positions(&s.vault.address).liabilities;
    assert_eq!(draw(&s, 20 * U + 1), err(Error::ExceedsVested));
    assert_eq!((bal(&s, &s.shop), s.pool.get_positions(&s.vault.address).liabilities), (30 * U, debt));
    draw(&s, 20 * U).unwrap().unwrap();
    assert_eq!(s.vault.get_stream(&s.employee).unwrap().drawn, 50 * U);
}

#[test]
fn test_2_soft_termination_keeps_earned_hard_revoke_keeps_nothing() {
    let s = setup();
    stream(&s);
    ledger(&s, 500); // 40 earned
    s.vault.terminate_stream(&s.employee, &true);
    ledger(&s, 1_100); // the cycle has ended, but vesting stopped at termination
    assert_eq!(s.vault.quote_available(&s.employee).available_now, 40 * U);
    assert_eq!(draw(&s, 40 * U + 1), err(Error::ExceedsVested));
    draw(&s, 15 * U).unwrap().unwrap();
    s.vault.terminate_stream(&s.employee, &false);
    assert_eq!(draw(&s, 1), err(Error::LineRevoked));
    assert_eq!(s.vault.quote_available(&s.employee).available_now, 0);
}

#[test]
fn test_3_no_silent_overwrite_and_roll_cycle_resets() {
    let s = setup();
    stream(&s);
    ledger(&s, 1_100);
    draw(&s, 60 * U).unwrap().unwrap();
    assert_eq!(s.vault.try_create_stream(&s.employee, &(500 * U), &1_100, &1_100, &2_100), err(Error::BadParams));
    assert_eq!(s.vault.get_stream(&s.employee).unwrap().drawn, 60 * U);
    s.vault.terminate_stream(&s.employee, &true);
    s.vault.roll_cycle(&s.employee, &(80 * U), &1_100, &1_100, &2_100);
    let l = s.vault.get_stream(&s.employee).unwrap();
    assert_eq!((l.drawn, l.frozen_cap, l.active, l.cycle_id, l.total_allocation), (0, None, true, 2, 80 * U));
    assert_eq!(s.vault.try_roll_cycle(&s.employee, &(80 * U), &2_000, &1_900, &2_100), err(Error::BadParams)); // cliff before start
}

#[test]
fn test_4_stressed_hf_holds_even_for_earned_money_and_capacity_says_so() {
    let s = setup();
    s.vault.create_stream(&s.employee, &(2_000 * U), &50, &50, &100); // fully vested
    let q = s.vault.quote_available(&s.employee);
    assert!(q.available_now == 2_000 * U && q.vault_safe_capacity > 100 * U && q.vault_safe_capacity < 600 * U);
    assert_eq!(draw(&s, q.vault_safe_capacity + 5 * U), err(Error::StressHf));
    assert_eq!((bal(&s, &s.shop), s.vault.get_stream(&s.employee).unwrap().drawn), (0, 0));
    draw(&s, q.vault_safe_capacity - U).unwrap().unwrap();
}
