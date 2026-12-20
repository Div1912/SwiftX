// The server side of /api/sep24/*: one anchor, fixed by SEP24_ANCHOR_DOMAIN, so the browser cannot choose where requests go.
// It proxies because the anchor answers some errors without CORS headers, which a browser reports only as a network error.
import { DEFAULT_ANCHOR, readAnchor } from "../../../sdk/sep24";

const TEN_MINUTES = 600_000;
let cached: { at: number; anchor: ReturnType<typeof readAnchor> } | null = null;

export function anchor() {
  if (!cached || Date.now() - cached.at > TEN_MINUTES) {
    const next = readAnchor(process.env.SEP24_ANCHOR_DOMAIN || DEFAULT_ANCHOR);
    cached = { at: Date.now(), anchor: next };
    next.catch(() => { cached = null; });
  }
  return cached.anchor;
}

export const fail = (status: number, error: string) => Response.json({ error }, { status });
export const ACCOUNT = /^G[A-Z2-7]{55}$/;
export const jwtOf = (req: Request) => /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(req.headers.get("authorization") ?? "")?.[1] ?? null;
/** Run a handler and turn an anchor failure into a readable 502. */
export const proxied = async (run: () => Promise<Response>) => { try { return await run(); } catch (e) { return fail(502, (e as Error).message.split("\n")[0]); } };
