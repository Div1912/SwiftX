"use client";
// The profile questions, used in onboarding (on the same screen as the ID) and on the profile page. They only collect
// and check; the caller saves.
import { useState, type FormEvent, type ReactNode } from "react";
import { COUNTRIES, EXPERIENCE, GOALS, checkProfile, type Goal, type Profile } from "./profile-shape";

/** The questions themselves, controlled. `withName: false` when the name is asked elsewhere on the screen. */
export function ProfileFields({ value: p, onChange, withName = true }: { value: Profile; onChange: (p: Profile) => void; withName?: boolean }) {
  const set = <K extends keyof Profile>(k: K, v: Profile[K]) => onChange({ ...p, [k]: v });
  const toggle = (g: Goal) => set("goals", p.goals.includes(g) ? p.goals.filter((x) => x !== g) : [...p.goals, g]);
  return (
    <>
      {withName && (
        <label className="field">
          <span className="field-l">Your name</span>
          <span className="field-in"><input value={p.displayName} maxLength={40} autoComplete="name" placeholder="Rahul Sharma" onChange={(e) => set("displayName", e.target.value)} /></span>
        </label>
      )}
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
    </>
  );
}

/** The questions as a form of their own, with a save button. */
export function ProfileForm({ initial, busy, submitLabel, onSubmit, children }: {
  initial: Profile; busy: boolean; submitLabel: string; onSubmit: (p: Profile) => void; children?: ReactNode;
}) {
  const [p, setP] = useState<Profile>(initial);
  const [error, setError] = useState<string | null>(null);
  function submit(e: FormEvent) {
    e.preventDefault();
    const c = checkProfile(p);
    if (!c.ok) { setError(c.error); return; }
    onSubmit(c.profile);
  }
  return (
    <form className="pf" onSubmit={submit} noValidate>
      <ProfileFields value={p} onChange={(v) => { setP(v); setError(null); }} />
      {error && <div className="alert alert-bad">{error}</div>}
      <button className="btn btn-primary wide" disabled={busy}>{submitLabel}</button>
      {children}
    </form>
  );
}
