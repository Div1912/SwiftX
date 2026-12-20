"use client";
// Profile and settings: who this wallet is (ID, profile from the database), app settings, and deleting the profile.
import Link from "next/link";
import { useEffect, useState } from "react";
import { NET } from "../../../../../sdk/positions";
import { ID_SUFFIX } from "../../../../../sdk/names";
import { useApp } from "../../../lib/app-context";
import { clearSession, friendly } from "../../../lib/passkey";
import { ProfileForm } from "../../../lib/ProfileForm";
import { cachedProfile, deleteProfile, loadProfile, saveProfile } from "../../../lib/profile";
import { EMPTY_PROFILE, EXPERIENCE, GOALS, initials, type Profile } from "../../../lib/profile-shape";
import { ThemeToggle } from "../../../lib/ThemeToggle";
import { PageHead, Skel } from "../../../lib/ui";

type View = "loading" | "signin" | "show" | "edit";

export default function ProfilePage() {
  const { address, me } = useApp();
  const passkey = address.startsWith("C");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [view, setView] = useState<View>("loading");
  const [dbOff, setDbOff] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (!address) return;
    let live = true;
    const local = cachedProfile(address);
    setProfile(local);
    loadProfile(address).then((r) => {
      if (!live) return;
      if (r.state === "signin") { setView(local ? "show" : "signin"); return; }
      setDbOff(!r.enabled); setProfile(r.profile); setView(r.profile ? "show" : "edit");
    }).catch((e) => { if (live) { setError(friendly(e)); setView(local ? "show" : "edit"); } });
    return () => { live = false; };
  }, [address]);

  async function work(label: string, fn: () => Promise<void>) {
    setBusy(label); setError(null); setNote(null);
    try { await fn(); } catch (e) { setError(friendly(e)); } finally { setBusy(null); }
  }
  const confirmWord = passkey ? "Confirm with your passkey…" : "Sign the message in Varial…";
  const signInAndLoad = () => work(confirmWord, async () => {
    const r = await loadProfile(address, true);
    if (r.state === "ok") { setDbOff(!r.enabled); setProfile(r.profile); setView(r.profile ? "show" : "edit"); }
  });
  const save = (p: Profile) => work(confirmWord, async () => {
    const r = await saveProfile(address, p);
    setProfile(r.profile); setDbOff(r.where === "device"); setView("show");
    setNote(r.where === "device" ? "Saved on this device. The server database is not set up yet." : "Profile saved.");
  });
  const remove = () => {
    if (!window.confirm("Delete your saved profile? Your wallet, your ID and everything on chain stay as they are.")) return;
    work(confirmWord, async () => { await deleteProfile(address); setProfile(null); setView("edit"); setNote("Your profile was deleted."); });
  };
  const copy = (what: string, text: string) => navigator.clipboard?.writeText(text).then(() => { setCopied(what); setTimeout(() => setCopied(null), 1500); }).catch(() => {});

  const name = profile?.displayName || me?.label || "";
  const label = (list: readonly { id: string; label: string }[], id: string) => list.find((x) => x.id === id)?.label ?? id;
  const explorer = `${NET.explorer.replace(/tx\/$/, "")}${passkey ? "contract" : "account"}/${address}`;

  return (
    <div className="prof">
      <PageHead title="Profile" sub="Your account, what you told us about yourself, and app settings." />

      <section className="card prof-id">
        <span className="prof-av" aria-hidden="true">{name ? initials(name) : "?"}</span>
        <div className="prof-who">
          <h2>{name || "No name yet"}</h2>
          {me ? <button type="button" className="prof-tag" onClick={() => copy("id", `${me.name}${ID_SUFFIX}`)} title="Copy your SWITCH ID">{me.name}<i>{ID_SUFFIX}</i><span>{copied === "id" ? "Copied" : "Copy"}</span></button>
            : <Link href="/login" className="prof-tag">Claim your SWITCH ID</Link>}
          <span className="muted prof-kind">{passkey ? "Passkey wallet" : "Varial wallet"} · Stellar Testnet</span>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>About you</h2>
          {view === "show" && profile && <button className="btn btn-ghost btn-sm" onClick={() => { setView("edit"); setNote(null); }} disabled={!!busy}>Edit</button>}
        </div>
        {view === "loading" && <div className="skel-box"><Skel h={16} /><Skel h={16} w="70%" /><Skel h={16} w="50%" /></div>}
        {view === "signin" && (
          <div className="empty-state">
            <b>Your profile is saved on the server</b>
            <p>To open it on this device, confirm it is you with your {passkey ? "passkey" : "wallet"}. This does not send any transaction.</p>
            <button className="btn btn-primary btn-sm" onClick={signInAndLoad} disabled={!!busy}>Open my profile</button>
          </div>
        )}
        {view === "show" && profile && (
          <dl className="prof-list">
            <div><dt>Name</dt><dd>{profile.displayName}</dd></div>
            <div><dt>Email</dt><dd>{profile.email || <span className="muted">Not given</span>}</dd></div>
            <div><dt>Country</dt><dd>{profile.country || <span className="muted">Not given</span>}</dd></div>
            <div><dt>Wants to</dt><dd>{profile.goals.length ? <span className="chips">{profile.goals.map((g) => <span key={g} className="chip">{label(GOALS, g)}</span>)}</span> : <span className="muted">Not given</span>}</dd></div>
            <div><dt>Experience</dt><dd>{profile.experience ? label(EXPERIENCE, profile.experience) : <span className="muted">Not given</span>}</dd></div>
            {profile.updatedAt && <div><dt>Last saved</dt><dd className="muted">{new Date(profile.updatedAt).toLocaleString()}{dbOff ? " · this device only" : ""}</dd></div>}
          </dl>
        )}
        {view === "edit" && (
          <ProfileForm key={profile?.updatedAt ?? "new"} initial={profile ?? { ...EMPTY_PROFILE, displayName: me?.label ?? "" }} busy={!!busy} submitLabel={busy ? "Saving…" : "Save profile"} onSubmit={save}>
            {profile && <button type="button" className="btn btn-ghost wide" onClick={() => setView("show")} disabled={!!busy}>Cancel</button>}
            {!profile && <p className="muted ids-none">Only your name is required. Your profile is private and stored on the SWITCH server, not on chain.</p>}
          </ProfileForm>
        )}
        {busy && <p className="muted prof-busy" role="status">{busy}</p>}
        {note && <div className="alert alert-ok">{note}</div>}
        {error && <div className="alert alert-bad">{error}</div>}
      </section>

      <section className="card">
        <div className="card-head"><h2>Settings</h2></div>
        <div className="prof-set">
          <div><span><b>Appearance</b><small>Light or dark theme for this device.</small></span><ThemeToggle /></div>
          <div><span><b>Wallet address</b><small className="mono">{address.slice(0, 8)}…{address.slice(-8)}</small></span>
            <span className="prof-btns"><button className="btn btn-ghost btn-sm" onClick={() => copy("addr", address)}>{copied === "addr" ? "Copied" : "Copy"}</button><a className="btn btn-ghost btn-sm" href={explorer} target="_blank" rel="noreferrer">Explorer ↗</a></span></div>
          <div><span><b>Network</b><small>Stellar Testnet. Nothing here has real value.</small></span><span className="badge ok">Testnet</span></div>
          <div><span><b>Sign out</b><small>{passkey ? "Your passkey stays on this device for next time." : "Varial stays connected in the browser extension."}</small></span><Link href="/login?choose=1" onClick={clearSession} className="btn btn-ghost btn-sm">Log out</Link></div>
          {profile && !dbOff && <div><span><b>Delete profile</b><small>Removes your profile from the server. Your wallet and ID stay.</small></span><button className="btn btn-danger btn-sm" onClick={remove} disabled={!!busy}>Delete</button></div>}
        </div>
      </section>
    </div>
  );
}
