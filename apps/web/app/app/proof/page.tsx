"use client";
import { PageHead } from "../../../lib/ui";
import { ProofContent } from "../../proof/ProofContent";

/** In-app Testnet proof view so navigating to Proof keeps the sidebar shell intact. */
export default function AppProof() {
  return (
    <>
      <PageHead title="Testnet proof" sub="Real Stellar Testnet transactions, for what works and for what must fail. Open any hash on Stellar Expert." />
      <ProofContent />
    </>
  );
}
