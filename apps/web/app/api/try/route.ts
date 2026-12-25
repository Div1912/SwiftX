// Try it API: POST runs a whole SWITCH flow on Stellar Testnet from fresh accounts and streams each step as a line of
// JSON: ?run=leave lets a saver out of an empty pool (sdk/seat-demo.ts, `npm run demo:seat`), otherwise it moves a loan
// (sdk/demo.ts, `npm run demo`). No wallet and no keys: the accounts' keys are made here, kept in memory for this
// request and thrown away. Friendbot pays for it in test XLM.
import deploy from "../../../../cli/testnet.json";
import { runDemo, type DemoEvent } from "../../../../../sdk/demo";
import { fmt } from "../../../../../sdk/positions";
import { runSeatDemo } from "../../../../../sdk/seat-demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const WINDOW_MS = 10 * 60 * 1000, PER_IP = 3, ALL = 40;
const hits = new Map<string, number[]>();
let all: number[] = [];

export async function POST(req: Request) {
  const leave = new URL(req.url).searchParams.get("run") === "leave";
  const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
  const now = Date.now();
  const mine = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  all = all.filter((t) => now - t < WINDOW_MS);
  if (mine.length >= PER_IP || all.length >= ALL) return Response.json({ error: "Many runs were started just now. Try again in a few minutes." }, { status: 429 });
  mine.push(now); hits.set(ip, mine); all.push(now);

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(c) {
      const send = (e: DemoEvent | { kind: "done"; account: string; usedV3?: boolean; received?: string } | { kind: "error"; text: string }) => c.enqueue(enc.encode(`${JSON.stringify(e)}\n`));
      try {
        const o = { friendbot: process.env.SWITCH_FRIENDBOT };
        if (leave) {
          const r = await runSeatDemo(deploy, send, o);
          send({ kind: "done", account: r.seller, received: fmt(r.received, 7) });
        } else {
          const r = await runDemo(deploy, send, o);
          send({ kind: "done", account: r.account, usedV3: r.usedV3 });
        }
      } catch (e) {
        send({ kind: "error", text: (e as Error).message.slice(0, 300) });
      }
      c.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
}
