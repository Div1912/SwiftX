// Deploys PriceGuard (median of Reflector, RedStone and Chainlink) and a SwitchRouter + FlashReceiver pair
// that uses it as the independent reference oracle. Testnet only. Run `stellar contract build` first.
// Usage: npx tsx scripts/deploy-guard.ts
// The deployer is a fresh Friendbot account. PriceGuard has no admin and the router has no admin,
// so the deployer key holds no power after this script and is not saved.
import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { Address, Keypair, Operation, StrKey, TransactionBuilder, hash, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import deploy from "../apps/cli/testnet.json" with { type: "json" };
import { NET, addr, read } from "../sdk/positions";
import { executeOp, type Signer } from "../sdk/tx";

const FRIENDBOT = process.env.SWITCH_FRIENDBOT ?? "https://friendbot.stellar.org";
const WASM = "target/wasm32v1-none/release";

// Testnet feeds, from developers.stellar.org/docs/data/oracles/oracle-providers and Chainlink's Stellar Testnet feed list.
export const SOURCES = {
  reflector: "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63", // Reflector external CEX and DEX feed
  redstone: "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3", // RedStone multi feed adapter
  chainlink: "CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4", // Chainlink Data Feeds proxy
};
export const FEEDS: Record<string, { reflector: string; redstone: string; chainlink: string }> = {
  [deploy.assets.XLM]: { reflector: "XLM", redstone: "XLM", chainlink: "017be2f55a000332000000000000000000000000000000000000000000000000" },
  [deploy.assets.USDC]: { reflector: "USDC", redstone: "USDC", chainlink: "01a80ff216000332000000000000000000000000000000000000000000000000" },
};
export const PARAMS = { reflector_max_age: 900n, push_max_age: 86_400n, max_spread_bps: 150n, min_sources: 2 };

const sym = (k: string, v: xdr.ScVal) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: v });
const struct = (fields: [string, xdr.ScVal][]) => xdr.ScVal.scvMap([...fields].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => sym(k, v)));

const sourcesVal = () => struct([["reflector", addr(SOURCES.reflector)], ["redstone", addr(SOURCES.redstone)], ["chainlink", addr(SOURCES.chainlink)]]);
const paramsVal = () => struct([
  ["reflector_max_age", nativeToScVal(PARAMS.reflector_max_age, { type: "u64" })],
  ["push_max_age", nativeToScVal(PARAMS.push_max_age, { type: "u64" })],
  ["max_spread_bps", nativeToScVal(PARAMS.max_spread_bps, { type: "i128" })],
  ["min_sources", xdr.ScVal.scvU32(PARAMS.min_sources)],
]);
const feedsVal = () => xdr.ScVal.scvVec(Object.entries(FEEDS).map(([token, f]) => xdr.ScVal.scvVec([
  addr(token),
  struct([
    ["reflector", xdr.ScVal.scvSymbol(f.reflector)],
    ["redstone", xdr.ScVal.scvString(f.redstone)],
    ["chainlink", xdr.ScVal.scvBytes(Buffer.from(f.chainlink, "hex"))],
  ]),
])));

function contractId(deployer: string, salt: Buffer): string {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
    networkId: hash(Buffer.from(NET.passphrase)),
    contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({ address: new Address(deployer).toScAddress(), salt })),
  }));
  return StrKey.encodeContract(hash(preimage.toXDR()));
}

async function main() {
  const kp = Keypair.random();
  const me = kp.publicKey();
  const sign: Signer = async (txXdr, { networkPassphrase }) => {
    const tx = TransactionBuilder.fromXDR(txXdr, networkPassphrase);
    tx.sign(kp);
    return tx.toXDR();
  };
  const fb = await fetch(`${FRIENDBOT}/?addr=${me}`);
  if (!fb.ok) throw new Error(`Friendbot answered ${fb.status}`);
  console.log(`deployer ${me} (fresh, not saved)`);

  const upload = async (name: string) => {
    const wasm = readFileSync(`${WASM}/${name}.wasm`);
    const r = await executeOp(Operation.uploadContractWasm({ wasm }), me, sign);
    if (r.status !== "confirmed") throw new Error(`upload ${name}: ${r.error}`);
    const h = createHash("sha256").update(wasm).digest();
    console.log(`upload ${name.padEnd(14)} ${h.toString("hex")}  tx ${r.hash}`);
    return h;
  };
  const create = async (name: string, wasmHash: Buffer, salt: Buffer, args: xdr.ScVal[]) => {
    const id = contractId(me, salt);
    const r = await executeOp(Operation.createCustomContract({ address: new Address(me), wasmHash, salt, constructorArgs: args }), me, sign);
    if (r.status !== "confirmed") throw new Error(`deploy ${name}: ${r.error}`);
    console.log(`deploy ${name.padEnd(14)} ${id}  tx ${r.hash}`);
    return { id, tx: r.hash };
  };

  const [gHash, rHash, fHash] = [await upload("price_guard"), await upload("switch_router"), await upload("flash_receiver")];
  const guard = await create("price_guard", gHash, randomBytes(32), [sourcesVal(), paramsVal(), feedsVal()]);

  // Router and receiver each need the other's address at deploy: compute both from their salts first.
  const [rSalt, fSalt] = [randomBytes(32), randomBytes(32)];
  const routerId = contractId(me, rSalt);
  const receiver = await create("flash_receiver", fHash, fSalt, [addr(routerId), addr(deploy.pools.A), addr(deploy.pools.B)]);
  const config = struct([
    ["pool_a", addr(deploy.pools.A)],
    ["pool_b", addr(deploy.pools.B)],
    ["debt_asset", addr(deploy.assets.USDC)],
    ["coll_asset", addr(deploy.assets.XLM)],
    ["ref_oracle", addr(guard.id)],
    ["receiver", addr(receiver.id)],
    ["max_oracle_age", nativeToScVal(1800n, { type: "u64" })],
    ["max_deviation_bps", nativeToScVal(100n, { type: "i128" })],
  ]);
  const router = await create("switch_router", rHash, rSalt, [config]);
  if (router.id !== routerId) throw new Error("router address does not match the precomputed one");

  for (const [name, token] of [["XLM", deploy.assets.XLM], ["USDC", deploy.assets.USDC]] as const) {
    const asset = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), addr(token)]);
    const { value } = await read<{ price: bigint; timestamp: bigint } | undefined>(guard.id, "lastprice", asset);
    console.log(`guard ${name}: ${value ? `${value.price} (7 decimals) at ${value.timestamp}` : "no price"}`);
  }
  console.log(JSON.stringify({
    priceGuard: { contract: guard.id, wasmHash: gHash.toString("hex"), deployTx: guard.tx, sources: SOURCES, feeds: FEEDS, params: { ...PARAMS, reflector_max_age: Number(PARAMS.reflector_max_age), push_max_age: Number(PARAMS.push_max_age), max_spread_bps: Number(PARAMS.max_spread_bps) } },
    router: router.id, receiver: receiver.id, routerDeployTx: router.tx, receiverDeployTx: receiver.tx,
  }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
