// Poseidon over the BLS12-381 SCALAR field (not circomlib's BN254 constants). x^5 S-box, 8 full and 56 partial
// rounds: the same parameter sets as Stellar's soroban-poseidon crate, so the Soroban host computes the same values.
// Constants come from the reference Grain LFSR (hadeshash generate_parameters_grain.sage), generated here instead of
// pasted: zk/scripts/gen-constants.ts writes the circuit's copy from this file, and zk/soroban-check compares both.

/** BLS12-381 scalar field order r. Every field element here is in [0, r). */
export const FR = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001n;
export const ROUNDS_F = 8;
export const ROUNDS_P = 56;

export interface PoseidonParams { t: number; rf: number; rp: number; rc: bigint[][]; mds: bigint[][] }

const mod = (a: bigint) => ((a % FR) + FR) % FR;
function inverse(a: bigint): bigint {
  let [r0, r1, s0, s1] = [mod(a), FR, 1n, 0n];
  while (r1 !== 0n) { const q = r0 / r1; [r0, r1] = [r1, r0 - q * r1]; [s0, s1] = [s1, s0 - q * s1]; }
  if (r0 !== 1n) throw new Error("not invertible");
  return mod(s0);
}

/** The Grain LFSR in self-shrinking mode, seeded with (field, sbox, field bits, t, R_F, R_P) as in the reference script. */
function grain(t: number, rf: number, rp: number) {
  const bin = (v: number, n: number) => v.toString(2).padStart(n, "0").split("").map(Number);
  const s = [...bin(1, 2), ...bin(0, 4), ...bin(255, 12), ...bin(t, 12), ...bin(rf, 10), ...bin(rp, 10), ...new Array<number>(30).fill(1)];
  const step = () => { const b = s[62] ^ s[51] ^ s[38] ^ s[23] ^ s[13] ^ s[0]; s.shift(); s.push(b); return b; };
  for (let i = 0; i < 160; i++) step();
  const bit = () => { while (step() === 0) step(); return step(); };
  return () => { let v = 0n; for (let i = 0; i < 255; i++) v = (v << 1n) | BigInt(bit()); return v; };
}

const cache = new Map<string, PoseidonParams>();
/** Parameters for state size t. rf/rp are only overridden to check the generator against the published test vectors. */
export function poseidonParams(t: number, rf = ROUNDS_F, rp = ROUNDS_P): PoseidonParams {
  const key = `${t}:${rf}:${rp}`;
  let p = cache.get(key);
  if (p) return p;
  const next = grain(t, rf, rp);
  const rc = Array.from({ length: rf + rp }, () => Array.from({ length: t }, () => { let v = next(); while (v >= FR) v = next(); return v; }));
  let xy: bigint[] = [];
  do xy = Array.from({ length: 2 * t }, () => next() % FR); while (new Set(xy).size !== xy.length);
  const mds = Array.from({ length: t }, (_, i) => Array.from({ length: t }, (_, j) => inverse(xy[i] + xy[t + j]))); // Cauchy matrix
  p = { t, rf, rp, rc, mds };
  cache.set(key, p);
  return p;
}

/** The raw permutation: add round constants, S-box (all cells in full rounds, cell 0 in partial), multiply by the MDS matrix. */
export function permute(input: bigint[], p: PoseidonParams = poseidonParams(input.length)): bigint[] {
  if (input.length !== p.t) throw new Error("wrong state size");
  let s = input.map((x) => { if (x < 0n || x >= FR) throw new Error("not a field element"); return x; });
  const pow5 = (x: bigint) => { const x2 = (x * x) % FR; return (((x2 * x2) % FR) * x) % FR; };
  for (let r = 0; r < p.rf + p.rp; r++) {
    s = s.map((x, i) => (x + p.rc[r][i]) % FR);
    const full = r < p.rf / 2 || r >= p.rf / 2 + p.rp;
    s = s.map((x, i) => (full || i === 0 ? pow5(x) : x));
    s = p.mds.map((row) => row.reduce((acc, m, j) => (acc + m * s[j]) % FR, 0n));
  }
  return s;
}

/** Merkle node hash. Same value as soroban-poseidon's `poseidon_hash::<3, Bls12381Fr>` (capacity cell 0). */
export const hashNode = (left: bigint, right: bigint): bigint => permute([0n, left, right])[0];
/** Four inputs under a domain tag held in the capacity cell, so a leaf can never equal a nullifier. */
export const hashTagged = (tag: bigint, a: bigint, b: bigint, c: bigint, d: bigint): bigint => permute([tag, a, b, c, d])[0];
