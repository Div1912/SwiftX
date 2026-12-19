// snarkjs ships no types; only what sdk/zk.ts calls.
declare module "snarkjs" {
  export const groth16: {
    fullProve(input: Record<string, string | string[]>, wasm: string | Uint8Array, zkey: string | Uint8Array): Promise<{ proof: unknown; publicSignals: string[] }>;
    verify(vk: unknown, publicSignals: string[], proof: unknown): Promise<boolean>;
  };
}
