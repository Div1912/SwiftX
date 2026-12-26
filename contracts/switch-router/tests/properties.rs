//! Property tests for SwitchRouter.migrate: many random loans, prices and intents on the real Blend V2 pool code.
//! A seeded generator (no extra crates) makes every run the same, so a failure prints a case that reproduces.
//! Properties, for every case:
//!  P1 a valid intent moves the whole loan: no debt or collateral left on A, collateral on B equals `deposit`,
//!     debt on B is at most `repay_cap`, the borrower ends with at least the USDC they started with,
//!     and the router and receiver hold no tokens.
//!  P2 a broken intent reverts and changes nothing on A, on B or in the borrower's wallet.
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
use switch_router::{Asset, Config, MigrationIntent, PriceData, SwitchRouter, SwitchRouterClient};

const NOW: u64 = 1_700_000_000;
const UNIT: i128 = 10_000_000;
const CASES: u64 = 24;

#[contract]
pub struct MockOracle;

#[contractimpl]
impl MockOracle {
    pub fn set(env: Env, asset: Address, price: i128) {
        env.storage().instance().set(&asset, &PriceData { price, timestamp: NOW });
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

/// xorshift64*: tiny, seeded, good enough to spread test cases.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
    fn range(&mut self, lo: i128, hi: i128) -> i128 {
        lo + (self.next() % ((hi - lo) as u64 + 1)) as i128
    }
}

#[derive(Debug, Clone, Copy)]
struct Case {
    coll: i128,       // whole collateral tokens supplied on A
    borrow_pct: i128, // debt as % of the collateral value (Blend default factors allow about 56%)
    price: i128,      // collateral price in USDC, 7 decimals
}

struct World<'a> {
    env: Env,
    borrower: Address,
    usdc: Address,
    coll: Address,
    pool_a: pool::Client<'a>,
    pool_b: pool::Client<'a>,
    router: SwitchRouterClient<'a>,
    receiver: Address,
    debt: i128,
}

fn new_pool<'a>(env: &Env, blend: &BlendFixture, admin: &Address, oracle: &Address, assets: [&Address; 2]) -> pool::Client<'a> {
    let id = blend.pool_factory.deploy(admin, &String::from_str(env, "p"), &BytesN::<32>::random(env), oracle, &0_1000000, &4, &1_0000000);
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

fn world<'a>(c: Case) -> World<'a> {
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
    oracle.set(&usdc, &UNIT);
    oracle.set(&coll, &c.price);
    // One oracle for both pools and the reference: these properties are about amounts, not oracle checks.
    let pool_a = new_pool(&env, &blend, &admin, &oracle.address, [&usdc, &coll]);
    let pool_b = new_pool(&env, &blend, &admin, &oracle.address, [&usdc, &coll]);

    let lender = Address::generate(&env);
    StellarAssetClient::new(&env, &usdc).mint(&lender, &(2_000_000 * UNIT));
    for p in [&pool_a, &pool_b] {
        p.submit(&lender, &lender, &lender, &vec![&env, req(&usdc, 1_000_000 * UNIT, 0)]);
    }
    let borrower = Address::generate(&env);
    let coll_amount = c.coll * UNIT;
    let debt = coll_amount * c.price / UNIT * c.borrow_pct / 100;
    StellarAssetClient::new(&env, &coll).mint(&borrower, &coll_amount);
    pool_a.submit(&borrower, &borrower, &borrower, &vec![&env, req(&coll, coll_amount, 2), req(&usdc, debt, 4)]);
    TokenClient::new(&env, &usdc).transfer(&borrower, &lender, &debt); // spend it: the move needs no cash

    let receiver = Address::generate(&env);
    let router_id = env.register(SwitchRouter, (Config {
        pool_a: pool_a.address.clone(), pool_b: pool_b.address.clone(), debt_asset: usdc.clone(), coll_asset: coll.clone(),
        ref_oracle: oracle.address.clone(), receiver: receiver.clone(), max_oracle_age: 1_800, max_deviation_bps: 100,
    },));
    env.register_at(&receiver, FlashReceiver, (router_id.clone(), pool_a.address.clone(), pool_b.address.clone()));
    let router = SwitchRouterClient::new(&env, &router_id);
    env.cost_estimate().budget().reset_unlimited();
    World { env, borrower, usdc, coll, pool_a, pool_b, router, receiver, debt }
}

fn valid_intent(w: &World, c: Case, buffer_bps: i128) -> MigrationIntent {
    let coll_amount = c.coll * UNIT;
    let repay = w.debt + w.debt * buffer_bps / 10_000 + 1;
    MigrationIntent {
        borrower: w.borrower.clone(), source_pool: w.pool_a.address.clone(), dest_pool: w.pool_b.address.clone(),
        repay_cap: repay, withdraw_cap: coll_amount, deposit: coll_amount, expiry_ledger: 200, min_hf: 1_0100000,
        max_dest_debt: repay + 10,
    }
}

fn gen(rng: &mut Rng) -> Case {
    Case { coll: rng.range(10, 50_000), borrow_pct: rng.range(5, 45), price: rng.range(UNIT / 20, 5 * UNIT) }
}

fn balance(w: &World, token: &Address, who: &Address) -> i128 {
    TokenClient::new(&w.env, token).balance(who)
}

#[test]
fn p1_valid_intents_move_the_whole_loan() {
    let mut rng = Rng(0x5157_4954_4348_0001);
    for n in 0..CASES {
        let c = gen(&mut rng);
        let buffer = rng.range(1, 50);
        let w = world(c);
        let usdc_before = balance(&w, &w.usdc, &w.borrower);
        let i = valid_intent(&w, c, buffer);
        let r = w.router.try_migrate(&i);
        assert!(r.is_ok(), "case {n} {c:?} buffer {buffer} bps: {r:?}");

        let a = w.pool_a.get_positions(&w.borrower);
        assert!(a.liabilities.is_empty() && a.collateral.is_empty(), "case {n} {c:?}: A not empty");
        let b = w.pool_b.get_positions(&w.borrower);
        let b_reserve = w.pool_b.get_reserve(&w.coll);
        let b_coll = b.collateral.get(b_reserve.config.index).unwrap_or(0) * b_reserve.data.b_rate / 1_000_000_000_000;
        assert!((b_coll - i.deposit).abs() <= 10, "case {n} {c:?}: collateral on B {b_coll} != deposit {}", i.deposit);
        let d_reserve = w.pool_b.get_reserve(&w.usdc);
        let b_debt = b.liabilities.get(d_reserve.config.index).unwrap_or(0) * d_reserve.data.d_rate / 1_000_000_000_000;
        assert!(b_debt <= i.repay_cap + 10, "case {n} {c:?}: debt on B {b_debt} above repay_cap {}", i.repay_cap);
        assert!(balance(&w, &w.usdc, &w.borrower) >= usdc_before, "case {n} {c:?}: borrower lost USDC");
        for t in [&w.usdc, &w.coll] {
            assert_eq!(balance(&w, t, &w.router.address), 0, "case {n}: router holds tokens");
            assert_eq!(balance(&w, t, &w.receiver), 0, "case {n}: receiver holds tokens");
        }
    }
}

#[test]
fn p2_broken_intents_revert_and_change_nothing() {
    let mut rng = Rng(0x5157_4954_4348_0002);
    for n in 0..CASES {
        let c = gen(&mut rng);
        let w = world(c);
        let mut i = valid_intent(&w, c, 10);
        let kind = rng.next() % 6;
        match kind {
            0 => i.repay_cap = w.debt / 2,                    // cannot clear A
            1 => i.deposit = i.withdraw_cap + 1,              // deposits more than it withdraws
            2 => i.withdraw_cap = i.withdraw_cap / 2,         // leaves collateral behind while A still has debt
            3 => i.expiry_ledger = 99,                        // already expired
            4 => i.max_dest_debt = i.repay_cap / 2,           // debt cap below the new debt
            _ => i.min_hf = 1_000 * UNIT,                     // health floor nobody can meet
        }
        let a_before = w.pool_a.get_positions(&w.borrower);
        let wallet = (balance(&w, &w.usdc, &w.borrower), balance(&w, &w.coll, &w.borrower));
        let r = w.router.try_migrate(&i);
        assert!(r.is_err(), "case {n} kind {kind} {c:?}: broken intent went through");
        assert_eq!(w.pool_a.get_positions(&w.borrower), a_before, "case {n} kind {kind}: A changed");
        let b = w.pool_b.get_positions(&w.borrower);
        assert!(b.liabilities.is_empty() && b.collateral.is_empty(), "case {n} kind {kind}: B changed");
        assert_eq!((balance(&w, &w.usdc, &w.borrower), balance(&w, &w.coll, &w.borrower)), wallet, "case {n} kind {kind}: wallet changed");
    }
}
