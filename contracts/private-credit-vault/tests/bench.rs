//! Full `zk_spend` cost with every contract running as WASM, the way it runs on Testnet: release vault, real Blend V2,
//! the deployed reflector-adapter code as pool and reference oracle (over a stand-in Reflector feed), native SAC tokens.
//!   stellar contract build && cargo test -p private-credit-vault --test bench -- --ignored --nocapture
mod common;
use common::*;
use private_credit_vault::{Asset, PriceData, PrivateCreditVaultClient};
use soroban_sdk::{contract, contractimpl, Env, IntoVal, Symbol, Val, Vec};

const TESTNET_MAX_INSTRUCTIONS: i64 = 400_000_000;

/// Reflector's CEX feed shape: symbol prices with 14 decimals.
#[contract]
pub struct Feed;
#[contractimpl]
impl Feed {
    pub fn decimals(_env: Env) -> u32 { 14 }
    pub fn lastprice(_env: Env, asset: Asset) -> Option<PriceData> {
        match asset { Asset::Other(_) => Some(PriceData { price: 100_000_000_000_000, timestamp: NOW }), _ => None }
    }
}

fn wasm(name: &str) -> std::vec::Vec<u8> {
    let path = std::format!("{}/../../target/wasm32v1-none/release/{name}.wasm", env!("CARGO_MANIFEST_DIR"));
    std::fs::read(&path).unwrap_or_else(|_| panic!("{path} missing: run `stellar contract build` first"))
}

#[test]
#[ignore = "needs the release WASM; prints the cost report"]
fn zk_spend_full_cost() {
    let w = world(
        |env, admin, usdc, coll| {
            let feed = env.register(Feed, ());
            let adapter = env.register(wasm("reflector_adapter").as_slice(), (admin.clone(), feed));
            for (token, symbol) in [(usdc, "USDC"), (coll, "XLM")] {
                let args: Vec<Val> = (token.clone(), Symbol::new(env, symbol)).into_val(env);
                let () = env.invoke_contract(&adapter, &Symbol::new(env, "set_symbol"), args);
            }
            (adapter.clone(), adapter)
        },
        |env, at, args| { env.register_at(at, wasm("private_credit_vault").as_slice(), args); },
    );
    let vault = PrivateCreditVaultClient::new(&w.env, &w.vault);
    for i in 0..5 {
        let s = spend_of(&w.env, &fixtures()["chain"][i]);
        w.env.set_auths(&[]);
        vault.zk_spend(&s.proof, &s.inputs, &w.merchant, &s.max_final_debt, &150, &s.memo_hash);
        let r = w.env.cost_estimate().resources();
        std::println!(
            "spend #{}: instructions {} ({}% of 400M) | memory {} | entries read {} write {} | bytes read {} write {} | events {}",
            i + 1, r.instructions, r.instructions * 100 / TESTNET_MAX_INSTRUCTIONS, r.mem_bytes,
            r.disk_read_entries + r.memory_read_entries, r.write_entries, r.disk_read_bytes, r.write_bytes, r.contract_events_size_bytes,
        );
        assert!(r.instructions < TESTNET_MAX_INSTRUCTIONS / 2, "keep at least 2x headroom");
        assert!(r.mem_bytes < 41_943_040 && r.write_entries <= 200 && r.write_bytes <= 132_096 && r.contract_events_size_bytes <= 16_384);
        w.env.mock_all_auths();
        w.env.cost_estimate().budget().reset_unlimited();
    }
}
