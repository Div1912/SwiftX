"use client";
// The private cards this browser holds. The list is encrypted with a wallet signature before it is stored; the selected
// card is also kept where the Pay and Business pages read it. Which cards are active is checked against the vault.
import { useCallback, useEffect, useRef, useState } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import deploy from "../../cli/testnet.json";
import type { CardFile } from "../../../sdk/card";
import { vaultIsPinned } from "../../../sdk/delegate";
import { read, server } from "../../../sdk/positions";
import { INCOMING_KEY, decodeCardLink } from "./card-link";
import { getSaved, openCard, putSaved, sealCard } from "./saved";
import { CARD_KEY, localCard, persistCard } from "./zk-card";

export type Kept = CardFile & { kind?: "team" | "agent" };
export type CardState = "active" | "revoked" | "expired" | "outdated" | "checking";
export type Leaves = Record<string, string>;

const v4 = deploy.private;
const listKey = (a: string) => `switch:v4:cards:${a}`;
const leavesKey = (vault: string) => `switch:v4:leaves:${vault}`; // public hashes: a vault's current card set as this browser knows it
export const spentOfCard = (c: Kept) => BigInt(c.state?.spent ?? "0");

export function parseCard(text: string): Kept {
  let c: Kept;
  try { c = JSON.parse(text) as Kept; } catch { throw new Error("That file is not a card file."); }
  if (!c || !c.secret || !c.limit || !c.activeLeaves || !c.viewPublicKey || typeof c.slot !== "number" || !StrKey.isValidContract(c.vaultId)) throw new Error("That file is not a card file.");
  return c;
}

/** Same card twice: keep the newer spend state and the incoming card list. */
function merge(base: Kept[], incoming: Kept[]): Kept[] {
  const out = [...base];
  for (const c of incoming) {
    const i = out.findIndex((x) => x.secret === c.secret);
    if (i < 0) out.push(c);
    else out[i] = { ...(spentOfCard(c) >= spentOfCard(out[i]) ? { ...out[i], ...c } : { ...c, ...out[i] }), activeLeaves: c.activeLeaves };
  }
  return out;
}

export function useCardWallet(address: string, onAdded: (vault: string) => void) {
  const [cards, setCards] = useState<Kept[]>([]);
  const [selected, setSelected] = useState("");
  const [locked, setLocked] = useState(false);
  const [ready, setReady] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const now = useRef<{ cards: Kept[]; selected: string }>({ cards: [], selected: "" });
  const sealed = useRef<{ list?: string; single?: string }>({});
  const single = useRef("");

  const write = useCallback(async (next: Kept[], pick: string) => {
    const sel = next.some((c) => c.secret === pick) ? pick : next[0]?.secret ?? "";
    now.current = { cards: next, selected: sel };
    setCards(next); setSelected(sel);
    if (!address || sealed.current.list || sealed.current.single) return; // never overwrite cards that are still locked
    try {
      const one = next.find((c) => c.secret === sel), json = one ? JSON.stringify(one) : "";
      if (json !== single.current) {
        single.current = json;
        if (one) await persistCard(address, one);
        else { localStorage.removeItem(CARD_KEY); await putSaved(address, "card", ""); }
      }
      const text = JSON.stringify({ cards: next, selected: sel });
      if (!next.length) localStorage.removeItem(listKey(address));
      else localStorage.setItem(listKey(address), address.startsWith("C") ? text : await sealCard(address, text));
      setNote(null);
    } catch { setNote("Your wallet has to sign once to encrypt the cards. Sign it, or they will not be saved."); }
  }, [address]);

  const unlock = useCallback(async () => {
    let list = now.current.cards, pick = now.current.selected;
    const { list: l, single: s } = sealed.current;
    if (l) { const j = JSON.parse(await openCard(address, l)) as { cards: Kept[]; selected: string }; list = merge(j.cards, list); pick ||= j.selected; }
    if (s) { const c = JSON.parse(await openCard(address, s)) as Kept; list = merge([c], list); pick ||= c.secret; }
    sealed.current = {}; setLocked(false);
    await write(list, pick);
  }, [address, write]);

  const add = useCallback(async (card: Kept) => {
    if (card.vaultId !== v4.vault && !(await vaultIsPinned(card.vaultId, v4.wasmHash))) throw new Error("That card's vault does not run SWITCH's card contract.");
    if (sealed.current.list || sealed.current.single) await unlock().catch(() => { throw new Error("Unlock your saved cards first, so the new one can be stored next to them."); });
    await write(merge(now.current.cards, [card]), card.secret);
    onAdded(card.vaultId);
  }, [unlock, write, onAdded]);

  useEffect(() => {
    if (!address) return;
    let live = true;
    setReady(false); setCards([]); setSelected(""); setNote(null);
    now.current = { cards: [], selected: "" }; sealed.current = {}; single.current = "";
    (async () => {
      let list: Kept[] = [], pick = "";
      const raw = localStorage.getItem(listKey(address));
      if (raw?.startsWith("{")) { const j = JSON.parse(raw) as { cards: Kept[]; selected: string }; list = j.cards; pick = j.selected; }
      else if (raw) sealed.current.list = raw;
      let one = localCard() as Kept | null;
      if (!one) {
        const s = await getSaved(address, "card", CARD_KEY).catch(() => null);
        if (s?.startsWith("{")) one = JSON.parse(s) as Kept; else if (s) sealed.current.single = s;
      }
      if (one) { list = merge([one], list); pick ||= one.secret; }
      if (!live) return;
      now.current = { cards: list, selected: pick || list[0]?.secret || "" };
      setCards(list); setSelected(now.current.selected);
      setLocked(!!(sealed.current.list || sealed.current.single)); setReady(true);
      const incoming = sessionStorage.getItem(INCOMING_KEY);
      if (incoming) {
        sessionStorage.removeItem(INCOMING_KEY);
        try { await add(parseCard(decodeCardLink(incoming))); } catch (e) { setNote((e as Error).message); }
      }
    })().catch((e) => live && (setNote((e as Error).message.split("\n")[0]), setReady(true)));
    return () => { live = false; };
  }, [address]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    cards, selected, card: cards.find((c) => c.secret === selected) ?? null, locked, ready, note, setNote, add, unlock,
    select: (secret: string) => write(now.current.cards, secret),
    update: (card: Kept) => write(now.current.cards.map((c) => (c.secret === card.secret ? card : c)), now.current.selected),
    remove: (secret: string) => write(now.current.cards.filter((c) => c.secret !== secret), now.current.selected),
    /** After a sponsor changes a vault's card set, every card of that vault held here gets the new list. */
    setLeaves: (vault: string, leaves: Leaves) => { localStorage.setItem(leavesKey(vault), JSON.stringify(leaves)); return write(now.current.cards.map((c) => (c.vaultId === vault ? { ...c, activeLeaves: leaves } : c)), now.current.selected); },
  };
}
export type CardWallet = ReturnType<typeof useCardWallet>;

/** The wallet as seen from one vault: only that vault's cards, one of them selected. */
export function forVault(w: CardWallet, vault: string): CardWallet {
  const cards = w.cards.filter((c) => c.vaultId === vault);
  const card = cards.find((c) => c.secret === w.selected) ?? cards[0] ?? null;
  return { ...w, cards, card, selected: card?.secret ?? "" };
}

export interface VaultSet { vault: string; ledger: number; leaves: Leaves | null; states: Record<string, CardState> }

/** A vault's card set (if any list known here matches its on-chain root) and what that makes each of its cards. */
export function useVaultSet(vault: string, cards: Kept[], tick: number) {
  const [set, setSet] = useState<VaultSet | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const key = vault + cards.map((c) => c.secret + Object.values(c.activeLeaves).join()).join("|");
  useEffect(() => {
    if (!vault) return;
    let live = true;
    (async () => {
      const [{ activeTreeOf, cardOf }, { ACTIVE_DEPTH, MerkleTree, cardLeaf }] = await Promise.all([import("../../../sdk/card"), import("../../../sdk/zk")]);
      const [root, latest] = await Promise.all([read<bigint>(vault, "get_active_root"), server().getLatestLedger()]);
      const want = BigInt(root.value), saved = JSON.parse(localStorage.getItem(leavesKey(vault)) ?? "null") as Leaves | null;
      const sets = [...(saved ? [saved] : []), ...cards.map((c) => c.activeLeaves)];
      const match = want === 0n || want === new MerkleTree(ACTIVE_DEPTH).root() ? {} : sets.find((l) => activeTreeOf({ activeLeaves: l } as CardFile).root() === want) ?? null;
      if (match) localStorage.setItem(leavesKey(vault), JSON.stringify(match));
      const states = Object.fromEntries(cards.map((c): [string, CardState] => [c.secret,
        latest.sequence > c.expiryLedger ? "expired" : !match ? "outdated" : match[c.slot] && BigInt(match[c.slot]) === cardLeaf(cardOf(c)) ? "active" : "revoked"]));
      if (live) { setSet({ vault, ledger: latest.sequence, leaves: match, states }); setErr(null); }
    })().catch((e) => live && setErr((e as Error).message.split("\n")[0]));
    return () => { live = false; };
  }, [key, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  return { set: set?.vault === vault ? set : null, err };
}
