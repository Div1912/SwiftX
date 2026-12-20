// SWITCH V6: buying assets through a Stellar anchor. SEP-1 discovery, SEP-10 wallet sign-in, SEP-24 hosted deposit.
// The anchor's domain is fixed by the server; nothing here takes an address to call from the browser.
import { Networks, WebAuth } from "@stellar/stellar-sdk";

export const DEFAULT_ANCHOR = "testanchor.stellar.org";

export interface Anchor { domain: string; auth: string; transfer: string; signingKey: string }
export interface AnchorAsset { code: string; min: number; max: number; issuer?: string }
export interface AnchorTx { id: string; status: string; amountIn?: string; amountOut?: string; fee?: string; stellarTx?: string; message?: string; moreInfoUrl?: string }

const value = (toml: string, key: string) => new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`, "m").exec(toml)?.[1];
/** Endpoints must be HTTPS on the anchor's own domain: a tampered file cannot point the sign-in somewhere else. */
function endpoint(url: string | undefined, domain: string): string {
  const u = url ? new URL(url) : null;
  if (!u || u.protocol !== "https:" || u.host !== domain) throw new Error("The anchor's configuration is not valid.");
  return u.toString().replace(/\/$/, "");
}
export async function readAnchor(domain: string, f: typeof fetch = fetch): Promise<Anchor & { issuers: Record<string, string> }> {
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) throw new Error("The anchor domain is not valid.");
  const r = await f(`https://${domain}/.well-known/stellar.toml`);
  if (!r.ok) throw new Error("The anchor is not reachable.");
  const toml = await r.text();
  const signingKey = value(toml, "SIGNING_KEY");
  if (!signingKey || value(toml, "NETWORK_PASSPHRASE") !== Networks.TESTNET) throw new Error("The anchor is not a Testnet anchor.");
  const issuers: Record<string, string> = {};
  for (const block of toml.split("[[CURRENCIES]]").slice(1)) {
    const code = value(block, "code"), issuer = value(block, "issuer");
    if (code && issuer) issuers[code] = issuer;
  }
  return { domain, signingKey, auth: endpoint(value(toml, "WEB_AUTH_ENDPOINT"), domain), transfer: endpoint(value(toml, "TRANSFER_SERVER_SEP0024"), domain), issuers };
}

const answer = async <T>(r: Response): Promise<T> => {
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? (r.status === 403 ? "The anchor session has expired. Sign in to the anchor again." : `The anchor refused the request (${r.status}).`));
  return j;
};
const bearer = (jwt: string) => ({ Authorization: `Bearer ${jwt}` });

export async function anchorAssets(a: Anchor & { issuers: Record<string, string> }, f: typeof fetch = fetch): Promise<{ assets: AnchorAsset[]; fee: boolean }> {
  const info = await answer<{ deposit: Record<string, { enabled: boolean; min_amount: number; max_amount: number }>; fee?: { enabled: boolean } }>(await f(`${a.transfer}/info`));
  const assets = Object.entries(info.deposit).filter(([, v]) => v.enabled).map(([code, v]) => ({ code, min: v.min_amount, max: v.max_amount, issuer: a.issuers[code] }));
  return { assets, fee: !!info.fee?.enabled };
}
export const getChallenge = async (a: Anchor, account: string, f: typeof fetch = fetch) =>
  answer<{ transaction: string }>(await f(`${a.auth}?account=${account}&home_domain=${a.domain}`));

/** Throws unless this is the anchor's own SEP-10 challenge for this wallet (sequence 0, so it can never move money). */
export function verifyChallenge(challenge: string, signingKey: string, domain: string, account: string): void {
  const c = WebAuth.readChallengeTx(challenge, signingKey, Networks.TESTNET, domain, domain);
  if (c.clientAccountID !== account) throw new Error("The anchor's challenge is for a different wallet.");
}
export const getToken = async (a: Anchor, signed: string, f: typeof fetch = fetch) =>
  answer<{ token: string }>(await f(a.auth, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ transaction: signed }) }));

export async function startDeposit(a: Anchor, jwt: string, i: { assetCode: string; account: string; amount?: string }, f: typeof fetch = fetch): Promise<{ id: string; url: string }> {
  const r = await answer<{ id: string; url: string }>(await f(`${a.transfer}/transactions/deposit/interactive`, {
    method: "POST", headers: { ...bearer(jwt), "Content-Type": "application/json" },
    body: JSON.stringify({ asset_code: i.assetCode, account: i.account, ...(i.amount ? { amount: i.amount } : {}) }),
  }));
  if (!r.id || !r.url?.startsWith("https://")) throw new Error("The anchor did not return a deposit page.");
  return { id: r.id, url: r.url };
}
export async function depositStatus(a: Anchor, jwt: string, id: string, f: typeof fetch = fetch): Promise<AnchorTx> {
  const t = (await answer<{ transaction: { id: string; status: string; amount_in?: string; amount_out?: string; amount_fee?: string; stellar_transaction_id?: string; message?: string; more_info_url?: string } }>(
    await f(`${a.transfer}/transaction?id=${encodeURIComponent(id)}`, { headers: bearer(jwt) }))).transaction;
  return { id: t.id, status: t.status, amountIn: t.amount_in, amountOut: t.amount_out, fee: t.amount_fee, stellarTx: t.stellar_transaction_id, message: t.message, moreInfoUrl: t.more_info_url };
}
