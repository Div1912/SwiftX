// A card can travel as a link: the file sits in the URL fragment, which browsers never send to a server.
export const INCOMING_KEY = "switch:v4:incoming";

const enc = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const decodeCardLink = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));
export const cardShareLink = (card: object) => `${window.location.origin}/app/private#card=${enc(JSON.stringify(card))}`;

/** Runs as soon as the app loads, before the login guard can redirect and lose the fragment. */
export function keepCardLink() {
  if (typeof window === "undefined" || !window.location.hash.startsWith("#card=")) return;
  sessionStorage.setItem(INCOMING_KEY, window.location.hash.slice(6));
  history.replaceState(null, "", window.location.pathname + window.location.search);
}
