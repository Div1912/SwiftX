// Profile checks and passkey-wallet sign-in for /api/profile (node:test, no network: the chain lookup is stubbed).
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { checkProfile } from "../apps/web/lib/profile-shape";
import { assertionOk, passkeyChallenge, passkeySignedBy, relaySessionCookie, sessionCookie, walletSignedIn, type PasskeyProof } from "../apps/web/lib/wallet-auth";
import { GET, PUT } from "../apps/web/app/api/profile/route";

const WALLET = "CBZVZOFB5UQ6V4SOAQYSKR27WYKA25JDBLJVY43CVYY47MDGALLDRAPU"; // any C-address: the signer lookup is stubbed
const HOST = "switch.example";
const KEY_ID = "a2V5LWlkLWZvci10ZXN0cw";
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest();
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
const PUB = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]);
const lookup = async (w: string, k: string) => (w === WALLET && k === KEY_ID ? PUB : null);

function proof(challenge: Buffer, o: { origin?: string; type?: string; flags?: number; rp?: string } = {}): PasskeyProof {
  const origin = o.origin ?? `https://${HOST}`;
  const auth = Buffer.concat([sha(o.rp ?? new URL(origin).hostname), Buffer.from([o.flags ?? 0x05]), Buffer.alloc(4)]);
  const cdj = Buffer.from(JSON.stringify({ type: o.type ?? "webauthn.get", challenge: challenge.toString("base64url"), origin }));
  const sig = sign("sha256", Buffer.concat([auth, sha(cdj)]), { key: privateKey, dsaEncoding: "der" });
  return { keyId: KEY_ID, authenticatorData: auth.toString("base64url"), clientDataJSON: cdj.toString("base64url"), signature: sig.toString("base64url") };
}
const until = () => Math.floor(Date.now() / 1000) + 3600;

test("checkProfile cleans good input and refuses bad input", () => {
  const ok = checkProfile({ displayName: "  Rahul   Sharma ", email: "Rahul@Example.com", country: "India", goals: ["send", "send", "borrow"], experience: "new" });
  assert.deepEqual(ok, { ok: true, profile: { displayName: "Rahul Sharma", email: "rahul@example.com", country: "India", goals: ["send", "borrow"], experience: "new" } });
  assert.equal(checkProfile({ displayName: "R" }).ok, false);
  assert.equal(checkProfile({ displayName: "Rahul", email: "not-an-email" }).ok, false);
  assert.equal(checkProfile({ displayName: "Rahul", country: "Atlantis" }).ok, false);
  assert.equal(checkProfile({ displayName: "Rahul", goals: ["hack"] }).ok, false);
  assert.equal(checkProfile({ displayName: "<b>x</b>" }).ok, false);
  assert.equal(checkProfile({ displayName: "Priya" }).ok, true); // everything else is optional
});

test("assertionOk accepts a real assertion and refuses tampered ones", () => {
  const c = passkeyChallenge(WALLET, until());
  assert.equal(assertionOk(proof(c), PUB, c, HOST), true);
  assert.equal(assertionOk(proof(c), PUB, passkeyChallenge(WALLET, until() + 1), HOST), false, "other challenge");
  assert.equal(assertionOk(proof(c, { origin: "https://evil.example" }), PUB, c, HOST), false, "other origin");
  assert.equal(assertionOk(proof(c, { origin: "http://switch.example" }), PUB, c, "switch.example"), false, "not https");
  assert.equal(assertionOk(proof(c, { type: "webauthn.create" }), PUB, c, HOST), false, "registration, not sign-in");
  assert.equal(assertionOk(proof(c, { flags: 0x04 }), PUB, c, HOST), false, "user not present");
  assert.equal(assertionOk(proof(c, { rp: "evil.example" }), PUB, c, HOST), false, "other relying party");
  const p = proof(c), other = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ format: "jwk" }) as { x: string; y: string };
  assert.equal(assertionOk(p, Buffer.concat([Buffer.from([4]), Buffer.from(other.x, "base64url"), Buffer.from(other.y, "base64url")]), c, HOST), false, "other key");
  assert.equal(assertionOk({ ...p, signature: proof(passkeyChallenge(WALLET, 1)).signature }, PUB, c, HOST), false, "signature of another message");
});

test("passkeySignedBy needs the passkey to be a signer of that wallet and a fresh expiry", async () => {
  const u = until();
  assert.equal(await passkeySignedBy(WALLET, u, proof(passkeyChallenge(WALLET, u)), HOST, lookup), true);
  assert.equal(await passkeySignedBy(WALLET, u, { ...proof(passkeyChallenge(WALLET, u)), keyId: "b3RoZXIta2V5" }, HOST, lookup), false);
  const past = Math.floor(Date.now() / 1000) - 10;
  assert.equal(await passkeySignedBy(WALLET, past, proof(passkeyChallenge(WALLET, past)), HOST, lookup), false);
  assert.equal(await passkeySignedBy("GB3JWKPVZZAKCB2YUB5ET4TIONP32WGPEUXZZGBPILFBGSPM676K2UQ6", u, proof(passkeyChallenge(WALLET, u)), HOST, lookup), false);
});

test("the session cookie round-trips for a passkey wallet and only for that wallet", async () => {
  const u = until(), p = proof(passkeyChallenge(WALLET, u));
  const set = sessionCookie(new Request(`https://${HOST}/api/data`), WALLET, u, p);
  assert.match(set, /HttpOnly; SameSite=Strict/);
  const cookie = set.split(";")[0];
  const req = new Request(`https://${HOST}/api/profile?wallet=${WALLET}`, { headers: { cookie, host: HOST } });
  assert.equal(await walletSignedIn(req, WALLET, lookup), true);
  assert.equal(await walletSignedIn(new Request(`https://${HOST}/api/profile`, { headers: { host: HOST } }), WALLET, lookup), false, "no cookie");
  assert.equal(await walletSignedIn(new Request(`https://other.example/api/profile`, { headers: { cookie, host: "other.example" } }), WALLET, lookup), false, "other host");
});

test("a relay session (set after the wallet's own transaction succeeds) signs in only that wallet, only with the server key", async () => {
  const env = { ...process.env };
  const noLookup = async () => { throw new Error("a relay session must not need the chain"); };
  try {
    delete process.env.SWITCH_RELAYER_SECRET;
    assert.equal(relaySessionCookie(new Request(`https://${HOST}/api/passkey`), WALLET), null, "no relayer, no session");
    process.env.SWITCH_RELAYER_SECRET = "SDUMMYTESTSECRETNOTREAL";
    assert.equal(relaySessionCookie(new Request(`https://${HOST}/api/passkey`), "GB3JWKPVZZAKCB2YUB5ET4TIONP32WGPEUXZZGBPILFBGSPM676K2UQ6"), null, "passkey wallets only");
    const cookie = relaySessionCookie(new Request(`https://${HOST}/api/passkey`), WALLET)!.split(";")[0];
    const req = (c: string, w = WALLET) => new Request(`https://${HOST}/api/profile?wallet=${w}`, { headers: { cookie: c, host: HOST } });
    assert.equal(await walletSignedIn(req(cookie), WALLET, noLookup), true);
    const other = "CABLICNPMG2NVW5THEIZX7UJA7XGOV77BEBQC3PHDUKI3O2CA2W2HRES";
    assert.equal(await walletSignedIn(req(cookie.replace(WALLET, other), other), other, noLookup), false, "copied to another wallet");
    const [name, value] = cookie.split("=");
    const [until, , mac] = decodeURIComponent(value).split(".");
    assert.equal(await walletSignedIn(req(`${name}=${encodeURIComponent(`${Number(until) + 1}.s.${mac}`)}`), WALLET, noLookup), false, "longer expiry");
    assert.equal(await walletSignedIn(req(`${name}=${encodeURIComponent(`${until}.s.${mac.slice(0, -2)}AA`)}`), WALLET, noLookup), false, "forged mac");
    process.env.SWITCH_RELAYER_SECRET = "SOTHERSECRETNOTREAL";
    assert.equal(await walletSignedIn(req(cookie), WALLET, noLookup), false, "another server key");
  } finally { process.env = env; }
});

test("/api/profile: off without a database, refuses bad wallets and unsigned requests", async () => {
  const env = { ...process.env };
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  assert.deepEqual(await (await GET(new Request(`https://${HOST}/api/profile?wallet=${WALLET}`))).json(), { enabled: false, profile: null });
  process.env.SUPABASE_URL = "https://db.invalid"; process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key-not-real";
  try {
    assert.equal((await GET(new Request(`https://${HOST}/api/profile?wallet=nope`))).status, 400);
    assert.equal((await GET(new Request(`https://${HOST}/api/profile?wallet=GB3JWKPVZZAKCB2YUB5ET4TIONP32WGPEUXZZGBPILFBGSPM676K2UQ6`))).status, 401);
    const put = await PUT(new Request(`https://${HOST}/api/profile`, { method: "PUT", body: JSON.stringify({ wallet: "GB3JWKPVZZAKCB2YUB5ET4TIONP32WGPEUXZZGBPILFBGSPM676K2UQ6", profile: { displayName: "Rahul" } }) }));
    assert.equal(put.status, 401);
  } finally { process.env = env; }
});
