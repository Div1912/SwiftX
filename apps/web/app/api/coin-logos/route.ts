// Real token logos from CoinGecko. The API key is read here on the server only (COINGECKO_API_KEY) and is never sent to the browser;
// the browser only receives the public image URLs. Cached for a day, and an empty answer on any failure (the app then shows its own marks).
export const runtime = "nodejs";

const IDS: Record<string, string> = { stellar: "XLM", "usd-coin": "USDC" };

export async function GET() {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) return Response.json({});
  try {
    // A CG- key is either a Pro key (pro-api host, x-cg-pro-api-key) or a free Demo key (api host, x-cg-demo-api-key): try Pro first.
    const q = `/api/v3/coins/markets?vs_currency=usd&ids=${Object.keys(IDS).join(",")}&per_page=2`;
    const get = (host: string, header: string) => fetch(`https://${host}${q}`, { headers: { [header]: key, accept: "application/json" }, next: { revalidate: 86_400 } });
    let r = await get("pro-api.coingecko.com", "x-cg-pro-api-key");
    if (!r.ok) r = await get("api.coingecko.com", "x-cg-demo-api-key");
    if (!r.ok) return Response.json({});
    const rows = (await r.json()) as { id: string; image?: string }[];
    const out: Record<string, string> = {};
    for (const c of rows) if (IDS[c.id] && typeof c.image === "string" && c.image.startsWith("https://")) out[IDS[c.id]] = c.image;
    return Response.json(out, { headers: { "Cache-Control": "public, max-age=3600" } });
  } catch { return Response.json({}); }
}
