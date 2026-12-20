"use client";
// Pick a card file from disk. Nothing is uploaded to a server: the file is read in this tab.
import { useRef } from "react";
import { parseCard, type CardWallet } from "../../../lib/card-wallet";

export function Upload({ wallet, className }: { wallet: CardWallet; className: string }) {
  const input = useRef<HTMLInputElement>(null);
  async function pick(file?: File) {
    if (!file) return;
    try { await wallet.add(parseCard(await file.text())); wallet.setNote(null); }
    catch (e) { wallet.setNote((e as Error).message); }
    if (input.current) input.current.value = "";
  }
  return (
    <>
      <button className={className} onClick={() => input.current?.click()}>Upload Card File</button>
      <input ref={input} type="file" accept=".json,application/json" hidden aria-label="Card file" onChange={(e) => pick(e.target.files?.[0])} />
    </>
  );
}
