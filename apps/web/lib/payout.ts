// Shared by the pay screens and the cash-out routes: destination rules, masks and the integer conversion to USDC.
// Money is bigint throughout: fiat in minor units (2 decimals), rates scaled by 1e6, USDC in stroops.

export const UPI_RE = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z]{2,64}$/;
export const ACCOUNT_RE = /^\d{9,18}$/;
export const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const INR_MIN = 100_00n, INR_MAX = 2_00_000_00n; // paise
export const QUOTE_TTL_SEC = 120;
export const SANDBOX_STATUS = "SETTLED_TESTNET_SANDBOX";
export const INR_NOTICE = "On-chain Blend V2 credit borrow and USDC anchor settlement live on Stellar Testnet. INR UPI/IMPS bank leg simulated (a licensed FIU-IND off-ramp partner is required for Mainnet).";
export const GAIAN_NOTICE = "On-chain USDC payment live on Stellar Testnet. The local bank leg is simulated (sandbox): no fiat moves.";

export type SourceRail = "V2_CREDIT" | "V3_CARD" | "V4_ZK" | "V5_STREAM";

export type Beneficiary = { method: "UPI"; upiId: string } | { method: "BANK"; account: string; ifsc: string; holderName: string };

/** The reason a destination is refused, or null. */
export function beneficiaryProblem(b: Beneficiary): string | null {
  if (b.method === "UPI") return UPI_RE.test(b.upiId) ? null : "UPI ID must look like name@bank";
  if (!ACCOUNT_RE.test(b.account)) return "Account number must be 9 to 18 digits";
  if (!IFSC_RE.test(b.ifsc)) return "IFSC must look like HDFC0001234";
  return b.holderName.trim().length >= 2 && b.holderName.length <= 80 ? null : "Enter the account holder's name";
}
export function beneficiaryMask(b: Beneficiary): string {
  if (b.method === "BANK") return `••••${b.account.slice(-4)} · ${b.ifsc.slice(0, 4)}`;
  const [user, handle] = b.upiId.split("@");
  return `${user.slice(0, 2)}***@${handle}`;
}

/** "1234.5" -> 123450n. null for anything that is not a positive amount with at most two decimals. */
export function toMinor(text: string): bigint | null {
  const m = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  const v = BigInt(m[1]) * 100n + BigInt((m[2] ?? "").padEnd(2, "0"));
  return v > 0n ? v : null;
}
export const fromMinor = (v: bigint) => `${v / 100n}.${String(v % 100n).padStart(2, "0")}`;
/** Fiat per USDC as a 1e6-scaled integer (the only place a market rate's decimal is read). */
export const scaleRate = (rate: number): bigint => BigInt(Math.round(rate * 1e6));
export const rateText = (scaled: bigint) => `${scaled / 1_000_000n}.${String(scaled % 1_000_000n).padStart(6, "0")}`;
/** USDC stroops for a fiat amount, rounded up so the payee is never short. */
export const usdcFor = (minor: bigint, rate: bigint): bigint => (minor * 10n ** 11n + rate - 1n) / rate;
