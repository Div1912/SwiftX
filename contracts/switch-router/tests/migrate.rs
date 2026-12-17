//! P0 integration tests (max 4 ever): #1 happy A -> B, #2 bad dest oracle.
use blend_contract_sdk::{
    pool,
    testutils::{default_reserve_config, BlendFixture},
};
use flash_receiver::FlashReceiver;
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, BytesN as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, String,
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
    oracle: MockOracleClient<'a>,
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

    let oracle = MockOracleClient::new(&env, &env.register(MockOracle, ()));
    oracle.set(&usdc, &1_0000000, &NOW);
    oracle.set(&coll, &1_0000000, &NOW);
    let pool_a = new_pool(&env, &blend, &admin, &oracle.address, [&usdc, &coll]);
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
            oracle: oracle.address.clone(),
            receiver: receiver.clone(),
            max_oracle_age: MAX_AGE,
        },),
    );
    env.register_at(&receiver, FlashReceiver, (router_id.clone(), pool_a.address.clone(), pool_b.address.clone()));
    let router = SwitchRouterClient::new(&env, &router_id);
    Setup { env, borrower, usdc, coll, oracle, pool_a, pool_b, router, receiver }
}

fn intent(s: &Setup) -> MigrationIntent {
    MigrationIntent {
        borrower: s.borrower.clone(),
        source_pool: s.pool_a.address.clone(),
        dest_pool: s.pool_b.address.clone(),
        repay_cap: 300_0000100, // debt + small buffer; over-repay is refunded to borrower
        withdraw_cap: 1_000_0000000,
        deposit: 1_000_0000000,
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
