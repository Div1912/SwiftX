// Can savers leave today? For the places on Stellar Mainnet where USDC savings sit: how much is saved, and how much
// cash is there to pay people who want to leave. Read only, from the contracts themselves. Nothing here is estimated.
import type { xdr } from "@stellar/stellar-sdk";
import { MAINNET, addr, readOn, type Net, type Reserve } from "./positions";
import { scValI128 } from "./seat";

const USDC = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";
const POOL = "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO";
export const SAVINGS_PLACES = [
  { id: "earn", name: "earnUSDC vault", kind: "Shares", place: "CCL3WITWFFXIHV2I52ECV5DPIEOFSTU3PBPR53ILPLF2IP5KHECXRUTY" },
  { id: "blend", name: "Blend Fixed v2.1 pool", kind: "Blend", place: POOL },
  { id: "meru", name: "Meru Earn vault, inside that pool", kind: "DeFindex", place: "CB2THYH3SMWJQJUIDTZ6IJU5GJHIIBVBI4SI5NCNBG6BPQJL6UJSWGKE" },
  { id: "fee", name: "Fee vault of a savings app, inside that pool", kind: "FeeVault", place: "CCSPXH3TNN72F5V6N44XT3BMGH6ZO7REUEJOFLFH6AGES2HGCGESW7YF" },
] as const;
export type PlaceId = (typeof SAVINGS_PLACES)[number]["id"];

export interface PlaceCash { id: PlaceId; name: string; place: string; saved: bigint; cash: bigint }
export interface CashSnapshot { ledger: number; at: string; places: PlaceCash[] }
export interface MySavings { id: PlaceId; name: string; saved: bigint; payable: bigint }

const big = async (net: Net, c: string, fn: string, ...args: xdr.ScVal[]) => {
  const { value, ledger } = await readOn<bigint>(net, c, fn, ...args);
  return { value: BigInt(value), ledger };
};
const cashOf = (net: Net, holder: string) => big(net, USDC, "balance", addr(holder));

/** Savings and cash in each place now. The last two keep their money in the Blend pool, so they share its cash. */
export async function cashSnapshot(net: Net = MAINNET): Promise<CashSnapshot> {
  const [earn, blend, meru, fee] = SAVINGS_PLACES;
  const [earnSaved, earnCash, reserve, poolCash, managed, summary] = await Promise.all([
    big(net, earn.place, "total_assets"),
    cashOf(net, earn.place),
    readOn<Reserve>(net, blend.place, "get_reserve", addr(USDC)),
    cashOf(net, blend.place),
    readOn<{ total_amount: bigint }[]>(net, meru.place, "fetch_total_managed_funds"),
    readOn<{ vault: { total_b_tokens: bigint; b_rate: bigint } }>(net, fee.place, "get_vault_summary"),
  ]);
  const supplied = (tokens: bigint, rate: bigint) => (BigInt(tokens) * BigInt(rate)) / 10n ** 12n;
  const d = reserve.value.data, v = summary.value.vault;
  const saved = { earn: earnSaved.value, blend: supplied(d.b_supply, d.b_rate), meru: BigInt(managed.value[0].total_amount), fee: supplied(v.total_b_tokens, v.b_rate) };
  return {
    ledger: Math.max(earnCash.ledger, poolCash.ledger), at: new Date().toISOString(),
    places: SAVINGS_PLACES.map(({ id, name, place }) => ({ id, name, place, saved: saved[id], cash: id === "earn" ? earnCash.value : poolCash.value })),
  };
}

/** What one account holds in each place, and the most it could be paid right now. */
export async function mySavings(account: string, net: Net = MAINNET): Promise<MySavings[]> {
  const [earn, blend, meru, fee] = SAVINGS_PLACES, me = addr(account);
  const [shares, poolCash, reserve, positions, meruShares, inFee] = await Promise.all([
    big(net, earn.place, "balance", me),
    cashOf(net, blend.place),
    readOn<Reserve>(net, blend.place, "get_reserve", addr(USDC)),
    readOn<{ collateral: unknown; supply: unknown }>(net, blend.place, "get_positions", me),
    big(net, meru.place, "balance", me),
    big(net, fee.place, "get_underlying_tokens", me),
  ]);
  const at = (m: unknown) => BigInt((m instanceof Map ? m.get(reserve.value.config.index) : (m as Record<number, bigint>)[reserve.value.config.index]) ?? 0n);
  const direct = ((at(positions.value.supply) + at(positions.value.collateral)) * BigInt(reserve.value.data.b_rate)) / 10n ** 12n;
  const [inEarn, earnPays, inMeru] = await Promise.all([
    shares.value > 0n ? big(net, earn.place, "convert_to_assets", scValI128(shares.value)).then((r) => r.value) : 0n,
    shares.value > 0n ? big(net, earn.place, "max_withdraw", me).then((r) => r.value) : 0n,
    meruShares.value > 0n ? readOn<bigint[]>(net, meru.place, "get_asset_amounts_per_shares", scValI128(meruShares.value)).then((r) => BigInt(r.value[0])) : 0n,
  ]);
  const least = (a: bigint, b: bigint) => (a < b ? a : b);
  const rows = { earn: [inEarn, earnPays], blend: [direct, least(direct, poolCash.value)], meru: [inMeru, least(inMeru, poolCash.value)], fee: [inFee.value, least(inFee.value, poolCash.value)] };
  return SAVINGS_PLACES.map(({ id, name }) => ({ id, name, saved: rows[id][0], payable: rows[id][1] })).filter((r) => r.saved > 0n);
}
