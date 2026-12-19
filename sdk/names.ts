// Universal IDs ("name@switch") from the SwitchNames contract, and the search that turns one typed word into a payee.
import { nativeToScVal, type xdr } from "@stellar/stellar-sdk";
import { addr, read } from "./positions";

export interface Named { name: string; owner: string; label: string }
export const ID_SUFFIX = "@switch";
export const NAME_ERRORS: Record<number, string> = {
  1: "An ID is 3 to 20 characters: a-z, 0-9, dot or underscore, starting with a letter.",
  2: "The display name must be 1 to 40 characters.",
  3: "That ID is already taken.",
  4: "This wallet already has an ID.",
};

export const cleanName = (s: string) => s.trim().toLowerCase().replace(/@switch$/, "").replace(/^@/, "");
export const validName = (n: string) => /^[a-z][a-z0-9._]{2,19}$/.test(n);
export const validLabel = (l: string) => { const n = new TextEncoder().encode(l.trim()).length; return n >= 1 && n <= 40; };
export const claimArgs = (owner: string, name: string, label: string): xdr.ScVal[] =>
  [addr(owner), nativeToScVal(name, { type: "string" }), nativeToScVal(label.trim(), { type: "string" })];

export async function resolveName(contract: string, name: string): Promise<Named | null> {
  const n = cleanName(name);
  if (!validName(n)) return null;
  return (await read<Named | null | undefined>(contract, "resolve", nativeToScVal(n, { type: "string" }))).value ?? null;
}
export async function nameOf(contract: string, owner: string): Promise<Named | null> {
  return (await read<Named | null | undefined>(contract, "name_of", addr(owner))).value ?? null;
}
/** Every claimed ID, read straight from the contract in pages (no server or database in between). */
export async function listNames(contract: string): Promise<Named[]> {
  const total = Number((await read<number>(contract, "count")).value);
  const pages = Array.from({ length: Math.ceil(total / 25) }, (_, i) =>
    read<Named[]>(contract, "list", nativeToScVal(i * 25, { type: "u32" }), nativeToScVal(25, { type: "u32" })).then((r) => r.value));
  return (await Promise.all(pages)).flat();
}

export interface Match extends Named { score: number; paidBefore: boolean; typo: boolean }

/** True when `a` and `b` differ by at most one insert, delete, replace or swap of neighbours. */
function oneEditApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/**
 * Rank payees for what was typed: the exact ID first, then ID or name prefixes, then substrings, then one-typo matches.
 * People paid before are ranked higher, so a look-alike display name does not outrank someone you know.
 * `recent` holds owner addresses, most recent first.
 */
export function searchPayees(query: string, names: Named[], recent: string[] = [], self?: string, limit = 6): Match[] {
  const q = cleanName(query);
  const out: Match[] = [];
  for (const n of names) {
    if (n.owner === self) continue;
    const label = n.label.toLowerCase(), words = label.split(/\s+/);
    const seen = recent.indexOf(n.owner);
    let score = 0, typo = false;
    if (!q) score = seen >= 0 ? 10 : 0;
    else if (n.name === q) score = 200;
    else if (n.name.startsWith(q)) score = 80;
    else if (label.startsWith(q) || words.some((w) => w.startsWith(q))) score = 70;
    else if (q.length >= 2 && (n.name.includes(q) || label.includes(q))) score = 50;
    else if (q.length >= 4 && [n.name, ...words].some((w) => oneEditApart(q, w) || oneEditApart(q, w.slice(0, q.length)))) { score = 30; typo = true; }
    if (!score) continue;
    if (seen >= 0) score += 40 - Math.min(seen, 20);
    out.push({ ...n, score, paidBefore: seen >= 0, typo });
  }
  return out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, limit);
}
