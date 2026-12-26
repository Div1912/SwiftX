use price_guard::{Asset, Feed, Params, PriceData, PriceGuard, PriceGuardClient, RedStonePrice, Round, Sources};
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, testutils::{Address as _, Ledger}, Address, BytesN, Env, String,
    Symbol, I256, U256,
};

// ---------- mock feeds with settable prices ----------
#[contracttype]
enum K { P, T, Fail }

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum FeedErr { NoData = 1 }

#[contract]
pub struct MockReflector;
#[contractimpl]
impl MockReflector {
    pub fn set(env: Env, price: i128, ts: u64) { env.storage().instance().set(&K::P, &price); env.storage().instance().set(&K::T, &ts); }
    pub fn decimals(_env: Env) -> u32 { 14 }
    pub fn lastprice(env: Env, _asset: Asset) -> Option<PriceData> {
        let price: i128 = env.storage().instance().get(&K::P)?;
        Some(PriceData { price, timestamp: env.storage().instance().get(&K::T).unwrap() })
    }
}

#[contract]
pub struct MockRedStone;
#[contractimpl]
impl MockRedStone {
    pub fn set(env: Env, price: u128, ts_ms: u64) { env.storage().instance().set(&K::P, &price); env.storage().instance().set(&K::T, &ts_ms); }
    pub fn read_price_data_for_feed(env: Env, _feed_id: String) -> Result<RedStonePrice, FeedErr> {
        let p: u128 = env.storage().instance().get(&K::P).ok_or(FeedErr::NoData)?;
        let ts: u64 = env.storage().instance().get(&K::T).unwrap();
        Ok(RedStonePrice { package_timestamp: ts, price: U256::from_u128(&env, p), write_timestamp: ts })
    }
}

#[contract]
pub struct MockChainlink;
#[contractimpl]
impl MockChainlink {
    pub fn set(env: Env, price: i128, ts: u64) { env.storage().instance().set(&K::P, &price); env.storage().instance().set(&K::T, &ts); }
    pub fn fail(env: Env) { env.storage().instance().set(&K::Fail, &true); }
    pub fn latest_round(env: Env, _data_id: BytesN<32>, _decimals: u32) -> Result<Round, FeedErr> {
        if env.storage().instance().has(&K::Fail) { panic!("feed trapped"); }
        let p: i128 = env.storage().instance().get(&K::P).ok_or(FeedErr::NoData)?;
        Ok(Round { answer: I256::from_i128(&env, p), round_id: 1, timestamp: env.storage().instance().get(&K::T).unwrap() })
    }
}

const NOW: u64 = 1_800_000_000;

struct S<'a> {
    env: Env,
    guard: PriceGuardClient<'a>,
    refl: MockReflectorClient<'a>,
    rs: MockRedStoneClient<'a>,
    cl: MockChainlinkClient<'a>,
    token: Address,
}

fn params() -> Params { Params { reflector_max_age: 900, push_max_age: 86_400, max_spread_bps: 150, min_sources: 2 } }

fn setup<'a>() -> S<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = NOW);
    let refl = MockReflectorClient::new(&env, &env.register(MockReflector, ()));
    let rs = MockRedStoneClient::new(&env, &env.register(MockRedStone, ()));
    let cl = MockChainlinkClient::new(&env, &env.register(MockChainlink, ()));
    let sources = Sources { reflector: refl.address.clone(), redstone: rs.address.clone(), chainlink: cl.address.clone() };
    let token = Address::generate(&env);
    let feed = Feed {
        reflector: Some(Symbol::new(&env, "XLM")),
        redstone: Some(String::from_str(&env, "XLM")),
        chainlink: Some(BytesN::from_array(&env, &[1; 32])),
    };
    let feeds = soroban_sdk::vec![&env, (token.clone(), feed)];
    let guard = PriceGuardClient::new(&env, &env.register(PriceGuard, (sources, params(), feeds)));
    S { env, guard, refl, rs, cl, token }
}

// XLM at 0.1137 USD in each feed's own decimals: Reflector 14, RedStone 8, Chainlink 8.
fn all_agree(s: &S) {
    s.refl.set(&11_370_000_000_000, &(NOW - 60));
    s.rs.set(&11_368_000, &((NOW - 3_000) * 1000));
    s.cl.set(&11_374_000, &(NOW - 2_700));
}

fn price(s: &S) -> Option<PriceData> { s.guard.lastprice(&Asset::Stellar(s.token.clone())) }

#[test]
fn median_of_three_agreeing_feeds_in_7_decimals() {
    let s = setup();
    all_agree(&s);
    let p = price(&s).unwrap();
    assert_eq!(p.price, 1_137_000); // middle of 1_136_800, 1_137_000, 1_137_400
    assert_eq!(p.timestamp, NOW - 60); // newest fresh reading
    assert_eq!(s.guard.readings(&Asset::Stellar(s.token.clone())).len(), 3);
}

#[test]
fn stale_reflector_still_priced_by_two_push_feeds() {
    let s = setup();
    all_agree(&s);
    s.refl.set(&11_370_000_000_000, &(NOW - 901));
    let p = price(&s).unwrap();
    assert_eq!(p.price, (1_136_800 + 1_137_400) / 2);
}

#[test]
fn one_fresh_feed_is_not_enough() {
    let s = setup();
    all_agree(&s);
    s.rs.set(&11_368_000, &((NOW - 86_401) * 1000));
    s.cl.set(&11_374_000, &(NOW - 86_401));
    assert_eq!(price(&s), None);
}

#[test]
fn feeds_that_disagree_give_no_price() {
    let s = setup();
    all_agree(&s);
    s.cl.set(&12_000_000, &(NOW - 10)); // 5.5% above the others
    assert_eq!(price(&s), None);
}

#[test]
fn a_feed_that_errors_or_traps_counts_as_missing() {
    let s = setup();
    all_agree(&s);
    s.cl.fail();
    let p = price(&s).unwrap(); // two left, both fresh and close
    assert_eq!(p.price, (1_136_800 + 1_137_000) / 2);
    assert_eq!(s.guard.readings(&Asset::Stellar(s.token.clone())).len(), 2);
}

#[test]
fn future_timestamp_is_not_fresh() {
    let s = setup();
    all_agree(&s);
    s.refl.set(&11_370_000_000_000, &(NOW + 120));
    s.rs.set(&11_368_000, &((NOW + 120) * 1000));
    assert_eq!(price(&s), None); // only Chainlink is fresh
}

#[test]
fn unknown_token_has_no_price() {
    let s = setup();
    all_agree(&s);
    assert_eq!(s.guard.lastprice(&Asset::Stellar(Address::generate(&s.env))), None);
}

#[test]
#[should_panic]
fn bad_params_are_refused_at_deploy() {
    let env = Env::default();
    let a = Address::generate(&env);
    let sources = Sources { reflector: a.clone(), redstone: a.clone(), chainlink: a };
    let bad = Params { reflector_max_age: 900, push_max_age: 86_400, max_spread_bps: 150, min_sources: 0 };
    let feeds: soroban_sdk::Vec<(Address, Feed)> = soroban_sdk::Vec::new(&env);
    env.register(PriceGuard, (sources, bad, feeds));
}

/// Property: for random fresh prices the guard returns their median when the spread is within the limit, and no
/// price otherwise. Seeded, so every run checks the same 300 cases.
#[test]
fn property_median_or_nothing() {
    let s = setup();
    let mut x: u64 = 0x5157_4954_4348_0003;
    let mut next = || { x ^= x >> 12; x ^= x << 25; x ^= x >> 27; x.wrapping_mul(0x2545_F491_4F6C_DD1D) };
    for _ in 0..300 {
        let base = 1_000_000 + (next() % 50_000_000) as i128; // 0.1 to 5.1 USD, 7 decimals
        let p: [i128; 3] = core::array::from_fn(|_| base + (next() % (base as u64 / 25 + 1)) as i128 - base / 50); // within about plus or minus 2%
        s.refl.set(&(p[0] * 10_000_000), &(NOW - 30)); // 14 decimals
        s.rs.set(&((p[1] * 10) as u128), &((NOW - 600) * 1000)); // 8 decimals
        s.cl.set(&(p[2] * 10), &(NOW - 600)); // 8 decimals
        let seen = p; // all three rescale back to 7 decimals exactly
        let mut v = seen;
        v.sort();
        let spread = (v[2] - v[0]) * 10_000 / v[1];
        match price(&s) {
            Some(got) => {
                assert!(spread <= 150, "price given with spread {spread} bps: {seen:?}");
                assert_eq!(got.price, v[1], "not the median of {seen:?}");
            }
            None => assert!(spread > 150, "no price with spread {spread} bps: {seen:?}"),
        }
    }
}
