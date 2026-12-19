//! Feeds the bytes from zk/build to a real Soroban host (soroban-sdk 25.3.2): encoding, pairing check, hashes, cost.
use soroban_poseidon::poseidon_hash;
use soroban_sdk::{
    crypto::bls12_381::{Fr, G1Affine, G2Affine},
    vec, xdr::ToXdr, Address, Bytes, Env, String as SString, Vec, U256,
};

const VK: &str = include_str!("../../build/vk.soroban.json");
const SAMPLE: &str = include_str!("../../build/sample_spend.json");

fn json(s: &str) -> serde_json::Value { serde_json::from_str(s).unwrap() }
fn hex<const N: usize>(v: &serde_json::Value) -> [u8; N] {
    let s = v.as_str().unwrap();
    assert_eq!(s.len(), 2 * N);
    core::array::from_fn(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap())
}
fn g1(e: &Env, v: &serde_json::Value) -> G1Affine { G1Affine::from_array(e, &hex::<96>(v)) }
fn g2(e: &Env, v: &serde_json::Value) -> G2Affine { G2Affine::from_array(e, &hex::<192>(v)) }
fn u256(e: &Env, v: &serde_json::Value) -> U256 { U256::from_be_bytes(e, &Bytes::from_array(e, &hex::<32>(v))) }

/// The verifier Gate 2 will put in the contract: vk_x = IC0 + sum(pub_i * IC_i), then one pairing check.
fn verify(e: &Env, public: &[U256]) -> bool {
    e.cost_estimate().budget().reset_unlimited(); // several verifications share one test Env
    let (vk, s) = (json(VK), json(SAMPLE));
    let ic = vk["ic"].as_array().unwrap();
    assert_eq!(ic.len(), public.len() + 1);
    let bls = e.crypto().bls12_381();
    let mut points: Vec<G1Affine> = vec![e];
    let mut scalars: Vec<Fr> = vec![e];
    for (i, p) in public.iter().enumerate() {
        points.push_back(g1(e, &ic[i + 1]));
        scalars.push_back(Fr::from_u256(p.clone()));
    }
    let vk_x = bls.g1_add(&g1(e, &ic[0]), &bls.g1_msm(points, scalars));
    let a = vec![e, g1(e, &s["proof"]["neg_a"]), g1(e, &vk["alpha"]), vk_x, g1(e, &s["proof"]["c"])];
    let b = vec![e, g2(e, &s["proof"]["b"]), g2(e, &vk["beta"]), g2(e, &vk["gamma"]), g2(e, &vk["delta"])];
    bls.pairing_check(a, b)
}
fn publics(e: &Env) -> std::vec::Vec<U256> { json(SAMPLE)["public"].as_array().unwrap().iter().map(|v| u256(e, v)).collect() }

#[test]
fn snarkjs_proof_verifies_on_the_soroban_host() {
    let e = Env::default();
    let p = publics(&e);
    assert!(verify(&e, &p));
    for i in 0..p.len() {
        let mut bad = p.clone();
        bad[i] = bad[i].add(&U256::from_u32(&e, 1));
        assert!(!verify(&e, &bad), "public input {i} is not bound");
    }
}

#[test]
fn host_reduces_non_canonical_inputs_so_the_contract_must_reject_them() {
    let e = Env::default();
    let mut p = publics(&e);
    let r = U256::from_be_bytes(&e, &Bytes::from_array(&e, &[
        0x73, 0xed, 0xa7, 0x53, 0x29, 0x9d, 0x7d, 0x48, 0x33, 0x39, 0xd8, 0x08, 0x09, 0xa1, 0xd8, 0x05,
        0x53, 0xbd, 0xa4, 0x02, 0xff, 0xfe, 0x5b, 0xfe, 0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x01,
    ]));
    p[2] = p[2].add(&r); // nullifier + r: a different 32 bytes, the same field element
    assert!(verify(&e, &p), "if this fails, the Gate 2 canonical check is no longer needed");
}

#[test]
fn recipient_and_context_hashes_match_the_sdk() {
    let e = Env::default();
    let s = json(SAMPLE);
    let address = |k: &str| Address::from_string(&SString::from_str(&e, s[k].as_str().unwrap()));
    let field = |b: Bytes| { let mut h = e.crypto().sha256(&b).to_array(); h[0] = 0; h };
    let p: std::vec::Vec<[u8; 32]> = s["public"].as_array().unwrap().iter().map(hex::<32>).collect();

    assert_eq!(field(address("recipient").to_xdr(&e)), p[6], "recipient_hash");

    let mut b = Bytes::new(&e);
    let network = e.crypto().sha256(&Bytes::from_slice(&e, s["networkPassphrase"].as_str().unwrap().as_bytes())).to_array();
    b.extend_from_array(&network);
    b.append(&address("vault").to_xdr(&e));
    b.extend_from_array(&hex::<32>(&s["memoHash"]));
    b.extend_from_array(&s["maxFinalDebt"].as_str().unwrap().parse::<i128>().unwrap().to_be_bytes());
    assert_eq!(field(b), p[7], "vault_context_hash");
}

#[test]
fn host_poseidon_matches_the_circuit_tree() {
    let e = Env::default();
    e.cost_estimate().budget().reset_unlimited();
    let s = json(SAMPLE);
    let h = |l: U256, r: U256| poseidon_hash::<3, Fr>(&e, &vec![&e, l, r]);
    assert_eq!(h(u256(&e, &s["node"]["left"]), u256(&e, &s["node"]["right"])), u256(&e, &s["node"]["out"]));
    let mut zero = U256::from_u32(&e, 0);
    for _ in 0..16 { zero = h(zero.clone(), zero); }
    assert_eq!(zero, u256(&e, &s["emptyStateRoot"]), "empty depth-16 state root");
}

/// Host-function cost only (no contract Wasm, no Blend borrow): an early reading for the Gate 2 budget watchpoint.
#[test]
fn print_cpu_instructions() {
    let e = Env::default();
    let p = publics(&e);
    e.cost_estimate().budget().reset_unlimited();
    assert!(verify(&e, &p));
    println!("groth16 verify (msm of 8 + 4 pairings): {} instructions", e.cost_estimate().budget().cpu_instruction_cost());
    e.cost_estimate().budget().reset_unlimited();
    let mut x = U256::from_u32(&e, 0);
    for _ in 0..16 { x = poseidon_hash::<3, Fr>(&e, &vec![&e, x.clone(), x]); }
    println!("16 poseidon hashes (one tree append): {} instructions", e.cost_estimate().budget().cpu_instruction_cost());
}
