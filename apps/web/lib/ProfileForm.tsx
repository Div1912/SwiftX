"use client";
// The profile questions, used in onboarding and on the profile page. It only collects and checks; the caller saves.
import { useState, type FormEvent, type ReactNode } from "react";
import { COUNTRIES, EXPERIENCE, GOALS, checkProfile, type Goal, type Profile } from "./profile-shape";

export function ProfileForm({ initial, busy, submitLabel, onSubmit, children }: {
  initial: Profile; busy: boolean; submitLabel: string; onSubmit: (p: Profile) => void; children?: ReactNode;
}) {
  const [p, setP] = useState<Profile>(initial);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof Profile>(k: K, v: Profile[K]) => { setP((x) => ({ ...x, [k]: v })); setError(null); };
  const toggle = (g: Goal) => set("goals", p.goals.includes(g) ? p.goals.filter((x) => x !== g) : [...p.goals, g]);
  function submit(e: FormEvent) {
    e.preventDefault();
    const c = checkProfile(p);
    if (!c.ok) { setError(c.error); return; }
    onSubmit(c.profile);
  }
  return (
    <form className="pf" onSubmit={submit} noValidate>
      <label className="field">
        <span className="field-l">Your name</span>
        <span className="field-in"><input value={p.displayName} maxLength={40} autoComplete="name" placeholder="Rahul Sharma" onChange={(e) => set("displayName", e.target.value)} /></span>
      </label>
      <label className="field">
        <span className="field-l">Email <span className="field-max">optional</span></span>
        <span className="field-in"><input type="email" value={p.email} maxLength={254} autoComplete="email" inputMode="email" placeholder="you@example.com" onChange={(e) => set("email", e.target.value)} /></span>
        <span className="field-h">Only for messages about your account. It is never shown to other people.</span>
      </label>
      <label className="field">
        <span className="field-l">Country <span className="field-max">optional</span></span>
        <span className="field-in">
          <select value={p.country} onChange={(e) => set("country", e.target.value)}>
            <option value="">Choose a country</option>
            {COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </span>
      </label>
      <fieldset className="pf-set">
        <legend className="field-l">What do you want to do with SWITCH?</legend>
        <div className="chips pf-chips">
          {GOALS.map((g) => <button key={g.id} type="button" className={`chip${p.goals.includes(g.id) ? " on" : ""}`} aria-pressed={p.goals.includes(g.id)} onClick={() => toggle(g.id)}>{g.label}</button>)}
        </div>
      </fieldset>
      <fieldset className="pf-set">
        <legend className="field-l">How much have you used crypto?</legend>
        <div className="chips pf-chips" role="radiogroup">
          {EXPERIENCE.map((x) => <button key={x.id} type="button" role="radio" aria-checked={p.experience === x.id} className={`chip${p.experience === x.id ? " on" : ""}`} onClick={() => set("experience", p.experience === x.id ? "" : x.id)}>{x.label}</button>)}
        </div>
      </fieldset>
      {error && <div className="alert alert-bad">{error}</div>}
      <button className="btn btn-primary wide" disabled={busy}>{submitLabel}</button>
      {children}
    </form>
  );
}
