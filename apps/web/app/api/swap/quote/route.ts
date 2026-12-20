// Live swap quote from Stellar's exchange (Horizon path finding). Read only: the wallet builds and signs the swap itself,
// and the slippage limit returned here is what that transaction enforces.
import { isSwapCode, quoteSwap } from "../../../../../../sdk/swap";
import { parseUnits } from "../../../../../../sdk/positions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const fail = (status: number, error: string) => Response.json({ error }, { status });

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const from = q.get("from"), to = q.get("to"), mode = q.get("mode") ?? "send";
  const text = q.get("amount") ?? "", slippage = Number(q.get("slippage") ?? "50");
  if (!isSwapCode(from) || !isSwapCode(to) || from === to) return fail(400, "from and to must be two different supported assets");
  if (mode !== "send" && mode !== "receive") return fail(400, "mode must be send or receive");
  const amount = /^\d{1,12}(\.\d{1,7})?$/.test(text) ? parseUnits(text, 7) : null;
  if (!amount || amount <= 0n) return fail(400, "amount must be a positive number with at most 7 decimals");
  if (!Number.isInteger(slippage) || slippage < 0 || slippage > 2000) return fail(400, "slippage must be 0 to 2000 basis points");
  try {
    const quote = await quoteSwap({ from, to, amount, mode, slippageBps: slippage });
    if (!quote) return fail(404, "No route for this pair and amount right now. Try a smaller amount.");
    return Response.json({ venue: "sdex", ...quote, sendAmount: String(quote.sendAmount), destAmount: String(quote.destAmount), limit: String(quote.limit) });
  } catch (e) {
    return fail(502, (e as Error).message);
  }
}
