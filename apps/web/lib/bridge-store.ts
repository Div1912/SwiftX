// Transfers still in flight, kept in this browser so one can be picked up after a reload. A finished one is removed:
// history is read from Stellar. A burn hash is all that is needed, so a lost entry can be tracked again by pasting it.
import type { EvmKey } from "./evm";

export interface Transfer {
  burnTx: string; direction: "in" | "out"; chain: EvmKey; at: number;
  amount?: string; recipient?: string; forward?: boolean; mintTx?: string;
}
const key = (owner: string) => `switch:v6:bridge:${owner}`;
export const loadTransfers = (owner: string): Transfer[] => { try { const v = JSON.parse(localStorage.getItem(key(owner)) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
export function saveTransfer(owner: string, t: Transfer): Transfer[] {
  const others = loadTransfers(owner).filter((x) => x.burnTx !== t.burnTx);
  const list = (t.mintTx ? others : [t, ...others]).sort((a, b) => b.at - a.at).slice(0, 20);
  localStorage.setItem(key(owner), JSON.stringify(list));
  return list;
}
