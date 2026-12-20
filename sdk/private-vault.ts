// A wallet's own PrivateCreditVault: the already uploaded V4 WASM, deployed with the demo vault's pool, assets, oracle,
// limits and verifying key, and the wallet as sponsor. The address is fixed by the wallet, so any device can find it.
import { Address, Operation, StrKey, hash, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { NET, read } from "./positions";
import { scStruct } from "./private";

export interface PrivateConfig {
  sponsor: string; pool: string; debt_asset: string; coll_asset: string; ref_oracle: string;
  max_oracle_age: bigint; max_deviation_bps: bigint; vault_min_stress_hf: bigint; shock_bps: bigint;
}
interface Vk { alpha: Uint8Array; beta: Uint8Array; gamma: Uint8Array; delta: Uint8Array; ic: Uint8Array[] }
export const readPrivateConfig = async (vault: string) => (await read<PrivateConfig>(vault, "get_config")).value;

/** A smart wallet cannot sign a deploy, so the app's fee account (`deployer`) creates its vault under a per-owner salt. */
export const privateVaultSalt = (owner: string, deployer?: string) => hash(Buffer.from(deployer ? `SWITCH private vault v1:${owner}` : "SWITCH private vault v1"));
const slot = (owner: string, deployer?: string) => ({ address: new Address(deployer ?? owner), salt: privateVaultSalt(owner, deployer) });

export function privateVaultAddress(owner: string, deployer?: string): string {
  const { address, salt } = slot(owner, deployer);
  return StrKey.encodeContract(hash(xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
    networkId: hash(Buffer.from(NET.passphrase)),
    contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({ address: address.toScAddress(), salt })),
  })).toXDR()));
}

/** The constructor arguments (config, verifying key): a copy of `template`'s, with `sponsor` as owner. */
export async function privateVaultArgs(template: string, sponsor: string): Promise<xdr.ScVal[]> {
  const [c, vk] = await Promise.all([readPrivateConfig(template), read<Vk>(template, "get_vk").then((r) => r.value)]);
  const a = (s: string) => new Address(s).toScVal();
  const bytes = (b: Uint8Array) => xdr.ScVal.scvBytes(Buffer.from(b));
  return [
    scStruct({
      sponsor: a(sponsor), pool: a(c.pool), debt_asset: a(c.debt_asset), coll_asset: a(c.coll_asset), ref_oracle: a(c.ref_oracle),
      max_oracle_age: nativeToScVal(c.max_oracle_age, { type: "u64" }), max_deviation_bps: nativeToScVal(c.max_deviation_bps, { type: "i128" }),
      vault_min_stress_hf: nativeToScVal(c.vault_min_stress_hf, { type: "i128" }), shock_bps: nativeToScVal(c.shock_bps, { type: "i128" }),
    }),
    scStruct({ alpha: bytes(vk.alpha), beta: bytes(vk.beta), gamma: bytes(vk.gamma), delta: bytes(vk.delta), ic: xdr.ScVal.scvVec(vk.ic.map(bytes)) }),
  ];
}

export const deployPrivateVaultOp = (owner: string, wasmHash: string, args: xdr.ScVal[], deployer?: string): xdr.Operation =>
  Operation.createCustomContract({ ...slot(owner, deployer), wasmHash: Buffer.from(wasmHash, "hex"), constructorArgs: args });
