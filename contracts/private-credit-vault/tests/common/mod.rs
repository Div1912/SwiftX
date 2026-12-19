// Shared by vault.rs and bench.rs: the real Blend V2 pool, fixed addresses, and the real Gate 1 proofs.
use blend_contract_sdk::{pool, testutils::{default_reserve_config, BlendFixture}};
use private_credit_vault::{Config, PriceData, Proof, PublicInputs, VerifyingKey};
use soroban_sdk::{
    contract, contractimpl, testutils::{Address as _, BytesN as _, Ledger}, token::StellarAssetClient,
    vec, Address, Bytes, BytesN, Env, String, Vec, U256,
};

pub const NOW: u64 = 1_700_000_000;
pub const U: i128 = 1_0000000; // 1 USDC
pub const MIN_HF: i128 = 1_3000000;

/// Stands in for the price feeds (the pool's oracle and the independent reference oracle).
#[contract]
pub struct MockOracle;
#[contractimpl]
impl MockOracle {
    pub fn set(env: Env, asset: Address, price: i128, timestamp: u64) { env.storage().instance().set(&asset, &PriceData { price, timestamp }); }
    pub fn decimals(_env: Env) -> u32 { 7 }
    pub fn lastprice(env: Env, asset: private_credit_vault::Asset) -> Option<PriceData> {
        match asset { private_credit_vault::Asset::Stellar(a) => env.storage().instance().get(&a), private_credit_vault::Asset::Other(_) => None }
    }
}

pub fn json(s: &str) -> serde_json::Value { serde_json::from_str(s).unwrap() }
pub fn fixtures() -> serde_json::Value { json(include_str!("../fixtures.json")) }
pub fn hex<const N: usize>(v: &serde_json::Value) -> [u8; N] {
    let s = v.as_str().unwrap();
    assert_eq!(s.len(), 2 * N);
    core::array::from_fn(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap())
}
pub fn u256(env: &Env, v: &serde_json::Value) -> U256 { U256::from_be_bytes(env, &Bytes::from_array(env, &hex::<32>(v))) }
pub fn address(env: &Env, v: &serde_json::Value) -> Address { Address::from_string(&String::from_str(env, v.as_str().unwrap())) }

pub fn vk(env: &Env) -> VerifyingKey {
    let v = json(include_str!("../../../../zk/build/vk.soroban.json"));
    let mut ic = Vec::new(env);
    for p in v["ic"].as_array().unwrap() { ic.push_back(BytesN::from_array(env, &hex::<96>(p))); }
    VerifyingKey {
        alpha: BytesN::from_array(env, &hex::<96>(&v["alpha"])), beta: BytesN::from_array(env, &hex::<192>(&v["beta"])),
        gamma: BytesN::from_array(env, &hex::<192>(&v["gamma"])), delta: BytesN::from_array(env, &hex::<192>(&v["delta"])), ic,
    }
}

/// One fixture entry as the arguments of `zk_spend`.
#[derive(Clone)]
pub struct Spend { pub proof: Proof, pub inputs: PublicInputs, pub max_final_debt: i128, pub memo_hash: BytesN<32> }
pub fn spend_of(env: &Env, f: &serde_json::Value) -> Spend {
    let (p, i) = (&f["proof"], &f["public"]);
    Spend {
        proof: Proof { neg_a: BytesN::from_array(env, &hex::<96>(&p["neg_a"])), b: BytesN::from_array(env, &hex::<192>(&p["b"])), c: BytesN::from_array(env, &hex::<96>(&p["c"])) },
        inputs: PublicInputs {
            active_cards_root: u256(env, &i["active_cards_root"]), state_root: u256(env, &i["state_root"]), nullifier: u256(env, &i["nullifier"]),
            new_state_commit: u256(env, &i["new_state_commit"]), amount: i["amount"].as_str().unwrap().parse().unwrap(),
            min_ledger_bound: i["min_ledger_bound"].as_u64().unwrap() as u32, recipient_hash: u256(env, &i["recipient_hash"]), vault_context_hash: u256(env, &i["vault_context_hash"]),
        },
        max_final_debt: f["maxFinalDebt"].as_str().unwrap().parse().unwrap(),
        memo_hash: BytesN::from_array(env, &hex::<32>(&fixtures()["memoHash"])),
    }
}

#[allow(dead_code)] // each test binary reads a different subset
pub struct World { pub env: Env, pub sponsor: Address, pub merchant: Address, pub usdc: Address, pub coll: Address, pub pool: Address, pub ref_oracle: Address, pub vault: Address }

fn req(address: &Address, amount: i128, request_type: u32) -> pool::Request { pool::Request { address: address.clone(), amount, request_type } }

/// Pool with 10,000 USDC liquidity on real Blend V2 WASM. `oracles` returns (pool oracle, reference oracle);
/// `deploy` registers the vault (native for tests, release WASM for the benchmark).
pub fn world(oracles: impl Fn(&Env, &Address, &Address, &Address) -> (Address, Address), deploy: impl Fn(&Env, &Address, (Config, VerifyingKey))) -> World {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(NOW);
    env.ledger().set_sequence_number(100);
    env.ledger().with_mut(|l| { l.min_persistent_entry_ttl = 120_960; l.max_entry_ttl = 3_110_400; }); // as on Testnet
    let f = fixtures();
    let network = env.crypto().sha256(&Bytes::from_slice(&env, f["networkPassphrase"].as_str().unwrap().as_bytes())).to_array();
    env.ledger().set_network_id(network);
    let admin = Address::generate(&env);
    let sac = |e: &Env| e.register_stellar_asset_contract_v2(admin.clone()).address();
    let (blnd, usdc, coll) = (sac(&env), sac(&env), sac(&env));
    let blend = BlendFixture::deploy(&env, &admin, &blnd, &usdc);
    let (oracle, ref_oracle) = oracles(&env, &admin, &usdc, &coll);
    let pool = blend.pool_factory.deploy(&admin, &String::from_str(&env, "p"), &BytesN::<32>::random(&env), &oracle, &0_1000000, &4, &1_0000000);
    let client = pool::Client::new(&env, &pool);
    for a in [&usdc, &coll] {
        client.queue_set_reserve(a, &default_reserve_config());
        client.set_reserve(a);
    }
    blend.backstop.deposit(&admin, &pool, &50_000_0000000);
    client.set_status(&3);
    client.update_status();
    let lender = Address::generate(&env);
    StellarAssetClient::new(&env, &usdc).mint(&lender, &(10_000 * U));
    client.submit(&lender, &lender, &lender, &vec![&env, req(&usdc, 10_000 * U, 0)]);
    let sponsor = Address::generate(&env);
    StellarAssetClient::new(&env, &coll).mint(&sponsor, &(1_000 * U));
    let vault = address(&env, &f["vault"]);
    let config = Config {
        sponsor: sponsor.clone(), pool: pool.clone(), debt_asset: usdc.clone(), coll_asset: coll.clone(), ref_oracle: ref_oracle.clone(),
        max_oracle_age: 1_800, max_deviation_bps: 100, vault_min_stress_hf: MIN_HF, shock_bps: 2_000,
    };
    deploy(&env, &vault, (config, vk(&env)));
    let v = private_credit_vault::PrivateCreditVaultClient::new(&env, &vault);
    v.deposit_collateral(&(1_000 * U));
    v.set_active_cards_root(&u256(&env, &f["activeRoot"]));
    env.cost_estimate().budget().reset_unlimited();
    let merchant = address(&env, &f["merchant"]);
    World { merchant, sponsor, usdc, coll, pool, ref_oracle, vault, env }
}
