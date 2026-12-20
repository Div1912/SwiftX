"use client";
// Business treasury: the company's vaults, the people and cards spending from them, vendor invoices and the statement.
import { useCallback, useState } from "react";
import { useApp } from "../../../lib/app-context";
import { PageHead, Pills } from "../../../lib/ui";
import { useBusiness } from "./model";
import { Treasury } from "./Treasury";
import { Team } from "./Team";
import { Vendors } from "./Vendors";
import { Statements } from "./Statements";

export default function BusinessPage() {
  const { address } = useApp();
  const biz = useBusiness(address);
  const [tab, setTab] = useState(0);
  const [tick, setTick] = useState(0);
  const changed = useCallback(() => setTick((t) => t + 1), []);
  return (
    <>
      <PageHead title="Business treasury" sub="Company credit on Blend: salary streams, private cards, vendor invoices and one statement. Testnet, unaudited." />
      {biz.loading ? <section className="card"><div className="empty">Looking for your vaults…</div></section> : (
        <div className="stack">
          <Treasury vaults={biz.vaults} tick={tick} />
          <Pills tabs={["Team & payroll", "Vendors & invoices", "Statement"]} tab={tab} onTab={setTab} />
          {tab === 0 && <Team address={address} biz={biz} onChange={changed} />}
          {tab === 1 && <Vendors address={address} biz={biz} />}
          {tab === 2 && <Statements address={address} biz={biz} />}
        </div>
      )}
    </>
  );
}
