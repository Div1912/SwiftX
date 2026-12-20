// Server only. A wallet proves itself by signing one message (SEP-53); the signature is kept in an HttpOnly cookie and
// checked on every request, so there is no server secret and no session table.
import { Keypair, hash } from "@stellar/stellar-sdk";
import { signInMessage } from "./saved-message";

export const COOKIE = "switch_data";
const MAX_DAYS = 30, WALLET = /^G[A-Z2-7]{55}$/;

export function signedBy(wallet: string, until: number, signature: string) {
  const now = Math.floor(Date.now() / 1000);
  if (!WALLET.test(wallet) || !Number.isInteger(until) || until < now || until > now + MAX_DAYS * 86400 + 600) return false;
  try {
    const digest = hash(Buffer.from(`Stellar Signed Message:\n${signInMessage(wallet, until)}`, "utf8"));
    return Keypair.fromPublicKey(wallet).verify(Buffer.from(digest), Buffer.from(signature, "base64"));
  } catch { return false; }
}
export function signedIn(req: Request, wallet: string) {
  if (!WALLET.test(wallet)) return false;
  const raw = new RegExp(`(?:^|;\\s*)${COOKIE}_${wallet}=([^;]+)`).exec(req.headers.get("cookie") ?? "")?.[1];
  if (!raw) return false;
  const [until, sig] = decodeURIComponent(raw).split(".");
  return signedBy(wallet, Number(until), sig ?? "");
}
