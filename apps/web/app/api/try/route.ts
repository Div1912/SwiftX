// Try it API: POST runs the whole SWITCH loan move on Stellar Testnet from a fresh account (sdk/demo.ts, the same code
// as `npm run demo`) and streams each step as a line of JSON. No wallet and no keys: the account's key is made here,
// kept in memory for this request and thrown away. Friendbot pays for it in test XLM.
import deploy from "../../../../cli/testnet.json";
import { runDemo, type DemoEvent } from "../../../../../sdk/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const WINDOW_MS = 10 * 60 * 1000, PER_IP = 3, ALL = 40;
const hits = new Map<string, number[]>();
let all: number[] = [];

export async function POST(req: Request) {
  const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
  const now = Date.now();
  const mine = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  all = all.filter((t) => now - t < WINDOW_MS);
  if (mine.length >= PER_IP || all.length >= ALL) return Response.json({ error: "Many moves were run just now. Try again in a few minutes." }, { status: 429 });
  mine.push(now); hits.set(ip, mine); all.push(now);

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(c) {
      const send = (e: DemoEvent | { kind: "done"; account: string; usedV3: boolean } | { kind: "error"; text: string }) => c.enqueue(enc.encode(`${JSON.stringify(e)}\n`));
      try {
        const r = await runDemo(deploy, send, { friendbot: process.env.SWITCH_FRIENDBOT });
        send({ kind: "done", account: r.account, usedV3: r.usedV3 });
      } catch (e) {
        send({ kind: "error", text: (e as Error).message.slice(0, 300) });
      }
      c.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
}
