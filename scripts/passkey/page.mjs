// Browser side: Passkey Kit (unaudited) creates the passkey wallet and signs its auth entries. Holds no secrets.
import { PasskeyKit } from "passkey-kit";
import { MemoryStorage } from "passkey-kit/storage";
import { xdr } from "@stellar/stellar-sdk";

const kit = new PasskeyKit({
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: "Test SDF Network ; September 2015",
  walletWasmHash: "97ce047884106b1c6c3bb40b8973cc48db1c4dad95c9e20462bf2c701daa764e", // canonical wallet (Passkey Kit README)
  timeoutInSeconds: 30,
  storage: new MemoryStorage(), // keeps the verified birth record so connectWallet does not wait for the indexer
});
let created;
window.pk = {
  async create() {
    created = await kit.createWallet("SWITCH Testnet Experimental", "switch-passkey-test");
    return { contractId: created.contractId, keyIdBase64: created.keyIdBase64, signedTx: created.signedTx };
  },
  async confirm(hash) {
    await kit.confirmWalletCreation(created, hash);
    return (await kit.connectWallet({ keyId: created.keyIdBase64 })).contractId;
  },
  async signEntry(b64, expiration) {
    const signed = await kit.signAuthEntry(xdr.SorobanAuthorizationEntry.fromXDR(b64, "base64"), undefined, { expiration });
    return signed.toXDR("base64");
  },
};
window.pkReady = true;
