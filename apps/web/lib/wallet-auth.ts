// Server only. A wallet proves itself once and the proof is kept in an HttpOnly cookie, checked again on every request,
// so there is no server secret and no session table.
// - A classic G-address wallet signs one message (SEP-53).
// - A passkey smart wallet (C-address) cannot sign a message, so its passkey signs the same message as a WebAuthn
//   challenge instead. The server checks that signature against the passkey's public key, which it reads from the
//   wallet contract's own storage on chain (only genuine passkey wallets, by their pinned WASM, are trusted).
// - A passkey wallet that just had a transaction it signed itself accepted by the network (through /api/passkey) is
//   signed in by that, so onboarding needs no extra passkey prompt. That cookie is a MAC over wallet and expiry, with a
//   key derived from the relayer secret, because the signed transaction itself becomes public on chain.
import { createHash, createHmac, createPublicKey, timingSafeEqual, verify } from "node:crypto";
import { Address, Keypair, hash, scValToNative, xdr } from "@stellar/stellar-sdk";
import { server } from "../../../sdk/positions";
import { vaultIsPinned } from "../../../sdk/delegate";
import { WALLET_WASM } from "./passkey-relay";
import { signInMessage } from "./saved-message";

export const COOKIE = "switch_data";
const MAX_DAYS = 30, WALLET = /^G[A-Z2-7]{55}$/, CONTRACT = /^C[A-Z2-7]{55}$/, B64URL = /^[A-Za-z0-9_-]+$/;

const freshUntil = (until: number) => {
  const now = Math.floor(Date.now() / 1000);
  return Number.isInteger(until) && until >= now && until <= now + MAX_DAYS * 86400 + 600;
};

export function signedBy(wallet: string, until: number, signature: string) {
  if (!WALLET.test(wallet) || !freshUntil(until)) return false;
  try {
    const digest = hash(Buffer.from(`Stellar Signed Message:\n${signInMessage(wallet, until)}`, "utf8"));
    return Keypair.fromPublicKey(wallet).verify(Buffer.from(digest), Buffer.from(signature, "base64"));
  } catch { return false; }
}
export function signedIn(req: Request, wallet: string) {
  if (!WALLET.test(wallet)) return false;
  const [until, sig] = cookieOf(req, wallet);
  return signedBy(wallet, Number(until), sig ?? "");
}

// ---------- passkey wallets ----------

/** A WebAuthn assertion, every field base64url. */
export interface PasskeyProof { keyId: string; authenticatorData: string; clientDataJSON: string; signature: string }
const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest();

/** What the passkey signs: the sign-in message itself, as the WebAuthn challenge. */
export const passkeyChallenge = (wallet: string, until: number) => Buffer.from(signInMessage(wallet, until), "utf8");

/**
 * Checks one WebAuthn assertion: it answers `challenge`, came from a page on `host`, the user was present, and it is
 * signed by `publicKey` (SEC-1 uncompressed P-256, 65 bytes). Pure, so it is tested without a network.
 */
export function assertionOk(p: PasskeyProof, publicKey: Uint8Array, challenge: Buffer, host: string): boolean {
  try {
    if (![p.authenticatorData, p.clientDataJSON, p.signature].every((v) => typeof v === "string" && B64URL.test(v))) return false;
    if (publicKey.length !== 65 || publicKey[0] !== 4) return false;
    const auth = Buffer.from(p.authenticatorData, "base64url"), cdj = Buffer.from(p.clientDataJSON, "base64url"), sig = Buffer.from(p.signature, "base64url");
    const client = JSON.parse(cdj.toString("utf8")) as { type?: unknown; challenge?: unknown; origin?: unknown };
    if (client.type !== "webauthn.get" || client.challenge !== challenge.toString("base64url") || typeof client.origin !== "string") return false;
    const origin = new URL(client.origin);
    if (origin.host !== host || (origin.protocol !== "https:" && origin.hostname !== "localhost")) return false;
    if (auth.length < 37 || !auth.subarray(0, 32).equals(sha256(origin.hostname)) || (auth[32] & 0x01) === 0) return false; // rpId hash, user present
    const pub = Buffer.from(publicKey);
    const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: pub.subarray(1, 33).toString("base64url"), y: pub.subarray(33).toString("base64url") }, format: "jwk" });
    return verify("sha256", Buffer.concat([auth, sha256(cdj)]), { key, dsaEncoding: "der" }, sig);
  } catch { return false; }
}

/** The public key of passkey `keyId` if it is a current signer of the passkey wallet `wallet`, read from the chain. */
export type SignerLookup = (wallet: string, keyId: string) => Promise<Uint8Array | null>;
export const chainSigner: SignerLookup = async (wallet, keyId) => {
  if (!(await vaultIsPinned(wallet, WALLET_WASM))) return null; // a lookalike contract could store any key
  const id = Buffer.from(keyId, "base64url");
  const key = (durability: xdr.ContractDataDurability) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: new Address(wallet).toScAddress(), key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Secp256r1"), xdr.ScVal.scvBytes(id)]), durability,
  }));
  // The wallet keeps a signer as SignerKey::Secp256r1(key_id) -> SignerVal::Secp256r1(public_key, expiration, limits),
  // in temporary or persistent storage.
  const r = await server().getLedgerEntries(key(xdr.ContractDataDurability.temporary), key(xdr.ContractDataDurability.persistent));
  const now = BigInt(Math.floor(Date.now() / 1000));
  // The SDK exposes XDR fields either as getters or as properties depending on the build, so accept both.
  const get = (o: any, k: string): any => (typeof o?.[k] === "function" ? o[k]() : o?.[k]); // eslint-disable-line @typescript-eslint/no-explicit-any
  for (const e of r.entries) {
    const v = scValToNative(get(get(e.val, "contractData"), "val")) as unknown;
    if (!Array.isArray(v) || v[0] !== "Secp256r1" || !(v[1] instanceof Uint8Array) || v[1].length !== 65) continue;
    const exp = Array.isArray(v[2]) ? v[2][0] : v[2];
    if (exp !== null && exp !== undefined && BigInt(exp as bigint) < now) continue; // an expired signer
    return v[1];
  }
  return null;
};

const keys = new Map<string, { pub: Uint8Array; at: number }>(); // wallet|keyId -> public key, re-read after 10 minutes
const KEY_TTL = 10 * 60 * 1000;
async function signerKey(wallet: string, keyId: string, lookup: SignerLookup) {
  const k = `${wallet}|${keyId}`, hit = keys.get(k);
  if (hit && Date.now() - hit.at < KEY_TTL) return hit.pub;
  const pub = await lookup(wallet, keyId).catch(() => null);
  if (pub) keys.set(k, { pub, at: Date.now() }); else keys.delete(k);
  return pub;
}

/** The host the browser was on: the passkey assertion must come from this app's own page. */
export const hostOf = (req: Request) => req.headers.get("x-forwarded-host")?.split(",")[0].trim() || req.headers.get("host") || new URL(req.url).host;

export async function passkeySignedBy(wallet: string, until: number, p: PasskeyProof, host: string, lookup: SignerLookup = chainSigner) {
  if (!CONTRACT.test(wallet) || !freshUntil(until) || typeof p?.keyId !== "string" || !B64URL.test(p.keyId) || p.keyId.length > 400) return false;
  const pub = await signerKey(wallet, p.keyId, lookup);
  return !!pub && assertionOk(p, pub, passkeyChallenge(wallet, until), host);
}

// ---------- passkey wallets: signed in by a transaction the network accepted ----------

/** The MAC key for relay sessions, or null when the server has no relayer (then there are no passkey wallets either). */
function relayKey(): Buffer | null {
  const s = process.env.SWITCH_RELAYER_SECRET;
  return s ? sha256(`SWITCH api session v1\n${s}`) : null;
}
const relayMac = (key: Buffer, wallet: string, until: number) => createHmac("sha256", key).update(`${wallet}\n${until}`).digest("base64url");
const RELAY_DAYS = 30;

/**
 * The Set-Cookie header for a passkey wallet whose own signed transaction the network has just accepted, or null.
 * Only call this after a successful submission that carried an authorization signed by `wallet` itself.
 */
export function relaySessionCookie(req: Request, wallet: string): string | null {
  const key = relayKey();
  if (!key || !CONTRACT.test(wallet)) return null;
  const until = Math.floor(Date.now() / 1000) + RELAY_DAYS * 86400;
  return sessionCookie(req, wallet, until, `s.${relayMac(key, wallet, until)}`);
}
function relaySessionOk(wallet: string, until: number, mac: string) {
  const key = relayKey();
  if (!key || !freshUntil(until)) return false;
  const want = Buffer.from(relayMac(key, wallet, until)), got = Buffer.from(mac);
  return want.length === got.length && timingSafeEqual(want, got);
}

// ---------- the cookie, for both kinds of wallet ----------

function cookieOf(req: Request, wallet: string): [string, string | undefined] {
  const raw = new RegExp(`(?:^|;\\s*)${COOKIE}_${wallet}=([^;]+)`).exec(req.headers.get("cookie") ?? "")?.[1];
  if (!raw) return ["", undefined];
  const v = decodeURIComponent(raw), dot = v.indexOf(".");
  return dot < 0 ? [v, undefined] : [v.slice(0, dot), v.slice(dot + 1)];
}
const packProof = (p: PasskeyProof) => Buffer.from(JSON.stringify([p.keyId, p.authenticatorData, p.clientDataJSON, p.signature])).toString("base64url");
const unpackProof = (s: string): PasskeyProof | null => {
  try { const [keyId, authenticatorData, clientDataJSON, signature] = JSON.parse(Buffer.from(s, "base64url").toString("utf8")); return { keyId, authenticatorData, clientDataJSON, signature }; } catch { return null; }
};

/** The Set-Cookie header that keeps a checked proof (a SEP-53 signature or a passkey assertion) until it runs out. */
export function sessionCookie(req: Request, wallet: string, until: number, proof: string | PasskeyProof) {
  const secure = new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
  const value = `${until}.${typeof proof === "string" ? proof : packProof(proof)}`;
  return `${COOKIE}_${wallet}=${encodeURIComponent(value)}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${until - Math.floor(Date.now() / 1000)}${secure ? "; Secure" : ""}`;
}

/** True when this request carries a valid proof for `wallet`, a G-address or a passkey C-address. */
export async function walletSignedIn(req: Request, wallet: string, lookup: SignerLookup = chainSigner): Promise<boolean> {
  if (WALLET.test(wallet)) return signedIn(req, wallet);
  if (!CONTRACT.test(wallet)) return false;
  const [until, packed] = cookieOf(req, wallet);
  if (packed?.startsWith("s.")) return relaySessionOk(wallet, Number(until), packed.slice(2));
  const p = packed ? unpackProof(packed) : null;
  return !!p && passkeySignedBy(wallet, Number(until), p, hostOf(req), lookup);
}
