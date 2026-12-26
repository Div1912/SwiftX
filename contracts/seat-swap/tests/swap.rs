//! SeatSwap against the real Blend V2 pool code, with a pool as short of cash as Mainnet's was on Dec 24, 2026:
//! one account has borrowed nearly everything. The fee vault and the share vaults are small stand ins that keep their
//! money in that same pool.
use seat_swap::{Door, Error, Offer, SeatSwap, SeatSwapClient};
use soroban_sdk::{
    contract, contractimpl, contracttype,
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Env, IntoVal, String, Symbol, Val, Vec,
};

mod pool {
    soroban_sdk::contractimport!(
        file = "../blend-wasm/pool_v2.0.0.wasm",
        sha256 = "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e"
    );
}

const U: i128 = 10_000_000;

// ---------- what the pool needs around it ----------
#[contracttype]
pub struct PoolBackstopData {
    pub blnd: i128,
    pub q4w_pct: i128,
    pub shares: i128,
    pub token_spot_price: i128,
    pub tokens: i128,
    pub usdc: i128,
}
#[contract]
pub struct Backstop;
#[contractimpl]
impl Backstop {
    pub fn pool_data(_env: Env, _pool: Address) -> PoolBackstopData {
        PoolBackstopData { blnd: 500_000 * U, q4w_pct: 0, shares: 1, token_spot_price: U, tokens: 1, usdc: 500_000 * U }
    }
}
#[contracttype]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}
#[contracttype]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}
#[contract]
pub struct Oracle;
#[contractimpl]
impl Oracle {
    pub fn decimals(_env: Env) -> u32 {
        7
    }
    pub fn lastprice(env: Env, _asset: Asset) -> Option<PriceData> {
        Some(PriceData { price: U, timestamp: env.ledger().timestamp() })
    }
}

// ---------- vaults over the pool ----------
#[contracttype]
enum K {
    Pool,
    Asset,
    Of(Address),
}
fn pool_submit(env: &Env, from: &Address, to: &Address, amount: i128, kind: u32) {
    let get = |k: K| env.storage().instance().get::<K, Address>(&k).unwrap();
    let asset = get(K::Asset);
    let request = pool::Request { address: asset, amount, request_type: kind };
    pool::Client::new(env, &get(K::Pool)).submit(&env.current_contract_address(), from, to, &vec![env, request]);
}

/// Same interface as the Blend fee vault: accounts, not tokens.
#[contract]
pub struct Accounts;
#[contractimpl]
impl Accounts {
    pub fn __constructor(env: Env, pool: Address, asset: Address) {
        env.storage().instance().set(&K::Pool, &pool);
        env.storage().instance().set(&K::Asset, &asset);
    }
    pub fn of(env: Env, user: Address) -> i128 {
        env.storage().persistent().get(&K::Of(user)).unwrap_or(0)
    }
    pub fn deposit(env: Env, user: Address, amount: i128) -> i128 {
        user.require_auth();
        pool_submit(&env, &user, &user, amount, 0);
        env.storage().persistent().set(&K::Of(user.clone()), &(Self::of(env.clone(), user) + amount));
        amount
    }
    /// Pays the whole account when asked for more, like the real one.
    pub fn withdraw(env: Env, user: Address, amount: i128) -> i128 {
        user.require_auth();
        let has = Self::of(env.clone(), user.clone());
        let pay = amount.min(has);
        env.storage().persistent().set(&K::Of(user.clone()), &(has - pay));
        pool_submit(&env, &user, &user, pay, 1);
        pay
    }
}

/// Share token priced at 1.05, readable both ways vaults on Mainnet do it.
#[contract]
pub struct ShareVault;
#[contractimpl]
impl ShareVault {
    pub fn mint(env: Env, to: Address, amount: i128) {
        env.storage().persistent().set(&K::Of(to), &amount);
    }
    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage().persistent().get(&K::Of(id)).unwrap_or(0)
    }
    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
        from.require_auth();
        let left = Self::balance(env.clone(), from.clone()) - amount;
        assert!(left >= 0);
        env.storage().persistent().set(&K::Of(from), &left);
        let now = Self::balance(env.clone(), to.clone()) + amount;
        env.storage().persistent().set(&K::Of(to), &now);
    }
    pub fn convert_to_assets(_env: Env, shares: i128) -> i128 {
        shares * 105 / 100
    }
    pub fn get_asset_amounts_per_shares(env: Env, vault_shares: i128) -> Vec<i128> {
        vec![&env, vault_shares * 105 / 100]
    }
}

// ---------- setup ----------
struct S<'a> {
    env: Env,
    pool: pool::Client<'a>,
    usdc: TokenClient<'a>,
    accounts: AccountsClient<'a>,
    shares: ShareVaultClient<'a>,
    swap: SeatSwapClient<'a>,
    seller: Address,
    buyer: Address,
}

fn req(env: &Env, asset: &Address, amount: i128, request_type: u32) -> Vec<pool::Request> {
    vec![env, pool::Request { address: asset.clone(), amount, request_type }]
}

/// The seller holds 400 in the pool, 400 in the fee vault and 400 vault shares. The pool has 1 USDC of cash.
fn setup<'a>() -> S<'a> {
    let env = Env::default();
    env.mock_all_auths_allowing_non_root_auth();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(1_700_000_000);
    env.ledger().set_sequence_number(1000);
    let admin = Address::generate(&env);
    let sac = || env.register_stellar_asset_contract_v2(admin.clone()).address();
    let (usdc, xlm, blnd) = (sac(), sac(), sac());
    let (oracle, backstop) = (env.register(Oracle, ()), env.register(Backstop, ()));
    let name = String::from_str(&env, "p");
    let id = env.register(pool::WASM, (admin.clone(), name, oracle, 0_1000000u32, 6u32, 0i128, backstop, blnd));
    let pool = pool::Client::new(&env, &id);
    for asset in [&usdc, &xlm] {
        pool.queue_set_reserve(asset, &pool::ReserveConfig {
            index: 0, decimals: 7, c_factor: 0_9500000, l_factor: 0_9500000, util: 0_8000000, max_util: 0_9900000,
            r_base: 0_0100000, r_one: 0_0500000, r_two: 0_5000000, r_three: 1_5000000, reactivity: 20,
            supply_cap: 1_000_000 * U, enabled: true,
        });
        pool.set_reserve(asset);
    }
    pool.set_status(&3);
    pool.set_status(&0);

    let who = || Address::generate(&env);
    let (seller, buyer, whale, fast) = (who(), who(), who(), who());
    let mint = |asset: &Address, to: &Address, n: i128| StellarAssetClient::new(&env, asset).mint(to, &(n * U));
    mint(&usdc, &seller, 800);
    mint(&usdc, &buyer, 1_000);
    mint(&usdc, &fast, 200);
    mint(&xlm, &whale, 5_000);
    let accounts = AccountsClient::new(&env, &env.register(Accounts, (id.clone(), usdc.clone())));
    let shares = ShareVaultClient::new(&env, &env.register(ShareVault, ()));
    pool.submit(&seller, &seller, &seller, &req(&env, &usdc, 400 * U, 2));
    accounts.deposit(&seller, &(400 * U));
    shares.mint(&seller, &(400 * U));
    pool.submit(&fast, &fast, &fast, &req(&env, &usdc, 200 * U, 0));
    pool.submit(&whale, &whale, &whale, &req(&env, &xlm, 5_000 * U, 2));
    pool.submit(&whale, &whale, &whale, &req(&env, &usdc, 900 * U, 4));
    pool.submit(&fast, &fast, &fast, &req(&env, &usdc, 99 * U, 1));
    let usdc = TokenClient::new(&env, &usdc);
    assert_eq!(usdc.balance(&id), U);
    let swap = SeatSwapClient::new(&env, &env.register(SeatSwap, ()));
    S { env, pool, usdc, accounts, shares, swap, seller, buyer }
}

impl S<'_> {
    fn offer(&self, door: Door) -> Offer {
        Offer {
            seller: self.seller.clone(), door, asset: self.usdc.address.clone(), amount: 300 * U,
            start: 1000, end: 1100, max_discount_bps: 200, min_receive: 0, id: 1,
        }
    }
    fn blend(&self) -> Offer {
        self.offer(Door::Blend(self.pool.address.clone(), true))
    }
    fn at(&self, ledger: u32) {
        self.env.ledger().set_sequence_number(ledger);
    }
    fn refused(&self, offer: &Offer, max_price: i128, error: Error) {
        let got = self.swap.try_take(offer, &self.buyer, &max_price).err().unwrap().unwrap();
        assert_eq!(got, error.into());
    }
    /// Half way through the 2% offer: the seller gets 1% less than the savings are worth, from the buyer alone.
    fn swaps(&self, offer: &Offer, value: i128) {
        self.at(1050);
        let price = value * 99 / 100;
        let of = |a: &Address| self.usdc.balance(a);
        let (seller, buyer, cash) = (of(&self.seller), of(&self.buyer), of(&self.pool.address));
        let quote = self.swap.take(offer, &self.buyer, &price);
        assert_eq!((quote.value, quote.price), (value, price));
        assert_eq!(of(&self.seller) - seller, price);
        assert_eq!(buyer - of(&self.buyer), price);
        assert_eq!(of(&self.pool.address), cash, "the pool paid nothing");
        assert_eq!(of(&self.swap.address), 0, "the contract keeps nothing");
        self.refused(offer, i128::MAX, Error::Used);
    }
}

// ---------- the ways out ----------
#[test]
fn leaves_a_blend_pool_that_has_no_cash() {
    let s = setup();
    let normal = req(&s.env, &s.usdc.address, 300 * U, 3);
    assert!(s.pool.try_submit(&s.seller, &s.seller, &s.seller, &normal).is_err(), "a normal withdrawal is refused");
    s.swaps(&s.blend(), 300 * U);
    // Shares of the pool are rounded down by at most a few stroops.
    let got = s.pool.get_positions(&s.buyer).supply.get(0).unwrap();
    let left = s.pool.get_positions(&s.seller).collateral.get(0).unwrap();
    assert!(got > 299 * U && got <= 300 * U && left >= 100 * U - 10 && left <= 101 * U, "{got} {left}");
}

#[test]
fn leaves_a_fee_vault_whose_pool_has_no_cash() {
    let s = setup();
    assert!(s.accounts.try_withdraw(&s.seller, &(300 * U)).is_err(), "a normal withdrawal is refused");
    s.swaps(&s.offer(Door::FeeVault(s.accounts.address.clone())), 300 * U);
    assert_eq!((s.accounts.of(&s.seller), s.accounts.of(&s.buyer)), (100 * U, 300 * U));
}

#[test]
fn sells_vault_shares_at_the_value_the_vault_reports() {
    for defindex in [false, true] {
        let s = setup();
        let vault = s.shares.address.clone();
        s.swaps(&s.offer(if defindex { Door::DeFindex(vault) } else { Door::Shares(vault) }), 315 * U);
        assert_eq!((s.shares.balance(&s.seller), s.shares.balance(&s.buyer)), (100 * U, 300 * U));
        assert_eq!(s.shares.balance(&s.swap.address), 0);
    }
}

#[test]
fn small_buyers_can_each_take_a_part() {
    let s = setup();
    for id in 1..=3 {
        let part = Offer { amount: 100 * U, id, ..s.blend() };
        s.swap.take(&part, &s.buyer, &(100 * U));
    }
    assert_eq!(s.usdc.balance(&s.buyer), 700 * U);
}

// ---------- what is refused ----------
#[test]
fn cancelled_closed_or_badly_priced_offers_are_refused() {
    let s = setup();
    let offer = s.blend();
    s.at(999);
    s.refused(&offer, 300 * U, Error::NotOpen);
    s.at(1010);
    s.refused(&offer, 299 * U, Error::AboveMaxPrice);
    s.refused(&Offer { min_receive: 300 * U, ..offer.clone() }, 300 * U, Error::BelowMinReceive);
    s.swap.cancel(&offer);
    s.refused(&offer, 300 * U, Error::Used);
    s.at(1101);
    s.refused(&Offer { id: 2, ..offer.clone() }, 300 * U, Error::NotOpen);
    for bad in [
        Offer { amount: 0, ..offer.clone() },
        Offer { end: 1000, ..offer.clone() },
        Offer { max_discount_bps: 10_001, ..offer.clone() },
        Offer { min_receive: -1, ..offer.clone() },
    ] {
        s.refused(&bad, 300 * U, Error::BadOffer);
    }
}

#[test]
fn a_seller_with_too_little_saved_is_refused() {
    let s = setup();
    for door in [Door::Blend(s.pool.address.clone(), true), Door::FeeVault(s.accounts.address.clone())] {
        let offer = Offer { amount: 500 * U, ..s.offer(door) };
        s.refused(&offer, 500 * U, Error::ShortPaid);
    }
    assert_eq!(s.usdc.balance(&s.buyer), 1_000 * U);
}

#[test]
fn a_frozen_pool_stops_the_swap_and_an_on_ice_pool_does_not() {
    let s = setup();
    s.pool.set_status(&4);
    assert!(s.swap.try_take(&s.blend(), &s.buyer, &(300 * U)).is_err());
    s.pool.set_status(&2);
    s.swap.take(&s.blend(), &s.buyer, &(300 * U));
}

/// With real signature checks: the seller's signature fits only the offer they signed, for any buyer.
#[test]
fn a_buyer_cannot_change_what_the_seller_signed() {
    let s = setup();
    let e = &s.env;
    let signed = s.blend();
    let (usdc, amount) = (&s.usdc.address, 300 * U);
    let (a, b, me) = (&s.seller, &s.buyer, &s.swap.address);
    let out: Vec<Val> = (a.clone(), a.clone(), me.clone(), req(e, usdc, amount, 3)).into_val(e);
    let supply: Vec<Val> = (b.clone(), b.clone(), b.clone(), req(e, usdc, amount, 0)).into_val(e);
    let pay: Vec<Val> = (b.clone(), s.pool.address.clone(), amount).into_val(e);
    let better = Offer { max_discount_bps: 9_000, ..signed.clone() };
    s.at(1050);
    for (sent, works) in [(better, false), (signed.clone(), true)] {
        let result = s
            .swap
            .mock_auths(&[
                MockAuth {
                    address: a,
                    invoke: &MockAuthInvoke {
                        contract: me, fn_name: "take", args: (signed.clone(),).into_val(e),
                        sub_invokes: &[MockAuthInvoke {
                            contract: &s.pool.address, fn_name: "submit", args: out.clone(), sub_invokes: &[],
                        }],
                    },
                },
                MockAuth {
                    address: b,
                    invoke: &MockAuthInvoke {
                        contract: me, fn_name: "take", args: (sent.clone(), b.clone(), amount).into_val(e),
                        sub_invokes: &[MockAuthInvoke {
                            contract: &s.pool.address, fn_name: "submit", args: supply.clone(),
                            sub_invokes: &[MockAuthInvoke {
                                contract: usdc, fn_name: "transfer", args: pay.clone(), sub_invokes: &[],
                            }],
                        }],
                    },
                },
            ])
            .try_take(&sent, b, &amount);
        assert_eq!(result.is_ok(), works);
    }
}
