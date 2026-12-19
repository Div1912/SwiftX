pragma circom 2.1.9;
// SWITCH V4 private spend. Compile with --prime bls12381 (see zk/scripts/setup.ts).
//
// A card holder proves: my card is in the sponsor's current active set, this spend stays within its cumulative limit,
// and the old spend state I consume (if any) is in the vault's state tree. Public inputs, in this order (IC[9]):
//   active_cards_root, state_root, nullifier, new_state_commit, amount, min_ledger_bound, recipient_hash, vault_context_hash

include "circomlib/circuits/bitify.circom";
include "circomlib/circuits/comparators.circom";
include "poseidon.circom";

// Root of a depth-DEPTH tree from a leaf, its index (range checked to DEPTH bits) and its siblings.
template MerkleRoot(DEPTH) {
    signal input leaf;
    signal input index;
    signal input path[DEPTH];
    signal output root;

    component bits = Num2Bits(DEPTH);
    bits.in <== index;
    component node[DEPTH];
    signal cur[DEPTH + 1];
    signal swap[DEPTH];
    cur[0] <== leaf;
    for (var i = 0; i < DEPTH; i++) {
        swap[i] <== bits.out[i] * (path[i] - cur[i]);
        node[i] = HashNode();
        node[i].left <== cur[i] + swap[i];
        node[i].right <== path[i] - swap[i];
        cur[i + 1] <== node[i].out;
    }
    root <== cur[DEPTH];
}

template PrivateSpend(ACTIVE_DEPTH, STATE_DEPTH) {
    // public
    signal input active_cards_root;
    signal input state_root;
    signal input nullifier;
    signal input new_state_commit;
    signal input amount;
    signal input min_ledger_bound;
    signal input recipient_hash;
    signal input vault_context_hash;
    // private
    signal input card_secret;
    signal input card_limit;
    signal input expiry_ledger;
    signal input slot_index;
    signal input is_first_spend;
    signal input old_spent;
    signal input old_salt;
    signal input new_salt;
    signal input active_path[ACTIVE_DEPTH];
    signal input state_index;
    signal input state_path[STATE_DEPTH];

    // Domain tags, held in the Poseidon capacity cell.
    var ACTIVE_LEAF = 1;
    var STATE_LEAF = 2;
    var NULLIFIER_FIRST = 3;
    var NULLIFIER_SPEND = 4;

    // 1. The card is in the sponsor's current active set (a revoked slot holds 0, which no card hashes to).
    component leaf = HashTagged(ACTIVE_LEAF);
    leaf.in[0] <== card_secret;
    leaf.in[1] <== card_limit;
    leaf.in[2] <== expiry_ledger;
    leaf.in[3] <== slot_index;
    component active = MerkleRoot(ACTIVE_DEPTH);
    active.leaf <== leaf.out;
    active.index <== slot_index;
    for (var i = 0; i < ACTIVE_DEPTH; i++) { active.path[i] <== active_path[i]; }
    active.root === active_cards_root;

    // 2. 0 < amount and old_spent + amount <= card_limit, all in 64 bits (a negative difference cannot pass Num2Bits).
    component amountBits = Num2Bits(64);
    amountBits.in <== amount;
    component limitBits = Num2Bits(64);
    limitBits.in <== card_limit;
    component spentBits = Num2Bits(64);
    spentBits.in <== old_spent;
    component amountZero = IsZero();
    amountZero.in <== amount;
    amountZero.out === 0;
    signal new_spent <== old_spent + amount;
    component headroom = Num2Bits(64);
    headroom.in <== card_limit - new_spent;

    // 3. min_ledger_bound <= expiry_ledger, in 32 bits.
    component boundBits = Num2Bits(32);
    boundBits.in <== min_ledger_bound;
    component expiryBits = Num2Bits(32);
    expiryBits.in <== expiry_ledger;
    component lifetime = Num2Bits(32);
    lifetime.in <== expiry_ledger - min_ledger_bound;

    // 4. First spend: nothing spent yet, one fixed nullifier per card slot.
    //    Later spends: the old state must be in the state tree, and consuming it burns its nullifier.
    is_first_spend * (is_first_spend - 1) === 0;
    is_first_spend * old_spent === 0;

    component first = HashTagged(NULLIFIER_FIRST);
    first.in[0] <== card_secret;
    first.in[1] <== slot_index;
    first.in[2] <== 0;
    first.in[3] <== 0;

    component consume = HashTagged(NULLIFIER_SPEND);
    consume.in[0] <== card_secret;
    consume.in[1] <== old_spent;
    consume.in[2] <== old_salt;
    consume.in[3] <== 1;

    signal chosen <== is_first_spend * (first.out - consume.out);
    nullifier === consume.out + chosen;

    component oldLeaf = HashTagged(STATE_LEAF);
    oldLeaf.in[0] <== card_secret;
    oldLeaf.in[1] <== old_spent;
    oldLeaf.in[2] <== old_salt;
    oldLeaf.in[3] <== slot_index;
    component state = MerkleRoot(STATE_DEPTH);
    state.leaf <== oldLeaf.out;
    state.index <== state_index;
    for (var i = 0; i < STATE_DEPTH; i++) { state.path[i] <== state_path[i]; }
    (1 - is_first_spend) * (state.root - state_root) === 0;

    // 5. The new state commitment carries the new cumulative total.
    component next = HashTagged(STATE_LEAF);
    next.in[0] <== card_secret;
    next.in[1] <== new_spent;
    next.in[2] <== new_salt;
    next.in[3] <== slot_index;
    new_state_commit === next.out;

    // 6. Bind the two inputs the circuit otherwise never touches.
    signal recipient_square <== recipient_hash * recipient_hash;
    signal context_square <== vault_context_hash * vault_context_hash;
}

component main {public [active_cards_root, state_root, nullifier, new_state_commit, amount, min_ledger_bound, recipient_hash, vault_context_hash]} = PrivateSpend(8, 16);
