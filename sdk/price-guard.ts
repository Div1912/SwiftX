// PriceGuard reads: the median price the router checks against, and each feed behind it.
import { xdr } from "@stellar/stellar-sdk";
import { addr, read } from "./positions";

export interface GuardReading { source: string; price: bigint; timestamp: bigint; fresh: boolean } // price: 7 decimals
export interface GuardPrice { price: bigint; timestamp: bigint } // 7 decimals

const stellarAsset = (token: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), addr(token)]);

/** Every feed the guard can see for a token, fresh or not. */
export async function guardReadings(guard: string, token: string): Promise<GuardReading[]> {
  const { value } = await read<GuardReading[]>(guard, "readings", stellarAsset(token));
  return value.map((r) => ({ source: String(r.source), price: BigInt(r.price), timestamp: BigInt(r.timestamp), fresh: Boolean(r.fresh) }));
}

/** The guard's price, or null when too few feeds are fresh or they disagree. */
export async function guardPrice(guard: string, token: string): Promise<GuardPrice | null> {
  const { value } = await read<GuardPrice | undefined>(guard, "lastprice", stellarAsset(token));
  return value ? { price: BigInt(value.price), timestamp: BigInt(value.timestamp) } : null;
}
