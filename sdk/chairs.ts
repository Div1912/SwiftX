// Musical chairs with Blend loans, on Stellar Testnet. The chain is the lobby and the referee, so there is no server:
// - a room is a fresh Testnet account; a player joins by sending it 1 stroop with the memo "j:<name>"
// - the host starts round n with a 1 stroop payment from the room to itself, memo "go:<n>", at ledger S, and a new
//   game in the same room with memo "new:<k>": every player is back in
// - the music stops at the first ledger after S + 2 whose hash starts with a byte below STOP_BYTE: nobody can know it
//   ahead of time, and every player reads the same ledger hashes, so every screen agrees
// - each player then moves their real Blend loan from Pool A to Pool B with SwitchRouter.migrate, one signature
// - the order the moves landed in is the order Horizon's paging tokens give (ledger, then place in the ledger); a move
//   in or before the stop ledger is a false start; the last one to move, and anyone who did not move in time, is out
// Racing a friend needs nobody else online: a solo round starts at the ledger where your new loan opened, stops the
// same way, and after your move you post your time to yourself as a memo, "r:<ms>:<name>". A friend's link reads your
// best time from your account and races it.
import { Asset, Keypair, Memo, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { decodeCall } from "./private";
import { NET, getPosition, server } from "./positions";
import { quoteFromPosition } from "./risk";
import { executeCall, executeClassic, executeMigrate, trustlineOp, waitForTx, withGuards, type Receipt, type Signer } from "./tx";
import { USDC_CLASSIC, openPositionRequests, submitArgs } from "./credit";
import { guardPrice } from "./price-guard";
import type { DemoDeploy } from "./demo";

export const HORIZON = "https://horizon-testnet.stellar.org";
export const FRIENDBOT = "https://friendbot.stellar.org";
export const STOP_AFTER = 1; // ledgers of music at least (about 5 s)
export const STOP_BYTE = 100; // about a 39% chance that each later ledger stops the music: about 20 s of music on average
export const ROUND_LEDGERS = 8; // after the stop, this many ledgers to move (about 40 s)
const UNIT = 10_000_000n;
export const COLLATERAL = 200n * UNIT, BORROW = 5n * UNIT;

// ---------- the rules (pure, so every screen computes the same result) ----------
/** The ledger the music stops at, or null while it is still playing. `hashes` maps ledger sequence to its hash (hex). */
export function stopLedger(start: number, hashes: Map<number, string>): number | null {
  for (let l = start + STOP_AFTER + 1; hashes.has(l); l++) if (parseInt(hashes.get(l)!.slice(0, 2), 16) < STOP_BYTE) return l;
  return null;
}

export interface Move { player: string; hash: string; ledger: number; token: string /* Horizon paging token */ }
export interface RoundResult {
  order: Move[]; // moves that count, first to last
  falseStart: string[]; out: string[]; // players out this round
  closed: boolean; // true once every player moved or the time ran out
}
/** Who moved in what order and who is out, from the moves seen so far. `latest` is the newest closed ledger. */
export function judge(players: string[], stop: number, moves: Move[], latest: number): RoundResult {
  const first = new Map<string, Move>();
  for (const m of [...moves].sort((a, b) => (BigInt(a.token) < BigInt(b.token) ? -1 : 1))) if (players.includes(m.player) && !first.has(m.player)) first.set(m.player, m);
  const falseStart = [...first.values()].filter((m) => m.ledger <= stop).map((m) => m.player);
  const order = [...first.values()].filter((m) => m.ledger > stop);
  const late = players.filter((p) => !first.has(p));
  const closed = late.length === 0 || latest > stop + ROUND_LEDGERS;
  if (!closed) return { order, falseStart, out: falseStart, closed };
  let out = [...falseStart, ...late];
  // Nobody missed: the last one to move loses the chair. Everyone missed: nobody is out, the round does not count.
  if (out.length === 0 && order.length > 1) out = [order[order.length - 1].player];
  if (out.length === players.length) out = [];
  return { order, falseStart, out, closed };
}

// ---------- reading the room from Horizon ----------
interface HTx { hash: string; ledger: number; paging_token: string; source_account: string; memo_type: string; memo?: string; successful: boolean; envelope_xdr: string; created_at: string }
const get = async <T,>(path: string): Promise<T> => {
  const r = await fetch(`${HORIZON}${path}`);
  if (!r.ok) throw new Error(`Horizon ${r.status}`);
  return r.json() as Promise<T>;
};
export interface Room { room: string; players: { account: string; name: string; at: number }[]; rounds: { n: number; ledger: number }[]; games: number[] /* ledgers where the host started a new game */ }
/** Players and round starts, oldest first. */
export async function readRoom(room: string): Promise<Room> {
  const out: Room = { room, players: [], rounds: [], games: [] };
  let cursor = "";
  for (let page = 0; page < 10; page++) {
    const j = await get<{ _embedded: { records: HTx[] } }>(`/accounts/${room}/transactions?order=asc&limit=200${cursor ? `&cursor=${cursor}` : ""}`);
    const recs = j._embedded.records;
    for (const t of recs) {
      if (!t.successful || t.memo_type !== "text" || !t.memo) continue;
      if (t.source_account === room && /^go:\d+$/.test(t.memo)) out.rounds.push({ n: Number(t.memo.slice(3)), ledger: t.ledger });
      else if (t.source_account === room && /^new:\d+$/.test(t.memo)) out.games.push(t.ledger);
      else if (t.source_account !== room && t.memo.startsWith("j:") && !out.players.some((p) => p.account === t.source_account))
        out.players.push({ account: t.source_account, name: t.memo.slice(2, 22), at: t.ledger });
    }
    if (recs.length < 200) break;
    cursor = recs[recs.length - 1].paging_token;
  }
  return out;
}
/** Ledger hashes from `from` on, as far as the network has closed. */
export async function ledgerHashes(from: number, into: Map<number, string>): Promise<number> {
  const j = await get<{ _embedded: { records: { sequence: number; hash: string }[] } }>(`/ledgers?order=asc&limit=30&cursor=${BigInt(from - 1) << 32n}`);
  for (const l of j._embedded.records) into.set(l.sequence, l.hash);
  const latest = await get<{ _embedded: { records: { sequence: number }[] } }>(`/ledgers?order=desc&limit=1`);
  return latest._embedded.records[0]?.sequence ?? 0;
}
/** A player's successful SwitchRouter.migrate calls (to `routers`) in ledgers after `after`, oldest first. */
export async function movesOf(player: string, after: number, routers: string[]): Promise<Move[]> {
  const j = await get<{ _embedded: { records: HTx[] } }>(`/accounts/${player}/transactions?order=desc&limit=50`);
  const moves: Move[] = [];
  for (const t of j._embedded.records) {
    if (!t.successful || t.ledger <= after || t.source_account !== player) continue;
    try {
      const call = decodeCall(t.envelope_xdr);
      if (call?.fn === "migrate" && routers.includes(call.contract)) moves.push({ player, hash: t.hash, ledger: t.ledger, token: t.paging_token });
    } catch { /* not a contract call */ }
  }
  return moves.reverse();
}

// ---------- racing a friend's recorded time ----------
export interface Run { account: string; name: string; ms: number; ledger: number; hash: string /* the move */ }
/** The fastest posted time in a player's history (newest first, as Horizon gives it). A time counts only when the
 *  player's real move landed just before it, so a memo alone is not a run. */
export function bestRun(account: string, txs: { hash: string; ledger: number; source_account: string; successful: boolean; memo_type: string; memo?: string; isMove: boolean }[]): Run | null {
  let best: Run | null = null;
  const mine = txs.filter((t) => t.successful && t.source_account === account);
  mine.forEach((t, i) => {
    const m = t.memo_type === "text" ? /^r:(\d{1,5}):(.*)$/.exec(t.memo ?? "") : null;
    const move = mine[i + 1]; // the transaction just before this one
    if (!m || !move?.isMove) return;
    const run = { account, name: m[2] || "Player", ms: Number(m[1]), ledger: move.ledger, hash: move.hash };
    if (!best || run.ms < best.ms) best = run;
  });
  return best;
}
/** A player's best run from Horizon, or null if they have not posted one. */
export async function readBestRun(account: string, routers: string[]): Promise<Run | null> {
  const j = await get<{ _embedded: { records: HTx[] } }>(`/accounts/${account}/transactions?order=desc&limit=100`);
  return bestRun(account, j._embedded.records.map((t) => {
    let isMove = false;
    try { const c = decodeCall(t.envelope_xdr); isMove = c?.fn === "migrate" && routers.includes(c.contract); } catch { /* classic */ }
    return { ...t, isMove };
  }));
}

// ---------- acting as a player ----------
export const signerOf = (kp: Keypair): Signer => async (x, { networkPassphrase }) => { const t = TransactionBuilder.fromXDR(x, networkPassphrase); t.sign(kp); return t.toXDR(); };

/** A text memo cut to Stellar's 28 bytes without splitting a character. */
export function fitMemo(m: string): string {
  let out = "";
  for (const ch of m) { if (new TextEncoder().encode(out + ch).length > 28) break; out += ch; }
  return out;
}

/** A 1 stroop payment with a text memo (join a room, or start a round). */
export async function memoPayment(kp: Keypair, to: string, memo: string): Promise<Receipt> {
  const sign = signerOf(kp);
  const s = server();
  const tx = new TransactionBuilder(await s.getAccount(kp.publicKey()), { fee: "10000", networkPassphrase: NET.passphrase })
    .addOperation(Operation.payment({ destination: to, asset: Asset.native(), amount: "0.0000001" }))
    .addMemo(Memo.text(fitMemo(memo))).setTimeout(60).build();
  const sent = await s.sendTransaction(TransactionBuilder.fromXDR(await sign(tx.toXDR(), { networkPassphrase: NET.passphrase }), NET.passphrase));
  if (sent.status === "ERROR") return { hash: sent.hash, status: "rejected", ledger: 0, explorer: NET.explorer + sent.hash, error: "the network refused it" };
  return waitForTx({ hash: sent.hash, validUntil: Math.floor(Date.now() / 1000) + 60 });
}

/** Fund a fresh account from Friendbot and add the test USDC trustline. */
export async function newAccount(kp: Keypair): Promise<Receipt> {
  const fb = await fetch(`${FRIENDBOT}/?addr=${kp.publicKey()}`);
  if (!fb.ok) throw new Error(`Friendbot answered ${fb.status}. Try again in a minute.`);
  const r = await executeClassic(trustlineOp(new Asset(USDC_CLASSIC.code, USDC_CLASSIC.issuer)), kp.publicKey(), signerOf(kp));
  if (r.status !== "confirmed") throw new Error(r.error ?? "the trustline did not confirm");
  return r;
}

/** Opens a loan on Pool A (200 XLM in, 5 USDC out) unless one is already there. */
export async function ensureLoan(d: DemoDeploy, kp: Keypair): Promise<Receipt | null> {
  const pos = await getPosition(d.pools.A, kp.publicKey());
  if (pos.lines.some((l) => l.debt > 0n)) return null;
  const r = await executeCall(d.pools.A, "submit", submitArgs(kp.publicKey(), openPositionRequests(d.assets.XLM, COLLATERAL, { asset: d.assets.USDC, amount: BORROW })), kp.publicKey(), signerOf(kp));
  if (r.status !== "confirmed") throw new Error(r.error ?? "the loan did not open");
  return r;
}

/** The router this round uses: v4 (checks Pool B against PriceGuard) when PriceGuard has a price, else v3. */
export async function pickRouter(d: DemoDeploy): Promise<string> {
  const ok = (await Promise.all([d.assets.XLM, d.assets.USDC].map((t) => guardPrice(d.priceGuard.contract, t).catch(() => null)))).every(Boolean);
  return ok ? d.router : d.history.routers[1];
}

/** The real move: the whole loan from Pool A to Pool B in one transaction. */
export async function moveLoan(d: DemoDeploy, kp: Keypair, router: string): Promise<Receipt> {
  const me = kp.publicKey();
  const [src, dst] = await Promise.all([getPosition(d.pools.A, me), getPosition(d.pools.B, me)]);
  const q = quoteFromPosition(src);
  if (typeof q === "string") throw new Error(q);
  const onB = dst.lines.find((l) => l.asset === d.assets.USDC)?.debt ?? 0n;
  const intent = withGuards({ borrower: me, source_pool: d.pools.A, dest_pool: d.pools.B, repay_cap: q.repay, withdraw_cap: q.withdraw, deposit: q.deposit }, src.ledger, { maxDestDebt: onB + q.repay + 10n });
  return executeMigrate(router, intent, signerOf(kp));
}
