//! PrivateCreditVault integration tests: real pinned Blend V2 pool WASM, real BLS12-381 Groth16 proofs, no mocked verifier.
mod common;
use common::*;
use blend_contract_sdk::pool;
use private_credit_vault::{DataKey, Error, PrivateCreditVault, PrivateCreditVaultClient};
use soroban_sdk::{
    testutils::{storage::{Instance as _, Persistent as _}, Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    Address, BytesN, IntoVal, Map, Val, Vec, U256,
};

fn setup() -> World {
    world(
        |env, _, usdc, coll| {
            let mock = || {
                let o = env.register(MockOracle, ());
                let c = MockOracleClient::new(env, &o);
                c.set(usdc, &U, &NOW);
                c.set(coll, &U, &NOW);
                o
            };
            (mock(), mock())
        },
        |env, at, args| { env.register_at(at, PrivateCreditVault, args); },
    )
}
fn vault(w: &World) -> PrivateCreditVaultClient<'_> { PrivateCreditVaultClient::new(&w.env, &w.vault) }
fn bal(w: &World, who: &Address) -> i128 { TokenClient::new(&w.env, &w.usdc).balance(who) }
fn chain(w: &World, i: usize) -> Spend { spend_of(&w.env, &fixtures()["chain"][i]) }
fn named(w: &World, name: &str) -> Spend { spend_of(&w.env, &fixtures()[name]) }

type CallResult = Result<Result<(), soroban_sdk::ConversionError>, Result<soroban_sdk::Error, soroban_sdk::InvokeError>>;
/// Submit with no authorization of any kind available: the proof is the only thing that can allow it.
fn submit_to(w: &World, s: &Spend, recipient: &Address, tx_expiry: u32) -> CallResult {
    w.env.set_auths(&[]);
    let r = vault(w).try_zk_spend(&s.proof, &s.inputs, recipient, &s.max_final_debt, &tx_expiry, &s.memo_hash);
    w.env.mock_all_auths();
    w.env.cost_estimate().budget().reset_unlimited();
    r
}
fn submit(w: &World, s: &Spend) -> CallResult { submit_to(w, s, &w.merchant, 150) }
fn err(e: Error) -> CallResult { Err(Ok(soroban_sdk::Error::from_contract_error(e as u32))) }

/// Everything a rejected spend must leave untouched: debt, merchant and vault USDC, the tree and the collateral.
fn snapshot(w: &World) -> (Map<u32, i128>, i128, i128, u32, U256, Map<u32, i128>) {
    let p = pool::Client::new(&w.env, &w.pool).get_positions(&w.vault);
    (p.liabilities, bal(w, &w.merchant), bal(w, &w.vault), vault(w).leaf_count(), vault(w).get_state_root(), p.collateral)
}
fn scalar_order(w: &World) -> U256 {
    U256::from_be_bytes(&w.env, &soroban_sdk::Bytes::from_array(&w.env, &[
        0x73, 0xed, 0xa7, 0x53, 0x29, 0x9d, 0x7d, 0x48, 0x33, 0x39, 0xd8, 0x08, 0x09, 0xa1, 0xd8, 0x05,
        0x53, 0xbd, 0xa4, 0x02, 0xff, 0xfe, 0x5b, 0xfe, 0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x01,
    ]))
}

#[test]
fn gasless_private_spend_pays_the_merchant_with_no_signature() {
    let w = setup();
    let s = chain(&w, 0);
    assert_eq!(vault(&w).get_state_root(), u256(&w.env, &fixtures()["emptyStateRoot"]), "contract and SDK agree on the empty tree");
    w.env.set_auths(&[]);
    vault(&w).zk_spend(&s.proof, &s.inputs, &w.merchant, &s.max_final_debt, &150, &s.memo_hash);
    assert!(w.env.auths().is_empty(), "no account had to authorize anything");
    w.env.cost_estimate().budget().reset_unlimited();
    assert_eq!((bal(&w, &w.merchant), bal(&w, &w.vault)), (20 * U, 0));
    assert_eq!(pool::Client::new(&w.env, &w.pool).get_positions(&w.vault).liabilities.len(), 1);
    assert!(vault(&w).is_spent(&s.inputs.nullifier));
    assert_eq!((vault(&w).leaf_count(), vault(&w).get_leaf(&0)), (1, Some(s.inputs.new_state_commit.clone())));
    assert_eq!(vault(&w).get_state_root(), u256(&w.env, &fixtures()["chain"][0]["rootAfter"]));
    // The leaf, the nullifier and the tree live 500,000 ledgers, not just the network minimum.
    w.env.as_contract(&w.vault, || {
        for key in [DataKey::Leaf(0), DataKey::Nullifier(s.inputs.nullifier.clone()), DataKey::Tree] {
            assert_eq!(w.env.storage().persistent().get_ttl(&key), 500_000);
        }
    });
}

#[test]
fn a_spend_never_pays_the_code_rent() {
    let w = setup();
    let ttl = || w.env.as_contract(&w.vault, || w.env.storage().instance().get_ttl());
    w.env.ledger().set_sequence_number(100);
    assert_eq!(ttl(), 500_000, "paid at deploy");
    let s = chain(&w, 0);
    w.env.ledger().set_sequence_number(140); // still inside the proof's bound
    submit(&w, &s).unwrap().unwrap();
    assert_eq!(ttl(), 500_000 - 40, "zk_spend leaves the instance alone");
}

#[test]
fn chained_variable_spends_follow_the_sdk_tree() {
    let w = setup();
    let mut paid = 0;
    for (i, amount) in [20, 30, 5, 5, 5].into_iter().enumerate() {
        let s = chain(&w, i);
        assert_eq!(s.inputs.state_root, vault(&w).get_state_root(), "proof {i} was made on the root the contract has now");
        submit(&w, &s).unwrap().unwrap();
        paid += amount * U;
        assert_eq!((bal(&w, &w.merchant), bal(&w, &w.vault), vault(&w).leaf_count()), (paid, 0, i as u32 + 1));
        assert_eq!(vault(&w).get_state_root(), u256(&w.env, &fixtures()["chain"][i]["rootAfter"]), "root after append {i}");
    }
    // An old root is still accepted, but its nullifier is not.
    assert!(vault(&w).is_known_root(&u256(&w.env, &fixtures()["emptyStateRoot"])));
    assert_eq!(submit(&w, &chain(&w, 0)), err(Error::NullifierSpent));
}

#[test]
fn tampered_proofs_and_arguments_are_rejected() {
    let w = setup();
    let before = snapshot(&w);
    let good = chain(&w, 0);
    let mut s = good.clone();
    s.inputs.amount = 200 * U; // a relayer inflating the amount
    assert_eq!(submit(&w, &s), err(Error::InvalidProof));
    let mut s = good.clone();
    s.proof.c = chain(&w, 1).proof.c; // a valid curve point from another proof
    assert_eq!(submit(&w, &s), err(Error::InvalidProof));
    let mut s = good.clone();
    s.inputs.new_state_commit = chain(&w, 1).inputs.new_state_commit;
    assert_eq!(submit(&w, &s), err(Error::InvalidProof));
    let mut s = good.clone();
    s.inputs.min_ledger_bound = 10_000; // stretching the proof's lifetime
    assert_eq!(submit(&w, &s), err(Error::InvalidProof));
    // Recipient, debt cap and memo are recomputed on-chain, so they cannot be swapped.
    assert_eq!(submit_to(&w, &good, &Address::generate(&w.env), 150), err(Error::BadRecipient));
    let mut s = good.clone();
    s.max_final_debt += 1;
    assert_eq!(submit(&w, &s), err(Error::ContextMismatch));
    let mut s = good.clone();
    s.memo_hash = BytesN::from_array(&w.env, &[8; 32]);
    assert_eq!(submit(&w, &s), err(Error::ContextMismatch));
    assert_eq!(submit_to(&w, &good, &w.vault, 150), err(Error::BadRecipient));
    assert_eq!(submit_to(&w, &good, &w.pool, 150), err(Error::BadRecipient));
    let mut s = good.clone();
    s.inputs.amount = 0;
    assert_eq!(submit(&w, &s), err(Error::BadAmount));
    assert_eq!(snapshot(&w), before);
    assert!(!vault(&w).is_spent(&good.inputs.nullifier));
}

#[test]
fn non_canonical_inputs_cannot_replay_a_spent_nullifier() {
    let w = setup();
    let good = chain(&w, 0);
    submit(&w, &good).unwrap().unwrap();
    let before = snapshot(&w);
    let r = scalar_order(&w);
    let mut alias = good.clone();
    alias.inputs.nullifier = alias.inputs.nullifier.add(&r); // same field element, different 32 bytes: the pairing would accept it
    assert!(!vault(&w).is_spent(&alias.inputs.nullifier), "a plain lookup would miss it");
    assert_eq!(submit(&w, &alias), err(Error::NonCanonicalInput));
    let fields: [fn(&mut private_credit_vault::PublicInputs) -> &mut U256; 6] = [
        |p| &mut p.active_cards_root, |p| &mut p.state_root, |p| &mut p.nullifier, |p| &mut p.new_state_commit, |p| &mut p.recipient_hash, |p| &mut p.vault_context_hash,
    ];
    for field in fields {
        let mut s = good.clone();
        let v = field(&mut s.inputs);
        *v = v.add(&r);
        assert_eq!(submit(&w, &s), err(Error::NonCanonicalInput));
    }
    assert!(vault(&w).try_set_active_cards_root(&r).is_err());
    assert_eq!(snapshot(&w), before);
}

#[test]
fn one_card_state_can_be_spent_only_once() {
    let w = setup();
    submit(&w, &chain(&w, 0)).unwrap().unwrap();
    let before = snapshot(&w);
    assert_eq!(submit(&w, &chain(&w, 0)), err(Error::NullifierSpent)); // exact replay
    let other = named(&w, "sameStateAgain"); // a different valid proof of the same first state
    assert_eq!(other.inputs.nullifier, chain(&w, 0).inputs.nullifier);
    assert_eq!(submit(&w, &other), err(Error::NullifierSpent));
    assert_eq!(snapshot(&w), before);
}

#[test]
fn revoking_a_card_is_instant_and_leaves_the_others_working() {
    let w = setup();
    let s = chain(&w, 0);
    // Only the sponsor can change the card set.
    let stranger = Address::generate(&w.env);
    let new_root = u256(&w.env, &fixtures()["activeRootWithoutA"]);
    let args: Vec<Val> = (new_root.clone(),).into_val(&w.env);
    w.env.mock_auths(&[MockAuth { address: &stranger, invoke: &MockAuthInvoke { contract: &w.vault, fn_name: "set_active_cards_root", args, sub_invokes: &[] } }]);
    assert!(vault(&w).try_set_active_cards_root(&new_root).is_err());
    w.env.mock_all_auths();
    vault(&w).set_active_cards_root(&new_root);
    assert_eq!(w.env.auths()[0].0, w.sponsor);
    let before = snapshot(&w);
    assert_eq!(submit(&w, &s), err(Error::StaleActiveRoot));
    assert_eq!(snapshot(&w), before);
    submit(&w, &named(&w, "cardBAfterRevokingA")).unwrap().unwrap();
    assert_eq!(bal(&w, &w.merchant), 10 * U);
}

#[test]
fn stressed_health_and_debt_cap_revert_everything() {
    let w = setup();
    let before = snapshot(&w);
    // 401 USDC passes Blend's own health check and the card limit, but not a 20% price drop with a 1.30 floor.
    let s = named(&w, "overStressLimit");
    assert_eq!(submit(&w, &s), err(Error::StressHf));
    assert_eq!(snapshot(&w), before);
    assert!(!vault(&w).is_spent(&s.inputs.nullifier), "a reverted spend burns nothing");
    assert_eq!(submit(&w, &named(&w, "tightDebtCap")), err(Error::DebtTooHigh)); // borrow 20 with a signed cap of 10
    assert_eq!(snapshot(&w), before);
    submit(&w, &chain(&w, 0)).unwrap().unwrap(); // the same card state still works for a sane amount
}

#[test]
fn oracle_root_and_expiry_guards() {
    let w = setup();
    let before = snapshot(&w);
    let s = chain(&w, 0);
    assert_eq!(submit(&w, &chain(&w, 1)), err(Error::UnknownStateRoot)); // built on a root this vault never had
    let reference = MockOracleClient::new(&w.env, &w.ref_oracle);
    let usdc_price = |price: i128, at: u64| reference.set(&w.usdc, &price, &at);
    usdc_price(U, NOW - 1_801);
    assert_eq!(submit(&w, &s), err(Error::BadOracle));
    usdc_price(U + U / 50, NOW); // 2% away from the pool oracle
    assert_eq!(submit(&w, &s), err(Error::OracleDeviation));
    usdc_price(U, NOW);
    assert_eq!(submit_to(&w, &s, &w.merchant, 99), err(Error::Expired)); // relayer's own expiry passed
    w.env.ledger().set_sequence_number(151); // past the bound inside the proof
    assert_eq!(submit_to(&w, &s, &w.merchant, 500), err(Error::Expired));
    w.env.ledger().set_sequence_number(150);
    assert_eq!(snapshot(&w), before);
    submit(&w, &s).unwrap().unwrap();
}

#[test]
fn anyone_repays_with_dust_refunded_and_only_the_sponsor_withdraws() {
    let w = setup();
    submit(&w, &chain(&w, 0)).unwrap().unwrap();
    let payer = Address::generate(&w.env);
    StellarAssetClient::new(&w.env, &w.usdc).mint(&payer, &(30 * U));
    vault(&w).repay(&payer, &(30 * U)); // over-repay: Blend takes the debt and refunds the rest
    let paid = 30 * U - bal(&w, &payer);
    assert!((20 * U..=20 * U + 1_000).contains(&paid), "payer only pays the debt, got {paid}");
    assert!(pool::Client::new(&w.env, &w.pool).get_positions(&w.vault).liabilities.is_empty());
    assert_eq!(bal(&w, &w.vault), 0);
    let amount: Vec<Val> = (100 * U,).into_val(&w.env);
    w.env.mock_auths(&[MockAuth { address: &payer, invoke: &MockAuthInvoke { contract: &w.vault, fn_name: "withdraw_collateral", args: amount, sub_invokes: &[] } }]);
    assert!(vault(&w).try_withdraw_collateral(&(100 * U)).is_err());
    w.env.mock_all_auths();
    vault(&w).withdraw_collateral(&(100 * U));
    assert_eq!(TokenClient::new(&w.env, &w.coll).balance(&w.sponsor), 100 * U);
    // A donation to the vault must not block spending (postconditions compare deltas).
    StellarAssetClient::new(&w.env, &w.usdc).mint(&w.vault, &1);
    submit(&w, &chain(&w, 1)).unwrap().unwrap();
    assert_eq!(bal(&w, &w.vault), 1);
}
