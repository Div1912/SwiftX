// Encrypted spend memos (V4 accounting). X25519 + HKDF-SHA256 + AES-256-GCM through WebCrypto, so the same code runs in
// the browser and in Node. The envelope's SHA-256 is the memo_hash the Groth16 proof commits to on-chain.
// Only the sponsor's view key opens a memo; servers store envelopes and never see a key or plaintext.

export interface MemoFields { merchantName: string; category: string; invoiceId: string; cardNickname: string; notes: string; timestamp: string }
/** What is hashed on-chain (as JSON bytes). `claim` commits to a secret only the payer knows (used to claim an x402 receipt). */
export interface Envelope { v: 1; vault: string; epk: string; iv: string; ct: string; claim?: string }

type Bytes = Uint8Array<ArrayBuffer>;
const subtle = () => globalThis.crypto.subtle;
const utf8 = (s: string) => new TextEncoder().encode(s) as Bytes;
const bytes = (b: Uint8Array | ArrayBuffer) => new Uint8Array(b as ArrayBuffer) as Bytes;
export const toB64 = (b: Uint8Array) => btoa(Array.from(b, (c) => String.fromCharCode(c)).join(""));
export const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)) as Bytes;
export const toHex = (b: Uint8Array) => Array.from(b, (c) => c.toString(16).padStart(2, "0")).join("");
export const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16)) as Bytes;
export const sha256Hex = async (b: Uint8Array) => toHex(bytes(await subtle().digest("SHA-256", bytes(b))));
export const randomBytes = (n: number) => globalThis.crypto.getRandomValues(new Uint8Array(n)) as Bytes;

/** The message a sponsor signs to derive the view key of one vault. Ed25519 signatures are deterministic. */
export const viewKeyMessage = (vault: string) => `SWITCH V4 sponsor view key\nvault: ${vault}\nnetwork: Stellar Testnet\nSigning this only derives a decryption key. It moves no funds.`;

async function hkdf(secret: Bytes, salt: Bytes, info: string): Promise<Bytes> {
  const key = await subtle().importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return bytes(await subtle().deriveBits({ name: "HKDF", hash: "SHA-256", salt, info: utf8(info) }, key, 256));
}
// PKCS#8 wrapper around a raw 32-byte X25519 private key (RFC 8410).
const PKCS8 = fromHex("302e020100300506032b656e04220420");
const privateKey = (raw: Uint8Array) => subtle().importKey("pkcs8", bytes(new Uint8Array([...PKCS8, ...raw])), { name: "X25519" }, true, ["deriveBits"]);
async function publicOf(raw: Uint8Array): Promise<Bytes> {
  const jwk = await subtle().exportKey("jwk", await privateKey(raw));
  return fromB64(jwk.x!.replace(/-/g, "+").replace(/_/g, "/"));
}
async function shared(secretRaw: Uint8Array, publicRaw: Bytes): Promise<Bytes> {
  const pub = await subtle().importKey("raw", publicRaw, { name: "X25519" }, false, []);
  return bytes(await subtle().deriveBits({ name: "X25519", public: pub }, await privateKey(secretRaw), 256));
}

export interface ViewKey { secret: string; publicKey: string } // hex
/** From the sponsor's signature over viewKeyMessage(vault). */
export async function viewKeyFromSignature(signature: Uint8Array): Promise<ViewKey> {
  if (signature.length < 64) throw new Error("expected an ed25519 signature");
  return viewKeyFromSecret(toHex(await hkdf(bytes(signature), utf8("switch-v4-view"), "x25519")));
}
export async function viewKeyFromSecret(secretHex: string): Promise<ViewKey> {
  if (!/^[0-9a-f]{64}$/.test(secretHex)) throw new Error("a view key is 64 hex characters");
  return { secret: secretHex, publicKey: toHex(await publicOf(fromHex(secretHex))) };
}

const contentKeyFor = (secret: Bytes, epk: Bytes, viewPublic: Bytes) => hkdf(secret, bytes(new Uint8Array([...epk, ...viewPublic])), "switch-v4-memo");
const aad = (vault: string, claim?: string) => utf8(`${vault}|${claim ?? ""}`);
const aes = (key: Bytes, use: KeyUsage) => subtle().importKey("raw", key, "AES-GCM", false, [use]);

/** Encrypt for the sponsor. `contentKey` opens this one memo only: it is what an auditor link carries. */
export async function encryptMemo(viewPublicKey: string, vault: string, fields: MemoFields, claim?: string): Promise<{ envelope: Bytes; memoHash: string; contentKey: string }> {
  const ephemeral = randomBytes(32), view = fromHex(viewPublicKey), epk = await publicOf(ephemeral);
  const contentKey = await contentKeyFor(await shared(ephemeral, view), epk, view);
  const iv = randomBytes(12);
  const ct = bytes(await subtle().encrypt({ name: "AES-GCM", iv, additionalData: aad(vault, claim) }, await aes(contentKey, "encrypt"), utf8(JSON.stringify(fields))));
  const env: Envelope = { v: 1, vault, epk: toB64(epk), iv: toB64(iv), ct: toB64(ct), ...(claim ? { claim } : {}) };
  const envelope = utf8(JSON.stringify(env));
  return { envelope, memoHash: await sha256Hex(envelope), contentKey: toHex(contentKey) };
}

export function parseEnvelope(envelope: Uint8Array): Envelope {
  const e = JSON.parse(new TextDecoder().decode(envelope)) as Envelope;
  if (e?.v !== 1 || typeof e.vault !== "string" || typeof e.epk !== "string" || typeof e.iv !== "string" || typeof e.ct !== "string") throw new Error("not a memo envelope");
  return e;
}
/** Open one memo with its content key. Throws if the envelope or key was altered. */
export async function openWithContentKey(envelope: Uint8Array, contentKey: string): Promise<MemoFields> {
  const e = parseEnvelope(envelope);
  const plain = await subtle().decrypt({ name: "AES-GCM", iv: fromB64(e.iv), additionalData: aad(e.vault, e.claim) }, await aes(fromHex(contentKey), "decrypt"), fromB64(e.ct));
  return JSON.parse(new TextDecoder().decode(plain)) as MemoFields;
}
/** Sponsor side: the content key of one memo, from the view key. */
export async function contentKeyOf(envelope: Uint8Array, view: ViewKey): Promise<string> {
  const epk = fromB64(parseEnvelope(envelope).epk), pub = fromHex(view.publicKey);
  return toHex(await contentKeyFor(await shared(fromHex(view.secret), epk), epk, pub));
}
export const openMemo = async (envelope: Uint8Array, view: ViewKey) => openWithContentKey(envelope, await contentKeyOf(envelope, view));
