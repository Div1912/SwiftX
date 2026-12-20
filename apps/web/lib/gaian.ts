// Server only: the Gaian v2 API (https://developer.gaian.network), signed with HMAC-SHA256. Used for parsing and the
// indicative corridor rate when GAIAN_API_KEY and GAIAN_API_SECRET are set; without them the app parses the QR itself
// and uses market rates. Gaian's locked quote needs a KYC-approved Gaian user, so it is not called. Orders are never
// placed: Gaian's Stellar sandbox settles Circle's USDC, not the Testnet USDC these pools lend.
import { createHmac, randomUUID } from "node:crypto";

const BASE = () => (process.env.GAIAN_API_BASE_URL || "https://sandbox.gaian.network").replace(/\/$/, "");
export const gaianKeyed = () => !!(process.env.GAIAN_API_KEY && process.env.GAIAN_API_SECRET);

/** The `data` of a v2 call (POST with a payload, GET without), or null when not configured or not successful. */
export async function gaian<T>(path: string, payload: Record<string, unknown> | null, query = ""): Promise<T | null> {
  if (!gaianKeyed()) return null;
  const key = process.env.GAIAN_API_KEY!, timestamp = String(Math.floor(Date.now() / 1000));
  const method = payload ? "POST" : "GET";
  const sorted = payload ? JSON.stringify(Object.fromEntries(Object.entries(payload).sort(([a], [b]) => (a < b ? -1 : 1)))) : "";
  const signature = createHmac("sha256", process.env.GAIAN_API_SECRET!).update(key + method + path + query + sorted + timestamp).digest("base64").replaceAll("+", "-").replaceAll("/", "_");
  try {
    const r = await fetch(BASE() + path + (query && `?${query}`), {
      method, body: payload ? sorted : undefined, cache: "no-store", signal: AbortSignal.timeout(8_000),
      headers: { "Content-Type": "application/json", "User-Agent": "switch-testnet", "X-Gaian-Key": key, "X-Gaian-Signature": signature, "X-Gaian-Timestamp": timestamp, "X-Request-ID": randomUUID() },
    });
    const j = (await r.json()) as { success?: boolean; data?: T };
    return r.ok && j.success && j.data ? j.data : null;
  } catch { return null; }
}
