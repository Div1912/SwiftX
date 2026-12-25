// The way out of an empty pool, on Stellar Testnet with the real Blend V2 pools and three fresh accounts:
// 1. a saver puts 200 USDC in Pool A
// 2. one big borrower takes almost all of Pool A's cash, as on Mainnet on Dec 24, 2026
// 3. the saver asks for the money back and Blend refuses
// 4. the saver signs one offer, a buyer takes it: the saver is paid and Pool A's cash does not move
// 5. everyone pays back, so the pools are ready for the next run
// Keys stay in memory and are never written.
import { Asset, Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { addr, fmt, getReserve, read } from "./positions";
import { REQUEST, USDC_CLASSIC, submitArgs, tokenBalance, type BlendRequest } from "./credit";
import { executeCall, executeClassic, prepareCall, trustlineOp, type Receipt, type Signer } from "./tx";
import { decodeOffer, encodeOffer, signOffer, takeOffer, type Offer } from "./seat";
import type { DemoEvent } from "./demo";

const UNIT = 10_000_000n;
const SAVED = 200n * UNIT;

export interface SeatDemoDeploy { pools: { A: string; B: string }; assets: { XLM: string; USDC: string }; seatSwap: { contract: string } }
export interface SeatDemoResult { seller: string; buyer: string; refused: string; received: bigint; cashBefore: bigint; cashAfter: bigint; swap: Receipt; txs: { step: string; hash: string; explorer: string }[] }

export async function runSeatDemo(deploy: SeatDemoDeploy, emit: (e: DemoEvent) => void, o: { friendbot?: string } = {}): Promise<SeatDemoResult> {
  const { A, B } = deploy.pools, { XLM, USDC } = deploy.assets, seat = deploy.seatSwap.contract;
  const usd = (v: bigint) => `${fmt(v, 7).slice(0, -5)} USDC`;
  const info = (text: string) => emit({ kind: "info", text });
  const txs: SeatDemoResult["txs"] = [];
  const signer = (kp: Keypair): Signer => async (x, { networkPassphrase }) => { const tx = TransactionBuilder.fromXDR(x, networkPassphrase); tx.sign(kp); return tx.toXDR(); };
  const record = (step: string, r: Receipt) => {
    emit({ kind: "tx", step, status: r.status, hash: r.hash, explorer: r.explorer, ...(r.error ? { error: r.error } : {}) });
    if (r.status !== "confirmed") throw new Error(`stopped at "${step}": ${r.error ?? r.status}`);
    txs.push({ step, hash: r.hash, explorer: r.explorer });
    return r;
  };
  const submit = async (step: string, kp: Keypair, pool: string, reqs: BlendRequest[]) =>
    record(step, await executeCall(pool, "submit", submitArgs(kp.publicKey(), reqs), kp.publicKey(), signer(kp)));
  const cash = () => tokenBalance(USDC, A);

  emit({ kind: "step", n: 1, title: "A saver puts 200 USDC in Pool A" });
  const [seller, buyer, whale] = [Keypair.random(), Keypair.random(), Keypair.random()];
  await Promise.all([seller, buyer, whale].map(async (kp) => {
    const fb = await fetch(`${o.friendbot ?? "https://friendbot.stellar.org"}/?addr=${kp.publicKey()}`);
    if (!fb.ok) throw new Error(`Friendbot answered ${fb.status}. Try again in a minute.`);
    const r = await executeClassic(trustlineOp(new Asset(USDC_CLASSIC.code, USDC_CLASSIC.issuer)), kp.publicKey(), signer(kp));
    if (r.status !== "confirmed") throw new Error(`trustline: ${r.error ?? r.status}`);
  }));
  // Testnet has no shop for this USDC, so the saver and the buyer borrow theirs from Pool B against test XLM.
  for (const [who, kp] of [["saver", seller], ["buyer", buyer]] as const) {
    await submit(`${who} gets test USDC`, kp, B, [
      { type: REQUEST.SupplyCollateral, asset: XLM, amount: 9_000n * UNIT }, { type: REQUEST.Borrow, asset: USDC, amount: 205n * UNIT },
    ]);
  }
  await submit("save 200 USDC", seller, A, [{ type: REQUEST.SupplyCollateral, asset: USDC, amount: SAVED + UNIT }]);

  let borrowed = 0n;
  const payBack = async () => {
    // The saver and the buyer still owe Pool B, and the big borrower still owes Pool A. Each returns what they hold.
    if (borrowed > 0n) await submit("big borrower pays back", whale, A, [{ type: REQUEST.Repay, asset: USDC, amount: borrowed }]);
    for (const [who, kp] of [["saver", seller], ["buyer", buyer]] as const) {
      const { supply } = (await read<{ supply: Map<number, bigint> | Record<number, bigint> }>(A, "get_positions", addr(kp.publicKey()))).value;
      if (supply instanceof Map ? supply.size : Object.keys(supply).length) await submit(`${who} withdraws, now that there is cash`, kp, A, [{ type: REQUEST.Withdraw, asset: USDC, amount: SAVED * 2n }]);
      const held = await tokenBalance(USDC, kp.publicKey());
      if (held > UNIT) await submit(`${who} returns the test USDC`, kp, B, [{ type: REQUEST.Repay, asset: USDC, amount: held < 205n * UNIT ? held : 205n * UNIT }]);
    }
  };

  try {
    emit({ kind: "step", n: 2, title: "One big borrower takes almost all the cash" });
    info(`cash in Pool A: ${usd(await cash())}`);
    const r = await getReserve(A, USDC);
    const supplied = BigInt(r.data.b_supply) * BigInt(r.data.b_rate) / 10n ** 12n, owed = BigInt(r.data.d_supply) * BigInt(r.data.d_rate) / 10n ** 12n;
    const take = supplied * (BigInt(r.config.max_util) - 5_000n) / UNIT - owed;
    if (take > 0n) {
      await submit("big borrower empties Pool A", whale, A, [{ type: REQUEST.SupplyCollateral, asset: XLM, amount: 9_500n * UNIT }, { type: REQUEST.Borrow, asset: USDC, amount: take }]);
      borrowed = take;
    }
    const cashBefore = await cash();
    info(`cash in Pool A: ${usd(cashBefore)}`);

    emit({ kind: "step", n: 3, title: "The saver asks for 200 USDC back" });
    let refused = "";
    try {
      await prepareCall(A, "submit", submitArgs(seller.publicKey(), [{ type: REQUEST.WithdrawCollateral, asset: USDC, amount: SAVED }]), seller.publicKey());
    } catch (e) { refused = (e as Error).message.replace("simulation failed: ", ""); }
    if (!refused) throw new Error("Pool A still had enough cash to pay, so there is nothing to show. Try again.");
    info(`refused. ${refused}`);

    emit({ kind: "step", n: 4, title: "The saver signs one offer and a buyer takes it" });
    const { ledger } = await read<bigint>(USDC, "balance", addr(A));
    const offer: Offer = {
      seller: seller.publicKey(), door: { kind: "Blend", place: A, collateral: true }, asset: USDC, amount: SAVED,
      start: ledger, end: ledger + 200, maxDiscountBps: 200, minReceive: SAVED * 98n / 100n, id: 1n,
    };
    // The offer travels as text, as it would in a link. The buyer never talks to the seller.
    const link = encodeOffer(await signOffer(seat, offer, seller));
    info(`offer: leave with 200 USDC, for a discount that starts at 0 and reaches 2% in about ${Math.round(200 * 5 / 60)} minutes`);
    const before = await tokenBalance(USDC, seller.publicKey());
    const swap = record("buyer takes the offer", await takeOffer(seat, decodeOffer(seat, link), buyer.publicKey(), SAVED, signer(buyer)));
    const received = (await tokenBalance(USDC, seller.publicKey())) - before, cashAfter = await cash();
    info(`the saver received ${usd(received)}, from the buyer`);
    info(`cash in Pool A: ${usd(cashAfter)}, ${cashAfter === cashBefore ? "the same as before" : "changed by someone else's transaction"}`);

    emit({ kind: "step", n: 5, title: "Everyone pays back" });
    await payBack();
    return { seller: seller.publicKey(), buyer: buyer.publicKey(), refused, received, cashBefore, cashAfter, swap, txs };
  } catch (e) {
    await payBack().catch(() => {});
    throw e;
  }
}
