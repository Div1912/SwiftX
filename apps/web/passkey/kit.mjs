// Testnet Experimental (Unaudited Passkey Kit). Browser side of the passkey smart wallet: create it, find it again,
// and sign its authorization entries. Only base64 XDR crosses the boundary, so the app keeps its own SDK version.
// No secrets: the private key never leaves the device's passkey.
import { PasskeyKit } from "passkey-kit";
import { LocalStorageAdapter } from "passkey-kit/storage";
import { Client as PasskeyClient } from "passkey-kit-sdk";
import { xdr } from "@stellar/stellar-sdk";

const rpcUrl = "https://soroban-testnet.stellar.org";
const networkPassphrase = "Test SDF Network ; September 2015";
export const walletWasmHash = "97ce047884106b1c6c3bb40b8973cc48db1c4dad95c9e20462bf2c701daa764e"; // canonical wallet (Passkey Kit README)

const kit = new PasskeyKit({ rpcUrl, networkPassphrase, walletWasmHash, timeoutInSeconds: 60, storage: new LocalStorageAdapter("switch:passkeys") });
let created;
const use = (contractId, keyId) => {
  kit.wallet = new PasskeyClient({ contractId, rpcUrl, networkPassphrase });
  kit.keyId = keyId;
};

/** Register a passkey ("device" or "phone") and build its wallet deployment. Returns the transaction to submit. */
export async function create(userName, where) {
  created = await kit.createWallet("SWITCH Testnet", userName, {
    authenticatorSelection: { residentKey: "required", userVerification: "preferred", ...(where === "phone" ? { authenticatorAttachment: "cross-platform" } : {}) },
  });
  const tx = typeof created.signedTx === "string" ? created.signedTx : created.signedTx.toXDR();
  return { contractId: created.contractId, keyId: created.keyIdBase64, tx };
}
/** Verify the deployment on chain and remember the wallet. */
export async function confirm(hash) {
  await kit.confirmWalletCreation(created, hash);
  use(created.contractId, created.keyIdBase64);
  return { contractId: created.contractId, keyId: created.keyIdBase64 };
}
/** Sign in with an existing passkey. `lookup(keyId)` finds the wallet when this browser has never seen it. */
export async function signIn(lookup) {
  const r = await kit.connectWallet({ getWalletCandidates: lookup });
  return { contractId: r.contractId, keyId: r.keyIdBase64 };
}
export async function signEntry(session, entry, expiration) {
  use(session.contractId, session.keyId);
  const signed = await kit.signAuthEntry(xdr.SorobanAuthorizationEntry.fromXDR(entry, "base64"), undefined, { expiration });
  return signed.toXDR("base64");
}
