// Shared by the browser and /api/profile: what a profile holds and how it is checked. Both sides run the same check.

export const GOALS = [
  { id: "send", label: "Send money to people" },
  { id: "borrow", label: "Borrow against my XLM" },
  { id: "cards", label: "Spend with a credit line" },
  { id: "business", label: "Pay vendors or staff" },
  { id: "explore", label: "Just exploring" },
] as const;
export const EXPERIENCE = [
  { id: "new", label: "New to crypto" },
  { id: "some", label: "I have used a wallet" },
  { id: "pro", label: "I use DeFi often" },
] as const;
export const COUNTRIES = [
  "India", "United States", "United Kingdom", "Canada", "Australia", "Germany", "France", "Netherlands", "Spain", "Italy",
  "Brazil", "Mexico", "Argentina", "Colombia", "Nigeria", "Kenya", "South Africa", "Ghana", "United Arab Emirates", "Saudi Arabia",
  "Turkey", "Pakistan", "Bangladesh", "Sri Lanka", "Nepal", "Singapore", "Indonesia", "Philippines", "Vietnam", "Japan", "South Korea", "Other",
] as const;

export type Goal = (typeof GOALS)[number]["id"];
export type Experience = (typeof EXPERIENCE)[number]["id"];
export interface Profile {
  displayName: string;
  email: string; // "" when not given
  country: string; // "" when not given
  goals: Goal[];
  experience: Experience | ""; // "" when not given
  updatedAt?: string; // set by the server
}
export const EMPTY_PROFILE: Profile = { displayName: "", email: "", country: "", goals: [], experience: "" };

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

/** A clean copy of `raw`, or the first problem in words a person can act on. */
export function checkProfile(raw: unknown): { ok: true; profile: Profile } | { ok: false; error: string } {
  const r = (raw ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const displayName = str(r.displayName).replace(/\s+/g, " ");
  const email = str(r.email).toLowerCase();
  const country = str(r.country);
  const experience = str(r.experience);
  const goals = Array.isArray(r.goals) ? [...new Set(r.goals.filter((g): g is string => typeof g === "string"))] : [];
  if (displayName.length < 2 || displayName.length > 40) return { ok: false, error: "Your name needs 2 to 40 characters." };
  if (/[<>]/.test(displayName)) return { ok: false, error: "Your name cannot contain < or >." };
  if (email && (email.length > 254 || !EMAIL.test(email))) return { ok: false, error: "That email address does not look right." };
  if (country && !(COUNTRIES as readonly string[]).includes(country)) return { ok: false, error: "Pick a country from the list." };
  if (experience && !EXPERIENCE.some((e) => e.id === experience)) return { ok: false, error: "Pick how much you have used crypto." };
  if (goals.some((g) => !GOALS.some((x) => x.id === g))) return { ok: false, error: "Pick what you want to do from the list." };
  return { ok: true, profile: { displayName, email, country, goals: goals as Goal[], experience: experience as Experience | "" } };
}

/** Initials for an avatar: "Rahul Sharma" -> "RS". */
export const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "?";
