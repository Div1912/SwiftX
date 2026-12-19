pragma circom 2.1.9;

include "poseidon_constants.circom";

// One S-box: out = in^5 (3 constraints). `in` may be a linear combination.
template Pow5() {
    signal input in;
    signal output out;
    signal x2 <== in * in;
    signal x4 <== x2 * x2;
    out <== x4 * in;
}

// Poseidon permutation, 8 full + 56 partial rounds. The hash is state cell 0 after permuting [capacity, inputs...].
template PoseidonPermutation3() {
    signal input in[3];
    signal output out;
    var RC[64][3] = ROUND_CONSTANTS_T3();
    var M[3][3] = MDS_T3();
    component sbox[8 * 3 + 56];
    var s[3];
    for (var i = 0; i < 3; i++) { s[i] = in[i]; }
    var n = 0;
    for (var r = 0; r < 64; r++) {
        for (var i = 0; i < 3; i++) { s[i] = s[i] + RC[r][i]; }
        for (var i = 0; i < 3; i++) {
            if (r < 4 || r >= 60 || i == 0) {
                sbox[n] = Pow5();
                sbox[n].in <== s[i];
                s[i] = sbox[n].out;
                n++;
            }
        }
        var next[3];
        for (var i = 0; i < 3; i++) {
            next[i] = 0;
            for (var j = 0; j < 3; j++) { next[i] = next[i] + M[i][j] * s[j]; }
        }
        s = next;
    }
    out <== s[0];
}

template PoseidonPermutation5() {
    signal input in[5];
    signal output out;
    var RC[64][5] = ROUND_CONSTANTS_T5();
    var M[5][5] = MDS_T5();
    component sbox[8 * 5 + 56];
    var s[5];
    for (var i = 0; i < 5; i++) { s[i] = in[i]; }
    var n = 0;
    for (var r = 0; r < 64; r++) {
        for (var i = 0; i < 5; i++) { s[i] = s[i] + RC[r][i]; }
        for (var i = 0; i < 5; i++) {
            if (r < 4 || r >= 60 || i == 0) {
                sbox[n] = Pow5();
                sbox[n].in <== s[i];
                s[i] = sbox[n].out;
                n++;
            }
        }
        var next[5];
        for (var i = 0; i < 5; i++) {
            next[i] = 0;
            for (var j = 0; j < 5; j++) { next[i] = next[i] + M[i][j] * s[j]; }
        }
        s = next;
    }
    out <== s[0];
}

// Merkle node: capacity 0, so it equals soroban-poseidon's two-input hash.
template HashNode() {
    signal input left;
    signal input right;
    signal output out;
    component p = PoseidonPermutation3();
    p.in[0] <== 0;
    p.in[1] <== left;
    p.in[2] <== right;
    out <== p.out;
}

// Four inputs under a domain tag held in the capacity cell.
template HashTagged(TAG) {
    signal input in[4];
    signal output out;
    component p = PoseidonPermutation5();
    p.in[0] <== TAG;
    for (var i = 0; i < 4; i++) { p.in[i + 1] <== in[i]; }
    out <== p.out;
}
