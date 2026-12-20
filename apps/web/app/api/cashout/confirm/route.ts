// POST: claim a payment for an INR quote (verified on chain, one use per transaction). GET ?payer= or ?vault=: receipts.
import { body, history, json, settle, throttle, type Claim } from "../../../../lib/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export const POST = (req: Request) => json(async () => { throttle(req); return settle(await body<Claim>(req), ["INR_UPI", "INR_BANK"]); });
export const GET = (req: Request) => json(async () => { throttle(req); return { items: await history(req.url) }; });
