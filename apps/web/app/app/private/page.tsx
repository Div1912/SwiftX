"use client";
// V4 private cards: the Working-Capital Agent demo (proof built in this browser) and the sponsor's encrypted statement.
import { useState } from "react";
import { PageHead, Pills } from "../../../lib/ui";
import { AgentDemo } from "./AgentDemo";
import { SponsorStatement } from "./SponsorStatement";

export default function Private() {
  const [tab, setTab] = useState(0);
  return (
    <>
      <PageHead title="Private cards (V4)" sub="Spend from a credit vault with a zero-knowledge proof. Testnet, unaudited." />
      <Pills tabs={["Agent demo", "Statement"]} tab={tab} onTab={setTab} />
      {tab === 0 ? <AgentDemo /> : <SponsorStatement />}
    </>
  );
}
