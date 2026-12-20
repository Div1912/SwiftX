// Claim a payment for a bank QR quote: verified on chain, one use per transaction, settled as a Testnet sandbox order.
import { body, json, settle, throttle, type Claim } from "../../../../lib/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export const POST = (req: Request) => json(async () => { throttle(req); return settle(await body<Claim>(req), ["GAIAN_QR"]); });
