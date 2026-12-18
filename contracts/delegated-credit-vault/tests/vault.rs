//! DelegatedCreditVault integration tests (V3 cap: 6), against the real pinned Blend V2 pool WASM.
//! 1 happy delegated spend + auth tree, 2 cap exceeded, 3 revoke + expiry, 4 stressed-HF guard, 5 privilege isolation, 6 repay + dust refund.
use blend_contract_sdk::{pool, testutils::{default_reserve_config, BlendFixture}};
use delegated_credit_vault::{Asset, Config, DelegatedCreditVault, DelegatedCreditVaultClient, Error, PriceData};
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, AuthorizedFunction, AuthorizedInvocation, BytesN as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, IntoVal, String, Symbol,
};

const NOW: u64 = 1_700_000_000;
const U: i128 = 1_0000000; // 1 USDC
const MIN_HF: i128 = 1_3000000;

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

struct S<'a> { env: Env, sponsor: Address, delegate: Address, merchant: Address, usdc: Address, pool: pool::Client<'a>, vault: DelegatedCreditVaultClient<'a> }

fn req(address: &Address, amount: i128, request_type: u32) -> pool::Request { pool::Request { address: address.clone(), amount, request_type } }

/// Pool with 10,000 USDC liquidity; the sponsor deposits 1000 collateral into a fresh vault and grants `delegate` a 50 USDC line.
/// The delegate holds no collateral and no USDC.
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
    let vault_id = env.register(DelegatedCreditVault, (Config {
        sponsor: sponsor.clone(), pool: id, debt_asset: usdc.clone(), coll_asset: coll, ref_oracle: ref_oracle.address.clone(),
        max_oracle_age: 1_800, max_deviation_bps: 100, vault_min_stress_hf: MIN_HF,
    },));
    let vault = DelegatedCreditVaultClient::new(&env, &vault_id);
    let delegate = Address::generate(&env);
    vault.deposit_collateral(&(1_000 * U));
    vault.grant_line(&delegate, &(50 * U), &500, &2_000, &MIN_HF, &true);
    env.cost_estimate().budget().reset_unlimited();
    S { merchant: Address::generate(&env), env, sponsor, delegate, usdc, pool, vault }
}

fn bal(s: &S, who: &Address) -> i128 { TokenClient::new(&s.env, &s.usdc).balance(who) }
fn contract_err(e: Error) -> Result<Result<(), soroban_sdk::ConversionError>, Result<soroban_sdk::Error, soroban_sdk::InvokeError>> {
    Err(Ok(soroban_sdk::Error::from_contract_error(e as u32)))
}
fn spend_args(s: &S, to: &Address, amount: i128) -> (Address, Address, i128, i128, u32) { (s.delegate.clone(), to.clone(), amount, 1_000 * U, 200) }
fn spend(s: &S, amount: i128) -> Result<Result<(), soroban_sdk::ConversionError>, Result<soroban_sdk::Error, soroban_sdk::InvokeError>> {
    s.vault.try_spend(&s.delegate, &s.merchant, &amount, &(1_000 * U), &200)
}
/// Debt, merchant balance and recorded spend: the three things a reverted call must leave untouched.
fn snapshot(s: &S) -> (soroban_sdk::Map<u32, i128>, i128, i128) {
    (s.pool.get_positions(&s.vault.address).liabilities, bal(s, &s.merchant), s.vault.get_line(&s.delegate).unwrap().spent)
}

#[test]
fn test_1_happy_delegated_spend_only_delegate_signs() {
    let s = setup();
    let args = spend_args(&s, &s.merchant, 20 * U);
    // Only the delegate's authorization is supplied: the sponsor never signs a spend.
    s.env.mock_auths(&[MockAuth { address: &s.delegate, invoke: &MockAuthInvoke { contract: &s.vault.address, fn_name: "spend", args: args.clone().into_val(&s.env), sub_invokes: &[] } }]);
    s.vault.spend(&args.0, &args.1, &args.2, &args.3, &args.4);
    let expected = AuthorizedInvocation {
        function: AuthorizedFunction::Contract((s.vault.address.clone(), Symbol::new(&s.env, "spend"), args.clone().into_val(&s.env))), sub_invocations: std::vec![],
    };
    assert_eq!(s.env.auths(), std::vec![(s.delegate.clone(), expected)]); // exactly one signer, one root call, nothing underneath
    assert_eq!((bal(&s, &s.merchant), bal(&s, &s.vault.address), bal(&s, &s.delegate)), (20 * U, 0, 0));
    assert_eq!(s.vault.get_line(&s.delegate).unwrap().spent, 20 * U);
    assert_eq!(s.pool.get_positions(&s.vault.address).liabilities.len(), 1);
    assert!(s.pool.get_positions(&s.delegate).collateral.is_empty() && s.pool.get_positions(&s.sponsor).collateral.is_empty());
}

#[test]
fn test_2_cap_exceeded_reverts() {
    let s = setup();
    spend(&s, 20 * U).unwrap().unwrap();
    let before = snapshot(&s);
    assert_eq!(spend(&s, 35 * U), contract_err(Error::LimitExceeded)); // 20 + 35 > 50
    assert_eq!(spend(&s, 0), contract_err(Error::LimitExceeded));
    assert_eq!(snapshot(&s), before);
    spend(&s, 30 * U).unwrap().unwrap(); // exactly the remaining 30 is fine
    assert_eq!(s.vault.get_line(&s.delegate).unwrap().spent, 50 * U);
}

#[test]
fn test_3_revoke_is_instant_and_expiry_blocks() {
    let s = setup();
    let before = snapshot(&s);
    s.vault.revoke_line(&s.delegate);
    assert_eq!(spend(&s, 10 * U), contract_err(Error::LineRevoked));
    assert_eq!(snapshot(&s), before);
    s.vault.grant_line(&s.delegate, &(50 * U), &150, &2_000, &MIN_HF, &false); // re-issued, short expiry, spent kept
    spend(&s, 10 * U).unwrap().unwrap();
    s.env.ledger().set_sequence_number(151);
    let after = snapshot(&s);
    assert_eq!(s.vault.try_spend(&s.delegate, &s.merchant, &(10 * U), &(1_000 * U), &300), contract_err(Error::LineExpired));
    assert_eq!(s.vault.try_spend(&s.delegate, &s.merchant, &(10 * U), &(1_000 * U), &150), contract_err(Error::LineExpired)); // signed tx_expiry passed
    assert_eq!(snapshot(&s), after);
}

#[test]
fn test_4_stressed_hf_guard_reverts_inside_the_dollar_cap() {
    // A 401 USDC borrow is fine for Blend's own HF (1.40) but a 20% drop gives 1.12 < 1.30, so the vault reverts it.
    let s = setup();
    s.vault.grant_line(&s.delegate, &(500 * U), &500, &2_000, &MIN_HF, &true);
    let before = snapshot(&s);
    assert_eq!(spend(&s, 401 * U), contract_err(Error::StressHf));
    assert_eq!(snapshot(&s), before);
    spend(&s, 100 * U).unwrap().unwrap(); // a smaller spend under the same line still works
}

#[test]
fn test_5_delegate_cannot_touch_collateral_or_lines_and_strangers_cannot_spend() {
    let s = setup();
    let coll_before = s.pool.get_positions(&s.vault.address).collateral;
    // Only the delegate signs; both sponsor-only calls must fail their sponsor authorization.
    let only_delegate = |f: &'static str, args: soroban_sdk::Vec<soroban_sdk::Val>| s.env.mock_auths(&[MockAuth { address: &s.delegate, invoke: &MockAuthInvoke { contract: &s.vault.address, fn_name: f, args, sub_invokes: &[] } }]);
    only_delegate("withdraw_collateral", (100 * U,).into_val(&s.env));
    assert!(s.vault.try_withdraw_collateral(&(100 * U)).is_err());
    let grant = (s.delegate.clone(), 10_000 * U, 500u32, 2_000i128, MIN_HF, true);
    only_delegate("grant_line", grant.clone().into_val(&s.env));
    assert!(s.vault.try_grant_line(&grant.0, &grant.1, &grant.2, &grant.3, &grant.4, &grant.5).is_err());
    only_delegate("revoke_line", (s.delegate.clone(),).into_val(&s.env));
    assert!(s.vault.try_revoke_line(&s.delegate).is_err());
    assert_eq!(s.pool.get_positions(&s.vault.address).collateral, coll_before);
    assert_eq!(s.vault.get_line(&s.delegate).unwrap().limit, 50 * U);
    s.env.mock_all_auths(); // control: with the sponsor's authorization the same withdrawal goes through
    s.vault.withdraw_collateral(&(100 * U));
    assert_ne!(s.pool.get_positions(&s.vault.address).collateral, coll_before);
    let stranger = Address::generate(&s.env); // no line at all
    assert_eq!(s.vault.try_spend(&stranger, &s.merchant, &(5 * U), &(1_000 * U), &200), contract_err(Error::Unauthorized));
}

#[test]
fn test_6_delegate_and_sponsor_repay_with_dust_refund() {
    let s = setup();
    spend(&s, 20 * U).unwrap().unwrap();
    let usdc = StellarAssetClient::new(&s.env, &s.usdc);
    usdc.mint(&s.delegate, &(30 * U));
    s.vault.repay(&s.delegate, &(30 * U)); // over-repay: Blend takes the debt and refunds the rest to the payer
    let paid = 30 * U - bal(&s, &s.delegate);
    assert!((20 * U..=20 * U + 1_000).contains(&paid), "payer only pays the debt, got {paid}");
    assert!(s.pool.get_positions(&s.vault.address).liabilities.is_empty());
    assert_eq!(bal(&s, &s.vault.address), 0);
    spend(&s, 10 * U).unwrap().unwrap(); // the line keeps working after the vault is cleared
    usdc.mint(&s.sponsor, &(15 * U));
    s.vault.repay(&s.sponsor, &(15 * U));
    assert!((5 * U - 1_000..=5 * U).contains(&bal(&s, &s.sponsor)) && s.pool.get_positions(&s.vault.address).liabilities.is_empty());
    assert_eq!(bal(&s, &s.vault.address), 0);
}
