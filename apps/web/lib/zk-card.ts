"use client";
// Where the private card file lives in the browser: a plain copy only until the encrypted one is in the database.
import type { CardFile } from "../../../sdk/card";
import { putSaved, sealCard } from "./saved";

export const CARD_KEY = "switch:v4:card";
export const localCard = (): CardFile | null => { try { return JSON.parse(localStorage.getItem(CARD_KEY) ?? "null"); } catch { return null; } };

/** Throws when the wallet refused to encrypt it: the card then stays in this browser. */
export async function persistCard(address: string, c: CardFile) {
  localStorage.setItem(CARD_KEY, JSON.stringify(c));
  if (address.startsWith("C")) return; // a passkey wallet cannot encrypt it, so it stays here
  if (await putSaved(address, "card", await sealCard(address, JSON.stringify(c)))) localStorage.removeItem(CARD_KEY);
}
