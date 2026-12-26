#![no_std]
//! PriceGuard: a SEP-40 price that only exists when independent oracles agree.
//!
//! For each token it reads up to three feeds: Reflector (SEP-40, polled), RedStone (push adapter) and
//! Chainlink (Data Feeds proxy). A reading counts only while it is fresh for its own kind of feed.
//! `lastprice` returns the median of the fresh readings, and returns None (no price) when fewer than
//! `min_sources` are fresh or when the fresh readings are further apart than `max_spread_bps`.
//! SwitchRouter uses it as its reference oracle, so a move is refused on chain when the feeds disagree.
//! All prices are rescaled to 7 decimals. A feed that errors or traps is treated as missing.
//! There is no admin: sources, feeds and limits are fixed at deploy, so nobody can switch a feed later.
use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, panic_with_error, Address, BytesN,
    Env, String, Symbol, Vec, I256, U256,
};

pub const DECIMALS: u32 = 7;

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

/// RedStone adapter PriceData: price with 8 decimals, timestamps in milliseconds.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RedStonePrice {
    pub package_timestamp: u64,
    pub price: U256,
    pub write_timestamp: u64,
}

/// Chainlink Data Feeds round: answer at the requested decimals, timestamp in seconds.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Round {
    pub answer: I256,
    pub round_id: u64,
    pub timestamp: u64,
}

#[contractclient(name = "ReflectorClient")]
pub trait Reflector {
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    fn decimals(env: Env) -> u32;
}

#[contractclient(name = "RedStoneClient")]
pub trait RedStone {
    fn read_price_data_for_feed(env: Env, feed_id: String) -> RedStonePrice;
}

#[contractclient(name = "ChainlinkClient")]
pub trait Chainlink {
    fn latest_round(env: Env, data_id: BytesN<32>, decimals: u32) -> Round;
}

/// Which feed prices a token. A missing id means that source is not used for it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Feed {
    pub reflector: Option<Symbol>,
    pub redstone: Option<String>,
    pub chainlink: Option<BytesN<32>>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Params {
    pub reflector_max_age: u64, // seconds; Reflector updates on a fixed schedule
    pub push_max_age: u64,      // seconds; RedStone and Chainlink write on price moves plus a heartbeat
    pub max_spread_bps: i128,   // (highest - lowest) / median of the fresh readings
    pub min_sources: u32,       // fresh readings needed for a price
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reading {
    pub source: Symbol,
    pub price: i128, // 7 decimals
    pub timestamp: u64,
    pub fresh: bool,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    BadParams = 1,
}

#[contracttype]
enum Key {
    Sources,
    Params,
    Feed(Address),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Sources {
    pub reflector: Address,
    pub redstone: Address,
    pub chainlink: Address,
}

const REDSTONE_DECIMALS: u32 = 8;
const CHAINLINK_DECIMALS: u32 = 8;

fn rescale(v: i128, from: u32) -> i128 {
    if from >= DECIMALS { v / 10i128.pow(from - DECIMALS) } else { v * 10i128.pow(DECIMALS - from) }
}

fn check(env: &Env, p: &Params) {
    if p.min_sources == 0 || p.min_sources > 3 || p.max_spread_bps < 0 || p.reflector_max_age == 0 || p.push_max_age == 0 {
        panic_with_error!(env, Error::BadParams);
    }
}

#[contract]
pub struct PriceGuard;

#[contractimpl]
impl PriceGuard {
    /// Everything is set once here. `feeds` maps each token contract to the feeds that price it.
    pub fn __constructor(env: Env, sources: Sources, params: Params, feeds: Vec<(Address, Feed)>) {
        check(&env, &params);
        let s = env.storage().instance();
        s.set(&Key::Sources, &sources);
        s.set(&Key::Params, &params);
        for (token, feed) in feeds.iter() {
            s.set(&Key::Feed(token), &feed);
        }
    }

    pub fn params(env: Env) -> Params {
        env.storage().instance().get(&Key::Params).unwrap()
    }

    pub fn decimals(_env: Env) -> u32 {
        DECIMALS
    }

    /// Every reading the guard can see for an asset, fresh or not. For apps and judges to inspect.
    pub fn readings(env: Env, asset: Asset) -> Vec<Reading> {
        let mut out = Vec::new(&env);
        let Some(feed) = Self::feed_of(&env, &asset) else { return out };
        let src: Sources = env.storage().instance().get(&Key::Sources).unwrap();
        let p = Self::params(env.clone());
        let now = env.ledger().timestamp();
        let fresh = |ts: u64, max: u64| ts <= now + 30 && now.saturating_sub(ts) <= max;

        if let Some(sym) = feed.reflector {
            let c = ReflectorClient::new(&env, &src.reflector);
            if let (Ok(Ok(Some(pd))), Ok(Ok(d))) = (c.try_lastprice(&Asset::Other(sym)), c.try_decimals()) {
                if pd.price > 0 {
                    out.push_back(Reading { source: Symbol::new(&env, "reflector"), price: rescale(pd.price, d), timestamp: pd.timestamp, fresh: fresh(pd.timestamp, p.reflector_max_age) });
                }
            }
        }
        if let Some(id) = feed.redstone {
            if let Ok(Ok(pd)) = RedStoneClient::new(&env, &src.redstone).try_read_price_data_for_feed(&id) {
                if let Some(v) = pd.price.to_u128() {
                    let ts = pd.package_timestamp / 1000;
                    if v > 0 && v <= i128::MAX as u128 {
                        out.push_back(Reading { source: Symbol::new(&env, "redstone"), price: rescale(v as i128, REDSTONE_DECIMALS), timestamp: ts, fresh: fresh(ts, p.push_max_age) });
                    }
                }
            }
        }
        if let Some(id) = feed.chainlink {
            if let Ok(Ok(r)) = ChainlinkClient::new(&env, &src.chainlink).try_latest_round(&id, &CHAINLINK_DECIMALS) {
                if let Some(v) = r.answer.to_i128() {
                    if v > 0 {
                        out.push_back(Reading { source: Symbol::new(&env, "chainlink"), price: rescale(v, CHAINLINK_DECIMALS), timestamp: r.timestamp, fresh: fresh(r.timestamp, p.push_max_age) });
                    }
                }
            }
        }
        out
    }

    /// SEP-40: the median of the fresh readings, or None when too few are fresh or they disagree.
    /// The timestamp is the newest fresh reading's, so a caller's own age limit still applies.
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        let p = Self::params(env.clone());
        let mut prices: Vec<i128> = Vec::new(&env);
        let mut newest = 0u64;
        for r in Self::readings(env.clone(), asset).iter() {
            if r.fresh {
                prices.push_back(r.price);
                newest = newest.max(r.timestamp);
            }
        }
        let n = prices.len();
        if n < p.min_sources || n == 0 {
            return None;
        }
        // insertion sort: at most three values
        let mut v: [i128; 3] = [0; 3];
        for i in 0..n as usize {
            let x = prices.get(i as u32).unwrap();
            let mut j = i;
            while j > 0 && v[j - 1] > x {
                v[j] = v[j - 1];
                j -= 1;
            }
            v[j] = x;
        }
        let k = n as usize;
        let median = if k % 2 == 1 { v[k / 2] } else { (v[k / 2 - 1] + v[k / 2]) / 2 };
        if median <= 0 {
            return None;
        }
        let spread_bps = (v[k - 1] - v[0]) * 10_000 / median;
        if spread_bps > p.max_spread_bps {
            return None;
        }
        Some(PriceData { price: median, timestamp: newest })
    }
}

impl PriceGuard {
    fn feed_of(env: &Env, asset: &Asset) -> Option<Feed> {
        match asset {
            Asset::Stellar(token) => env.storage().instance().get(&Key::Feed(token.clone())),
            Asset::Other(_) => None,
        }
    }
}
