"use client";
// V4 private cards: create a card vault, issue and hold cards, spend with one (directly or as an x402 agent), and read
// the encrypted statement. One vault is on screen at a time.
import { useEffect, useState } from "react";
import { useApp } from "../../../lib/app-context";
import { useCardVaults, useSponsor } from "../../../lib/card-vaults";
import { forVault, useCardWallet, useVaultSet } from "../../../lib/card-wallet";
import { PageHead, Pills } from "../../../lib/ui";
import { Cards } from "./Cards";
import { Spend } from "./Spend";
import { Statements } from "./Statements";

const TABS = ["Cards", "Spend & Agent", "Statements"];

export default function Private() {
  const { address } = useApp();
  const vaults = useCardVaults(address);
  const all = useCardWallet(address, vaults.choose);
  const wallet = forVault(all, vaults.vault);
  const sponsor = useSponsor(vaults.vault);
  const [tick, setTick] = useState(0);
  const vault = useVaultSet(vaults.vault, wallet.cards, tick);
  const [tab, setTab] = useState(0);
  const [seen, setSeen] = useState([0]); // a tab stays mounted once opened, so a running payment is never lost
  const go = (i: number) => { setTab(i); setSeen((s) => (s.includes(i) ? s : [...s, i])); };
  const changed = () => setTick((t) => t + 1);
  const { remember } = vaults;
  useEffect(() => { remember(all.cards.map((c) => c.vaultId)); }, [all.cards, remember]);
  const owner = !!sponsor && sponsor === address;

  return (
    <div className="private-page">
      <PageHead title="Private cards" sub="Cards that spend company credit with a zero-knowledge proof, so limits and balances stay private. Testnet, unaudited." right={<span className="badge ok">0 XLM Gasless</span>} />
      <div className="fit-tabs"><Pills tabs={TABS} tab={tab} onTab={go} /></div>
      {wallet.note && <div className="alert alert-warn" role="alert">{wallet.note}</div>}
      {vault.err && <div className="alert alert-bad">Could not read the vault: {vault.err}</div>}
      {seen.map((i) => (
        <div key={i + vaults.vault} hidden={tab !== i}>
          {i === 0 && <Cards vaults={vaults} sponsor={sponsor} wallet={wallet} set={vault.set} tick={tick} onChanged={changed} onSpend={() => go(1)} />}
          {i === 1 && <Spend owner={owner} wallet={wallet} set={vault.set} onChanged={changed} onIssue={() => go(0)} />}
          {i === 2 && vaults.vault && <Statements vault={vaults.vault} expected={wallet.cards[0]?.viewPublicKey} />}
        </div>
      ))}
    </div>
  );
}
