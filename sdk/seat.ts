// SeatSwap (contracts/seat-swap): leave a lending pool or vault that has no cash by handing your savings to a buyer.
// The seller signs one offer that names no buyer. The signature covers the offer and the exact calls on the seller's
// savings, so it can be shared as a link: whoever opens it can take the offer as it is, and can change nothing in it.
import { Address, Operation, authorizeEntry, nativeToScVal, xdr, type Keypair, type SigningCallback } from "@stellar/stellar-sdk";
import { NET, addr, getReserve, read } from "./positions";
import { REQUEST, blendRequests } from "./credit";
import { executeCall, executeOp, explainError, prepareOp, type Pending, type Receipt, type Signer, type Status } from "./tx";

/** Where the savings are. Amounts are in the asset for a pool or a fee vault, and in shares for the other two. */
export type Door =
  | { kind: "Blend"; place: string; collateral: boolean }
  | { kind: "FeeVault" | "Shares" | "DeFindex"; place: string };

export interface Offer {
  seller: string;
  door: Door;
  asset: string;
  amount: bigint;
  start: number; // ledger: discount 0
  end: number; // ledger: full discount, last one the offer can be taken in
  maxDiscountBps: number;
  minReceive: bigint;
  id: bigint;
}
/** An offer with the seller's signature on it. */
export interface SignedOffer { offer: Offer; auth: xdr.SorobanAuthorizationEntry }
export interface SeatQuote { value: bigint; price: bigint }

export const SEAT_ERRORS: Record<number, string> = {
  1: "this offer makes no sense: check its amount, dates and discount", 2: "this offer is not open now",
  3: "this offer was already taken or cancelled", 4: "the price is above what you agreed to pay",
  5: "the price is below what the seller agreed to accept", 6: "the seller no longer holds the savings in this offer",
};

export const scValI128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
const sym = (s: string) => xdr.ScVal.scvSymbol(s);

export function offerToScVal(o: Offer): xdr.ScVal {
  const door = [sym(o.door.kind), addr(o.door.place), ...(o.door.kind === "Blend" ? [xdr.ScVal.scvBool(o.door.collateral)] : [])];
  const fields: [string, xdr.ScVal][] = [
    ["amount", scValI128(o.amount)],
    ["asset", addr(o.asset)],
    ["door", xdr.ScVal.scvVec(door)],
    ["end", xdr.ScVal.scvU32(o.end)],
    ["id", nativeToScVal(o.id, { type: "u64" })],
    ["max_discount_bps", xdr.ScVal.scvU32(o.maxDiscountBps)],
    ["min_receive", scValI128(o.minReceive)],
    ["seller", addr(o.seller)],
    ["start", xdr.ScVal.scvU32(o.start)],
  ];
  return xdr.ScVal.scvMap(fields.map(([k, val]) => new xdr.ScMapEntry({ key: sym(k), val })));
}

/** What the savings are worth and the price at a ledger, by the contract's own integer math. For Blend and fee vaults
 *  the value is the amount itself; for share vaults ask the contract with `readQuote`. */
export function priceAt(o: Pick<Offer, "start" | "end" | "maxDiscountBps">, value: bigint, ledger: number): bigint {
  const at = BigInt(Math.min(Math.max(ledger, o.start), o.end) - o.start);
  return value - (value * (BigInt(o.maxDiscountBps) * at)) / BigInt(o.end - o.start) / 10_000n;
}

/** Value and price now, from the contract. Throws with the reason when the offer cannot be taken. */
export async function readQuote(seat: string, o: Offer): Promise<SeatQuote & { ledger: number }> {
  try {
    const { value: q, ledger } = await read<SeatQuote>(seat, "quote", offerToScVal(o));
    return { value: BigInt(q.value), price: BigInt(q.price), ledger };
  } catch (e) { throw new Error(explainError((e as Error).message, SEAT_ERRORS)); }
}

const call = (contract: string, fn: string, args: xdr.ScVal[], subInvocations: xdr.SorobanAuthorizedInvocation[] = []) =>
  new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: fn, args })),
    subInvocations,
  });

/** Everything the seller's signature allows: this offer, and only these calls on their savings. */
export function sellerInvocation(seat: string, o: Offer): xdr.SorobanAuthorizedInvocation {
  const [seller, me, place] = [addr(o.seller), addr(seat), o.door.place];
  const calls = o.door.kind === "Blend"
    ? [call(place, "submit", [seller, seller, me, blendRequests([{ type: o.door.collateral ? REQUEST.WithdrawCollateral : REQUEST.Withdraw, asset: o.asset, amount: o.amount }])])]
    : o.door.kind === "FeeVault"
    ? [call(place, "withdraw", [seller, scValI128(o.amount)]), call(o.asset, "transfer", [seller, me, scValI128(o.amount)])]
    : [call(place, "transfer", [seller, me, scValI128(o.amount)])];
  return call(seat, "take", [offerToScVal(o)], calls);
}

/** What the seller has to sign, before the signature. */
export function unsignedOffer(seat: string, offer: Offer): xdr.SorobanAuthorizationEntry {
  const nonce = new DataView(crypto.getRandomValues(new Uint8Array(8)).buffer).getBigInt64(0);
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
      address: new Address(offer.seller).toScAddress(), nonce, signatureExpirationLedger: 0, signature: xdr.ScVal.scvVoid(),
    })),
    rootInvocation: sellerInvocation(seat, offer),
  });
}

/** The seller signs. Nothing is sent and nothing is paid; the signature stops working after the offer's last ledger. */
export async function signOffer(seat: string, offer: Offer, signer: Keypair | SigningCallback): Promise<SignedOffer> {
  return { offer, auth: await authorizeEntry(unsignedOffer(seat, offer), signer, offer.end + 1, NET.passphrase) };
}

export interface Deposit { pool: string; asset: string; collateral: boolean; amount: bigint; decimals: number }
/** What an account has deposited in a Blend pool, as collateral or not, in the asset and rounded down. */
export async function depositsIn(pool: string, owner: string): Promise<Deposit[]> {
  const [{ value: list }, { value: held }] = await Promise.all([
    read<string[]>(pool, "get_reserve_list"),
    read<{ collateral: Record<string, bigint>; supply: Record<string, bigint> }>(pool, "get_positions", addr(owner)),
  ]);
  const rows = [...Object.entries(held.collateral).map(([i, b]) => ({ i, b, collateral: true })), ...Object.entries(held.supply).map(([i, b]) => ({ i, b, collateral: false }))];
  const out = await Promise.all(rows.map(async ({ i, b, collateral }) => {
    const r = await getReserve(pool, list[Number(i)]);
    return { pool, asset: list[Number(i)], collateral, decimals: r.config.decimals, amount: (BigInt(b) * BigInt(r.data.b_rate)) / 10n ** 12n };
  }));
  return out.filter((d) => d.amount > 0n);
}

const b64url = (s: string) => btoa(s).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const unb64url = (s: string) => atob(s.replaceAll("-", "+").replaceAll("_", "/"));

/** The signed offer as text for a link. */
export function encodeOffer(s: SignedOffer): string {
  return b64url(JSON.stringify([s.offer, s.auth.toXdr("base64")], (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
}
/** Reads a shared offer. Throws unless the signature part is for exactly the offer shown. */
export function decodeOffer(seat: string, text: string): SignedOffer {
  try {
    const [o, auth] = JSON.parse(unb64url(text)) as [Record<"amount" | "minReceive" | "id", string> & Omit<Offer, "amount" | "minReceive" | "id">, string];
    const offer: Offer = { ...o, amount: BigInt(o.amount), minReceive: BigInt(o.minReceive), id: BigInt(o.id) };
    const entry = xdr.SorobanAuthorizationEntry.fromXdr(auth, "base64");
    if (entry.credentials.type !== "sorobanCredentialsAddress") throw new Error();
    if (Address.fromScAddress(entry.credentials.address.address).toString() !== offer.seller) throw new Error();
    if (!entry.rootInvocation.equals(sellerInvocation(seat, offer))) throw new Error();
    return { offer, auth: entry };
  } catch { throw new Error("This offer link is broken or was changed."); }
}

/** The buyer pays at most `maxPrice` and gets the savings, in one transaction. */
export async function takeOffer(
  seat: string, s: SignedOffer, buyer: string, maxPrice: bigint, sign: Signer,
  onStatus: (s: Status) => void = () => {}, onSubmitted: (p: Pending) => void = () => {},
): Promise<Receipt> {
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({
    contractAddress: new Address(seat).toScAddress(), functionName: "take", args: [offerToScVal(s.offer), addr(buyer), scValI128(maxPrice)],
  }));
  // First ask the network which calls the buyer has to approve, then put the seller's signature next to them.
  const { entries } = await prepareOp(Operation.invokeHostFunction({ func, auth: [] }), buyer, seat, SEAT_ERRORS);
  const mine = entries.filter((e) => e.credentials.type === "sorobanCredentialsSourceAccount");
  return executeOp(Operation.invokeHostFunction({ func, auth: [s.auth, ...mine] }), buyer, sign, onStatus, onSubmitted, undefined, SEAT_ERRORS, seat);
}

/** The seller takes back an offer they shared. It can then never be taken. */
export const cancelOffer = (seat: string, o: Offer, sign: Signer): Promise<Receipt> =>
  executeCall(seat, "cancel", [offerToScVal(o)], o.seller, sign, undefined, undefined, undefined, SEAT_ERRORS);
