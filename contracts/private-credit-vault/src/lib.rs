#![no_std]
//! PrivateCreditVault (V4): one vault per sponsor owns a Blend position; a card holder spends from it by proving, in
//! BLS12-381 Groth16, that an active card with room under its limit authorised exactly this call. The holder signs
//! nothing and holds nothing, so anyone can submit the proof. Testnet only, unaudited, single-contributor setup.
use soroban_poseidon::PoseidonSponge;
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    crypto::bls12_381::{Fr, G1Affine, G2Affine},
    panic_with_error, token, vec, xdr::ToXdr, Address, Bytes, BytesN, Env, Symbol, Vec, U256,
};

/// Pinned Blend V2 pool interface (release v2.0.0), the same file and hash as V1-V3.
pub mod blend_pool {
    soroban_sdk::contractimport!(
        file = "../blend-wasm/pool_v2.0.0.wasm",
        sha256 = "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e"
    );
}

/// Pinned at deploy. No admin, no upgrade.
#[contracttype] #[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub sponsor: Address, pub pool: Address, pub debt_asset: Address, pub coll_asset: Address, pub ref_oracle: Address,
    pub max_oracle_age: u64, pub max_deviation_bps: i128, pub vault_min_stress_hf: i128, pub shock_bps: i128,
}

/// Groth16 verifying key in Soroban encoding (zk/build/vk.soroban.json). ic has one point per public input, plus one.
#[contracttype] #[derive(Clone, Debug, Eq, PartialEq)]
pub struct VerifyingKey { pub alpha: BytesN<96>, pub beta: BytesN<192>, pub gamma: BytesN<192>, pub delta: BytesN<192>, pub ic: Vec<BytesN<96>> }

/// A is sent already negated.
#[contracttype] #[derive(Clone, Debug, Eq, PartialEq)]
pub struct Proof { pub neg_a: BytesN<96>, pub b: BytesN<192>, pub c: BytesN<96> }

/// The circuit's 8 public signals, in order.
#[contracttype] #[derive(Clone, Debug, Eq, PartialEq)]
pub struct PublicInputs {
    pub active_cards_root: U256, pub state_root: U256, pub nullifier: U256, pub new_state_commit: U256,
    pub amount: i128, pub min_ledger_bound: u32, pub recipient_hash: U256, pub vault_context_hash: U256,
}

/// Spend state tree: the incremental frontier and the last ROOT_HISTORY roots.
#[contracttype] #[derive(Clone, Debug, Eq, PartialEq)]
pub struct Tree { pub frontier: Vec<U256>, pub next: u32, pub roots: Vec<U256> }

#[contracttype] #[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey { Config, Vk, ActiveRoot, Zeros, Tree, Nullifier(U256), Leaf(u32) }

#[contracttype] #[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset { Stellar(Address), Other(Symbol) }

#[contracttype] #[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData { pub price: i128, pub timestamp: u64 }

#[contractclient(name = "OracleClient")]
pub trait Sep40 { fn lastprice(env: Env, asset: Asset) -> Option<PriceData>; fn decimals(env: Env) -> u32; }

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    InvalidProof = 1, StaleActiveRoot = 2, UnknownStateRoot = 3, NullifierSpent = 4, Expired = 5, TreeFull = 6,
    BadRecipient = 7, BadOracle = 8, OracleDeviation = 9, StressHf = 10, DebtTooHigh = 11, Reconcile = 12,
    NonCanonicalInput = 13, BadAmount = 14, BadConfig = 15, ContextMismatch = 16,
}

#[contractevent] pub struct CardsRootUpdated { pub new_root: U256 }
#[contractevent] pub struct VaultRepaid { #[topic] pub payer: Address, pub amount: i128 }
#[contractevent]
pub struct PrivateSpend {
    #[topic] pub nullifier: U256, pub new_state_commit: U256, pub leaf_index: u32, pub recipient: Address,
    pub amount: i128, pub memo_hash: BytesN<32>, pub new_debt: i128, pub stressed_hf: i128,
}

pub const DEPTH: u32 = 16;
pub const ROOT_HISTORY: u32 = 32;
const PUBLIC_INPUTS: u32 = 8;
const TTL_MIN: u32 = 100_000;
const TTL_MAX: u32 = 500_000;
const SCALAR_7: i128 = 1_0000000;
const SCALAR_12: i128 = 1_000_000_000_000;
/// BLS12-381 scalar field order r, big-endian.
const R: [u8; 32] = [
    0x73, 0xed, 0xa7, 0x53, 0x29, 0x9d, 0x7d, 0x48, 0x33, 0x39, 0xd8, 0x08, 0x09, 0xa1, 0xd8, 0x05,
    0x53, 0xbd, 0xa4, 0x02, 0xff, 0xfe, 0x5b, 0xfe, 0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x01,
];

fn fail(env: &Env, e: Error) -> ! {
    panic_with_error!(env, e)
}

/// The host reduces scalars mod r, so x and x + r verify alike. Only values below r may reach storage or the verifier.
fn canonical(env: &Env, values: &[&U256]) {
    let r = U256::from_be_bytes(env, &Bytes::from_array(env, &R));
    if values.iter().any(|v| **v >= r) { fail(env, Error::NonCanonicalInput); }
}

fn cfg(env: &Env) -> Config {
    env.storage().instance().get(&DataKey::Config).unwrap()
}

/// Renew the instance and code. Only calls made by the sponsor or a repayer do it, never `zk_spend`: the rent for the
/// code is far above a relayer's normal fee.
fn renew(env: &Env) {
    env.storage().instance().extend_ttl(TTL_MIN, TTL_MAX);
}

fn keep<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &DataKey, value: &V) {
    env.storage().persistent().set(key, value);
    // Threshold = target: a new entry already lives longer than TTL_MIN on the network, so a lower one would do nothing.
    env.storage().persistent().extend_ttl(key, TTL_MAX, TTL_MAX);
}

fn tree(env: &Env) -> Tree {
    env.storage().persistent().get(&DataKey::Tree).unwrap()
}

/// Root of the roots ring that was written last.
fn latest_root(t: &Tree) -> U256 {
    t.roots.get_unchecked(t.next % ROOT_HISTORY)
}

/// One Blend request on the vault's own position: `spender` supplies tokens, `to` receives them (Blend V2 submit).
fn submit(env: &Env, c: &Config, spender: &Address, to: &Address, request_type: u32, asset: &Address, amount: i128) {
    let me = env.current_contract_address();
    let r = blend_pool::Request { address: asset.clone(), amount, request_type };
    blend_pool::Client::new(env, &c.pool).submit(&me, spender, to, &vec![env, r]);
}

#[contract]
pub struct PrivateCreditVault;

#[contractimpl]
impl PrivateCreditVault {
    pub fn __constructor(env: Env, config: Config, vk: VerifyingKey) {
        let bad = config.max_oracle_age == 0 || config.vault_min_stress_hf <= SCALAR_7 || config.max_deviation_bps < 0
            || config.shock_bps <= 0 || config.shock_bps >= 10_000 || vk.ic.len() != PUBLIC_INPUTS + 1;
        if bad || config.pool == config.debt_asset || config.debt_asset == config.coll_asset { fail(&env, Error::BadConfig); }
        env.storage().instance().set(&DataKey::Config, &config);
        env.storage().instance().set(&DataKey::Vk, &vk);
        env.storage().instance().set(&DataKey::ActiveRoot, &U256::from_u32(&env, 0)); // no cards yet: no proof can match
        // Empty-subtree hashes; the last one is the empty tree's root.
        let mut hasher = PoseidonSponge::<3, Fr>::new(&env);
        let mut zero = U256::from_u32(&env, 0);
        let mut zeros = Vec::new(&env);
        for _ in 0..DEPTH {
            zeros.push_back(zero.clone());
            zero = hasher.compute_hash(&vec![&env, zero.clone(), zero]);
        }
        let mut roots = Vec::new(&env);
        for _ in 0..ROOT_HISTORY { roots.push_back(zero.clone()); }
        env.storage().instance().set(&DataKey::Zeros, &zeros);
        keep(&env, &DataKey::Tree, &Tree { frontier: zeros, next: 0, roots });
        env.storage().instance().extend_ttl(TTL_MAX, TTL_MAX);
    }

    /// Sponsor only. XLM goes from the sponsor straight into the vault's Blend position; the vault never holds it.
    pub fn deposit_collateral(env: Env, amount: i128) {
        let c = cfg(&env);
        c.sponsor.require_auth();
        renew(&env);
        if amount <= 0 { fail(&env, Error::BadAmount); }
        submit(&env, &c, &c.sponsor, &env.current_contract_address(), 2, &c.coll_asset, amount);
    }

    /// Sponsor only; Blend itself reverts a withdrawal that would break the vault's health.
    pub fn withdraw_collateral(env: Env, amount: i128) {
        let c = cfg(&env);
        c.sponsor.require_auth();
        renew(&env);
        if amount <= 0 { fail(&env, Error::BadAmount); }
        submit(&env, &c, &env.current_contract_address(), &c.sponsor, 3, &c.coll_asset, amount);
    }

    /// Sponsor only. Adds, changes or revokes cards in one step: proofs against any earlier root stop working at once.
    pub fn set_active_cards_root(env: Env, new_root: U256) {
        cfg(&env).sponsor.require_auth();
        renew(&env);
        canonical(&env, &[&new_root]);
        env.storage().instance().set(&DataKey::ActiveRoot, &new_root);
        CardsRootUpdated { new_root }.publish(&env);
    }

    /// No signature: the proof is the authorisation, and it fixes the amount, recipient, debt cap, memo and vault.
    pub fn zk_spend(env: Env, proof: Proof, pub_inputs: PublicInputs, recipient: Address, max_final_debt: i128, tx_expiry: u32, memo_hash: BytesN<32>) {
        let p = pub_inputs;
        // First of all: non-canonical scalars never reach the nullifier lookup or the pairing check.
        canonical(&env, &[&p.active_cards_root, &p.state_root, &p.nullifier, &p.new_state_commit, &p.recipient_hash, &p.vault_context_hash]);
        let c = cfg(&env);
        let (me, now) = (env.current_contract_address(), env.ledger().sequence());
        if now > tx_expiry || now > p.min_ledger_bound { fail(&env, Error::Expired); }
        if recipient == me || recipient == c.pool { fail(&env, Error::BadRecipient); }
        if p.amount <= 0 { fail(&env, Error::BadAmount); }
        if p.active_cards_root != env.storage().instance().get::<_, U256>(&DataKey::ActiveRoot).unwrap() { fail(&env, Error::StaleActiveRoot); }
        let mut t = tree(&env);
        if !t.roots.contains(&p.state_root) { fail(&env, Error::UnknownStateRoot); }
        let spent = DataKey::Nullifier(p.nullifier.clone());
        if env.storage().persistent().has(&spent) { fail(&env, Error::NullifierSpent); }
        // The call's own arguments must be the ones the proof was made for.
        let mut context = Bytes::new(&env);
        context.append(&env.ledger().network_id().into());
        context.append(&me.clone().to_xdr(&env));
        context.append(&memo_hash.clone().into());
        context.extend_from_array(&max_final_debt.to_be_bytes());
        if p.recipient_hash != field_hash(&env, &recipient.clone().to_xdr(&env)) { fail(&env, Error::BadRecipient); }
        if p.vault_context_hash != field_hash(&env, &context) { fail(&env, Error::ContextMismatch); }
        if t.next >= 1 << DEPTH { fail(&env, Error::TreeFull); }
        if !verify(&env, &proof, &p) { fail(&env, Error::InvalidProof); }
        let pool = blend_pool::Client::new(&env, &c.pool);
        let [debt_price, coll_price] = checked_prices(&env, &c, &pool.get_config().oracle);

        keep(&env, &spent, &true);
        let leaf_index = t.next;
        append(&env, &mut t, &p.new_state_commit);
        keep(&env, &DataKey::Leaf(leaf_index), &p.new_state_commit);
        keep(&env, &DataKey::Tree, &t);

        let tok = token::Client::new(&env, &c.debt_asset);
        let (vault0, recipient0) = (tok.balance(&me), tok.balance(&recipient));
        let coll0 = pool.get_positions(&me).collateral;
        submit(&env, &c, &me, &recipient, 4, &c.debt_asset, p.amount); // Blend checks its own HF
        // The vault passes nothing through itself. Compared as a delta so a donation cannot block every spend.
        let paid = tok.balance(&recipient) - recipient0 == p.amount;
        let pos = pool.get_positions(&me); // only the vault can change its position: one collateral, one debt
        if !paid || tok.balance(&me) != vault0 || pos.collateral != coll0 || pos.collateral.len() > 1 || pos.liabilities.len() != 1 {
            fail(&env, Error::Reconcile);
        }
        let (debt, coll) = (pool.get_reserve(&c.debt_asset), pool.get_reserve(&c.coll_asset));
        let new_debt = (pos.liabilities.get(debt.config.index).unwrap_or(0) * debt.data.d_rate + SCALAR_12 - 1) / SCALAR_12;
        if new_debt > max_final_debt { fail(&env, Error::DebtTooHigh); }
        // Blend-style HF (7 decimals) after collateral value falls by `shock_bps`. Liabilities round up. Same math as V3.
        let coll_amount = pos.collateral.get(coll.config.index).unwrap_or(0) * coll.data.b_rate / SCALAR_12;
        let coll_value = coll_amount * coll.config.c_factor as i128 / SCALAR_7 * coll_price / 10i128.pow(coll.config.decimals);
        let debt_value = new_debt * SCALAR_7 / debt.config.l_factor as i128 * debt_price / 10i128.pow(debt.config.decimals);
        let stressed_hf = coll_value * (10_000 - c.shock_bps) / 10_000 * SCALAR_7 / debt_value;
        if stressed_hf < c.vault_min_stress_hf { fail(&env, Error::StressHf); }
        PrivateSpend {
            nullifier: p.nullifier, new_state_commit: p.new_state_commit, leaf_index, recipient,
            amount: p.amount, memo_hash, new_debt, stressed_hf,
        }.publish(&env);
    }

    /// Anyone may pay down the vault's debt; Blend refunds any over-repayment straight to the payer.
    pub fn repay(env: Env, payer: Address, amount: i128) {
        payer.require_auth();
        let c = cfg(&env);
        renew(&env);
        if amount <= 0 { fail(&env, Error::BadAmount); }
        let (tok, me) = (token::Client::new(&env, &c.debt_asset), env.current_contract_address());
        let vault0 = tok.balance(&me);
        submit(&env, &c, &payer, &payer, 5, &c.debt_asset, amount);
        if tok.balance(&me) != vault0 { fail(&env, Error::Reconcile); }
        VaultRepaid { payer, amount }.publish(&env);
    }

    // ---------- read only ----------
    pub fn get_config(env: Env) -> Config { env.storage().instance().get(&DataKey::Config).unwrap() }
    pub fn get_vk(env: Env) -> VerifyingKey { env.storage().instance().get(&DataKey::Vk).unwrap() }
    pub fn get_active_root(env: Env) -> U256 { env.storage().instance().get(&DataKey::ActiveRoot).unwrap() }
    pub fn get_state_root(env: Env) -> U256 { latest_root(&tree(&env)) }
    pub fn is_known_root(env: Env, root: U256) -> bool { tree(&env).roots.contains(&root) }
    pub fn is_spent(env: Env, nullifier: U256) -> bool { env.storage().persistent().has(&DataKey::Nullifier(nullifier)) }
    pub fn leaf_count(env: Env) -> u32 { tree(&env).next }
    /// Every commitment stays readable, so a card holder can rebuild the tree long after RPC events are gone.
    pub fn get_leaf(env: Env, index: u32) -> Option<U256> { env.storage().persistent().get(&DataKey::Leaf(index)) }
}

/// SHA-256 with the top byte cleared (248 bits, below r), as in sdk/zk.ts.
fn field_hash(env: &Env, data: &Bytes) -> U256 {
    let mut h = env.crypto().sha256(data).to_array();
    h[0] = 0;
    U256::from_be_bytes(env, &Bytes::from_array(env, &h))
}

/// Groth16: vk_x = IC0 + sum(input_i * IC_i), then e(neg_a, b) e(alpha, beta) e(vk_x, gamma) e(c, delta) == 1.
fn verify(env: &Env, proof: &Proof, p: &PublicInputs) -> bool {
    let vk: VerifyingKey = env.storage().instance().get(&DataKey::Vk).unwrap();
    let inputs = [
        p.active_cards_root.clone(), p.state_root.clone(), p.nullifier.clone(), p.new_state_commit.clone(),
        U256::from_u128(env, p.amount as u128), U256::from_u32(env, p.min_ledger_bound), p.recipient_hash.clone(), p.vault_context_hash.clone(),
    ];
    let bls = env.crypto().bls12_381();
    let mut points = Vec::new(env);
    let mut scalars = Vec::new(env);
    for (i, v) in inputs.into_iter().enumerate() {
        points.push_back(G1Affine::from_bytes(vk.ic.get_unchecked(i as u32 + 1)));
        scalars.push_back(Fr::from_u256(v));
    }
    let vk_x = bls.g1_add(&G1Affine::from_bytes(vk.ic.get_unchecked(0)), &bls.g1_msm(points, scalars));
    let g1 = vec![env, G1Affine::from_bytes(proof.neg_a.clone()), G1Affine::from_bytes(vk.alpha), vk_x, G1Affine::from_bytes(proof.c.clone())];
    let g2 = vec![env, G2Affine::from_bytes(proof.b.clone()), G2Affine::from_bytes(vk.beta), G2Affine::from_bytes(vk.gamma), G2Affine::from_bytes(vk.delta)];
    bls.pairing_check(g1, g2)
}

/// Add a commitment at `t.next`: DEPTH Poseidon hashes along its path, then record the new root.
fn append(env: &Env, t: &mut Tree, leaf: &U256) {
    let zeros: Vec<U256> = env.storage().instance().get(&DataKey::Zeros).unwrap();
    let mut hasher = PoseidonSponge::<3, Fr>::new(env);
    let (mut index, mut node) = (t.next, leaf.clone());
    for level in 0..DEPTH {
        let (left, right) = if index % 2 == 0 {
            t.frontier.set(level, node.clone());
            (node, zeros.get_unchecked(level))
        } else {
            (t.frontier.get_unchecked(level), node)
        };
        node = hasher.compute_hash(&vec![env, left, right]);
        index /= 2;
    }
    t.next += 1;
    t.roots.set(t.next % ROOT_HISTORY, node);
}

/// Fresh pool-oracle prices for [debt, collateral], each within max deviation of the independent oracle.
fn checked_prices(env: &Env, c: &Config, oracle: &Address) -> [i128; 2] {
    let (main, reference) = (OracleClient::new(env, oracle), OracleClient::new(env, &c.ref_oracle));
    let (md, rd) = (main.decimals(), reference.decimals());
    let now = env.ledger().timestamp();
    let fresh = |o: &OracleClient, asset: &Address| {
        let p = o.try_lastprice(&Asset::Stellar(asset.clone())).ok().and_then(|r| r.ok()).flatten();
        match p {
            Some(p) if p.price > 0 && p.timestamp <= now && now - p.timestamp <= c.max_oracle_age => p.price,
            _ => fail(env, Error::BadOracle),
        }
    };
    [&c.debt_asset, &c.coll_asset].map(|asset| {
        let (p, r) = (fresh(&main, asset), fresh(&reference, asset));
        let (pn, rn) = (p * 10i128.pow(rd), r * 10i128.pow(md));
        if (pn - rn).abs() * 10_000 / rn > c.max_deviation_bps { fail(env, Error::OracleDeviation); }
        p
    })
}
