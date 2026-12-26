#![no_std]
//! SeatSwap: a way out for savers when a lending pool or vault has no cash to pay them.
//!
//! A saver signs one offer: what they hold, how long it is open, and the most they will give up. The buyer is not
//! named, so anyone can take it. The discount starts at zero and rises in a line until `end`, so the first buyer who
//! finds it worth it sets the price. In one transaction the buyer's cash reaches the saver and the buyer owns the
//! same savings. The pool pays out nothing, so this works when a normal withdrawal is refused.
//!
//! It works with savings as they exist today, without any change or permission from the pool or vault:
//!  - `Blend`: a deposit held directly in a Blend V2 pool. It cannot be transferred, so the buyer supplies the amount
//!    and the seller withdraws the same amount in the same transaction;
//!  - `FeeVault`: an account in a Blend fee vault. Also not transferable, swapped the same way;
//!  - `Shares`, `DeFindex`: a vault whose shares are a token. The shares move, priced by the vault itself.
//!
//! The contract has no admin, keeps no funds between calls and cannot change its own code. The seller's signature
//! covers the exact offer and the exact calls made on their savings. It does not check that `door` is an honest pool
//! or vault, so an app must only show doors it knows.
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token, vec,
    xdr::ToXdr, Address, BytesN, Env, IntoVal, Map, Vec,
};

/// Where the savings are.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Door {
    /// Blend V2 pool, and whether the deposit is held as collateral.
    Blend(Address, bool),
    /// Blend fee vault (`deposit` and `withdraw` in the asset).
    FeeVault(Address),
    /// Vault share token that prices itself with `convert_to_assets`.
    Shares(Address),
    /// DeFindex vault share token with a single asset.
    DeFindex(Address),
}

/// Everything the seller signs. The buyer is not part of it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Offer {
    pub seller: Address,
    pub door: Door,
    /// The token the savings are in, and the token the buyer pays with.
    pub asset: Address,
    /// In the asset for `Blend` and `FeeVault`, in shares for `Shares` and `DeFindex`.
    pub amount: i128,
    /// First and last ledger the offer can be taken. The discount is 0 at `start` and `max_discount_bps` at `end`.
    pub start: u32,
    pub end: u32,
    pub max_discount_bps: u32,
    /// The seller never gets less than this, whatever a vault says its shares are worth.
    pub min_receive: i128,
    /// Lets a seller sign several equal offers, so that small buyers can each take a part.
    pub id: u64,
}

/// What a take would do in this ledger.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quote {
    /// What the savings are worth, in the asset.
    pub value: i128,
    /// What the buyer pays and the seller gets.
    pub price: i128,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// Amount, ledgers or discount make no sense.
    BadOffer = 1,
    /// Before `start` or after `end`.
    NotOpen = 2,
    /// Already taken or cancelled.
    Used = 3,
    /// The price is above what the buyer agreed to pay.
    AboveMaxPrice = 4,
    /// The price is below what the seller agreed to accept.
    BelowMinReceive = 5,
    /// The pool or vault released less than the offer says.
    ShortPaid = 6,
}

#[contractevent]
pub struct Swapped {
    #[topic]
    pub seller: Address,
    #[topic]
    pub buyer: Address,
    #[topic]
    pub place: Address,
    pub value: i128,
    pub price: i128,
}

#[contractevent]
pub struct Cancelled {
    #[topic]
    pub seller: Address,
    pub offer: BytesN<32>,
}

/// Blend V2 pool request. Types used: 0 supply, 1 withdraw, 3 withdraw collateral.
#[contracttype]
#[derive(Clone)]
pub struct Request {
    pub address: Address,
    pub amount: i128,
    pub request_type: u32,
}

#[contracttype]
#[derive(Clone)]
pub struct Positions {
    pub collateral: Map<u32, i128>,
    pub liabilities: Map<u32, i128>,
    pub supply: Map<u32, i128>,
}

#[contractclient(name = "PoolClient")]
pub trait Pool {
    fn submit(env: Env, from: Address, spender: Address, to: Address, requests: Vec<Request>) -> Positions;
}

#[contractclient(name = "FeeVaultClient")]
pub trait FeeVault {
    fn deposit(env: Env, user: Address, amount: i128) -> i128;
    fn withdraw(env: Env, user: Address, amount: i128) -> i128;
}

#[contractclient(name = "SharesClient")]
pub trait Shares {
    fn convert_to_assets(env: Env, shares: i128) -> i128;
}

#[contractclient(name = "DeFindexClient")]
pub trait DeFindex {
    fn get_asset_amounts_per_shares(env: Env, vault_shares: i128) -> Vec<i128>;
}

const BPS: i128 = 10_000;

#[contract]
pub struct SeatSwap;

#[contractimpl]
impl SeatSwap {
    /// Take the offer: pay at most `max_price` and receive the seller's savings.
    pub fn take(env: Env, offer: Offer, buyer: Address, max_price: i128) -> Quote {
        buyer.require_auth();
        offer.seller.require_auth_for_args(vec![&env, offer.clone().into_val(&env)]);
        let Quote { value, price } = Self::quote(env.clone(), offer.clone());
        if price > max_price {
            panic_with_error!(&env, Error::AboveMaxPrice)
        }
        if price < offer.min_receive {
            panic_with_error!(&env, Error::BelowMinReceive)
        }
        close(&env, &offer);

        let me = env.current_contract_address();
        let asset = token::Client::new(&env, &offer.asset);
        let place = match &offer.door {
            Door::Blend(pool, collateral) => {
                let client = PoolClient::new(&env, pool);
                let before = asset.balance(&me);
                client.submit(&buyer, &buyer, &buyer, &one(&env, &offer, 0));
                let kind = if *collateral { 3 } else { 1 };
                client.submit(&offer.seller, &offer.seller, &me, &one(&env, &offer, kind));
                if asset.balance(&me) - before != value {
                    panic_with_error!(&env, Error::ShortPaid)
                }
                split(&asset, &me, &offer.seller, &buyer, value, price);
                pool
            }
            Door::FeeVault(vault) => {
                let client = FeeVaultClient::new(&env, vault);
                client.deposit(&buyer, &value);
                let before = asset.balance(&offer.seller);
                client.withdraw(&offer.seller, &value);
                if asset.balance(&offer.seller) - before != value {
                    panic_with_error!(&env, Error::ShortPaid)
                }
                // All of it passes through here, so the seller's signature never depends on the price.
                asset.transfer(&offer.seller, &me, &value);
                split(&asset, &me, &offer.seller, &buyer, value, price);
                vault
            }
            Door::Shares(vault) | Door::DeFindex(vault) => {
                let shares = token::Client::new(&env, vault);
                shares.transfer(&offer.seller, &me, &offer.amount);
                shares.transfer(&me, &buyer, &offer.amount);
                asset.transfer(&buyer, &offer.seller, &price);
                vault
            }
        };
        Swapped { seller: offer.seller.clone(), buyer, place: place.clone(), value, price }.publish(&env);
        Quote { value, price }
    }

    /// Withdraw an offer that was signed and shared. It can then never be taken.
    pub fn cancel(env: Env, offer: Offer) {
        offer.seller.require_auth();
        check(&env, &offer);
        let offer_hash = close(&env, &offer);
        Cancelled { seller: offer.seller, offer: offer_hash }.publish(&env);
    }

    /// The value and price in this ledger. Fails when the offer cannot be taken now.
    pub fn quote(env: Env, offer: Offer) -> Quote {
        check(&env, &offer);
        let now = env.ledger().sequence();
        if now < offer.start || now > offer.end {
            panic_with_error!(&env, Error::NotOpen)
        }
        if env.storage().temporary().has(&hash(&env, &offer)) {
            panic_with_error!(&env, Error::Used)
        }
        let value = match &offer.door {
            Door::Blend(..) | Door::FeeVault(_) => offer.amount,
            Door::Shares(vault) => SharesClient::new(&env, vault).convert_to_assets(&offer.amount),
            Door::DeFindex(vault) => {
                let amounts = DeFindexClient::new(&env, vault).get_asset_amounts_per_shares(&offer.amount);
                if amounts.len() != 1 {
                    panic_with_error!(&env, Error::BadOffer)
                }
                amounts.get_unchecked(0)
            }
        };
        let bps = offer.max_discount_bps as i128 * (now - offer.start) as i128;
        let discount = value * bps / (offer.end - offer.start) as i128 / BPS;
        Quote { value, price: value - discount }
    }
}

fn check(env: &Env, offer: &Offer) {
    if offer.amount <= 0 || offer.end <= offer.start || offer.max_discount_bps as i128 > BPS || offer.min_receive < 0 {
        panic_with_error!(env, Error::BadOffer)
    }
}

fn hash(env: &Env, offer: &Offer) -> BytesN<32> {
    env.crypto().sha256(&offer.clone().to_xdr(env)).to_bytes()
}

/// Marks the offer used until it has expired by itself.
fn close(env: &Env, offer: &Offer) -> BytesN<32> {
    let key = hash(env, offer);
    let store = env.storage().temporary();
    if store.has(&key) {
        panic_with_error!(env, Error::Used)
    }
    store.set(&key, &true);
    let left = offer.end.saturating_sub(env.ledger().sequence()) + 1;
    store.extend_ttl(&key, left, left);
    key
}

fn one(env: &Env, offer: &Offer, request_type: u32) -> Vec<Request> {
    vec![env, Request { address: offer.asset.clone(), amount: offer.amount, request_type }]
}

fn split(asset: &token::Client, me: &Address, seller: &Address, buyer: &Address, value: i128, price: i128) {
    asset.transfer(me, seller, &price);
    if value > price {
        asset.transfer(me, buyer, &(value - price));
    }
}
