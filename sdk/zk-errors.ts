// PrivateCreditVault contract error codes (contracts/private-credit-vault/src/lib.rs). No heavy imports: the relayer uses this too.
export const ZK_ERRORS: Record<number, { name: string; message: string }> = {
  1: { name: "InvalidProof", message: "the proof does not verify for these public inputs" },
  2: { name: "StaleActiveRoot", message: "the card set changed since the proof was made (a card was added, changed or revoked)" },
  3: { name: "UnknownStateRoot", message: "the spend state root is not among the vault's last 32 roots; build the proof again" },
  4: { name: "NullifierSpent", message: "this card state was already spent" },
  5: { name: "Expired", message: "past tx_expiry or the proof's min_ledger_bound" },
  6: { name: "TreeFull", message: "the spend state tree is full" },
  7: { name: "BadRecipient", message: "the recipient is not the one the proof was made for, or is not allowed" },
  8: { name: "BadOracle", message: "an oracle price is missing, stale, zero or in the future" },
  9: { name: "OracleDeviation", message: "the pool oracle disagrees with the reference oracle" },
  10: { name: "StressHf", message: "after a price drop the vault's health factor would be below its floor" },
  11: { name: "DebtTooHigh", message: "the vault's debt would exceed the signed maximum" },
  12: { name: "Reconcile", message: "recipient, vault or collateral balances did not reconcile" },
  13: { name: "NonCanonicalInput", message: "a public input is not below the BLS12-381 scalar order" },
  14: { name: "BadAmount", message: "the amount must be positive" },
  15: { name: "BadConfig", message: "the vault configuration is invalid" },
  16: { name: "ContextMismatch", message: "memo, max_final_debt, vault or network differ from what the proof was made for" },
};

export interface ZkError { code: number | null; name: string; message: string }

/** Name a vault error from a simulation or diagnostic string such as "HostError: Error(Contract, #4)". */
export function decodeZkError(raw: string): ZkError {
  const code = Number(raw.match(/Error\(Contract, #(\d+)\)/)?.[1] ?? NaN);
  const known = ZK_ERRORS[code];
  if (known) return { code, ...known };
  if (/Error\(Crypto,/.test(raw)) return { code: null, name: "MalformedProof", message: "a proof point is not a valid BLS12-381 point" };
  return { code: null, name: "SimulationFailed", message: raw.split("\n")[0].slice(0, 200) };
}
