"use client";
// Onboarding: 1. choose how to sign in (passkey smart wallet or Varial), 2. claim a universal ID and answer a short
// profile on the same screen, 3. done. Step 2 is one passkey confirmation: it signs the claim, and the server signs the
// wallet in from that accepted claim, so saving the profile asks nothing more. A returning wallet with an ID but no
// profile on this device sees the profile questions alone.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type PointerEvent } from "react";
import { setContractWallet, executeCall } from "../../../../sdk/tx";
import { ID_SUFFIX, NAME_ERRORS, claimArgs, nameOf, type Named } from "../../../../sdk/names";
import { ThemeToggle } from "../../lib/ThemeToggle";
import { ClaimId, NAMES } from "../../lib/ids";
import { clearSession, createPasskeyWallet, friendly, loadSession, passkeyWallet, signInPasskey, type PasskeySession } from "../../lib/passkey";
import { connect, currentAddress, short, varialInstallUrl, varialSigner } from "../../lib/wallet";
import { NameStage } from "./NameStage";
import { ProfileFields, ProfileForm } from "../../lib/ProfileForm";
import { EMPTY_PROFILE, checkProfile, type Profile } from "../../lib/profile-shape";
import { cachedProfile, loadProfile, saveProfile } from "../../lib/profile";
import "./onboarding.css";

type Account = { kind: "varial"; address: string } | { kind: "passkey"; address: string; session: PasskeySession };
const asPasskey = (s: PasskeySession): Account => ({ kind: "passkey", address: s.contractId, session: s });
const HORIZON = "https://horizon-testnet.stellar.org";

const ICONS = {
  device: "M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 10v1M15 10v1M12 10v3h-1M9.5 15.5c1.5 1 3.5 1 5 0",
  phone: "M8 3h8a1.5 1.5 0 0 1 1.5 1.5v15A1.5 1.5 0 0 1 16 21H8a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 8 3zM11 18h2",
  wallet: "M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3M4 7.5V17a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1H6.5A2.5 2.5 0 0 1 4 7.5zM16 13.5h.01",
};
/** The button leans towards the mouse and a soft light follows it. */
function tilt(e: PointerEvent<HTMLButtonElement>) {
  if (e.pointerType !== "mouse") return;
  const r = e.currentTarget.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height, s = e.currentTarget.style;
  s.setProperty("--rx", `${(0.5 - y) * 10}deg`); s.setProperty("--ry", `${(x - 0.5) * 7}deg`);
  s.setProperty("--mx", `${x * 100}%`); s.setProperty("--my", `${y * 100}%`);
}
function rest(e: PointerEvent<HTMLButtonElement>) { e.currentTarget.style.removeProperty("--rx"); e.currentTarget.style.removeProperty("--ry"); }
function Choice({ icon, title, sub, onClick, disabled }: { icon: keyof typeof ICONS; title: string; sub: string; onClick: () => void; disabled: boolean }) {
  return (
    <button type="button" className="ob-choice" onClick={onClick} disabled={disabled} onPointerMove={tilt} onPointerLeave={rest}>
      <span className={`ob-ico ob-ico-${icon}`}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[icon]} pathLength={1} /></svg></span>
      <span className="ob-choice-t"><b>{title}</b><span>{sub}</span></span>
      <span className="ob-arrow" aria-hidden="true">→</span>
    </button>
  );
}

export default function Onboarding() {
  const router = useRouter();
  const [stage, setStage] = useState<"loading" | "start" | "id" | "profile" | "done">("loading");
  const [account, setAccount] = useState<Account | null>(null);
  const [mine, setMine] = useState<Named | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needVarial, setNeedVarial] = useState(false);
  const [unfunded, setUnfunded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [returning, setReturning] = useState(false); // had an ID already: after the profile, straight to the app
  const [profile, setProfile] = useState<Profile | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [draft, setDraft] = useState<Profile>(EMPTY_PROFILE); // the profile answers on the ID screen

  /** After sign-in: a wallet with an ID and a profile goes straight to the app; otherwise ask for what is missing. */
  async function enter(a: Account) {
    setAccount(a);
    const rec = await nameOf(NAMES, a.address);
    if (rec) {
      if (cachedProfile(a.address)) { router.replace("/app"); return; }
      // Signed in on this device before? Then the database answers without asking the wallet again.
      const got = await loadProfile(a.address).catch(() => null);
      if (got?.state === "ok" && got.profile) { router.replace("/app"); return; }
      setMine(rec); setReturning(true); setStage("profile"); return;
    }
    if (a.kind === "varial") setUnfunded((await fetch(`${HORIZON}/accounts/${a.address}`, { cache: "no-store" })).status === 404);
    setStage("id");
  }

  async function guard(label: string, work: () => Promise<void>) {
    setBusy(label); setError(null); setNeedVarial(false);
    try { await work(); } catch (e) { setError(friendly(e, NAME_ERRORS)); } finally { setBusy(null); }
  }

  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("choose")) { setStage("start"); return; }
    (async () => {
      const s = loadSession();
      if (s) return enter(asPasskey(s));
      const v = await currentAddress();
      if (v) return enter({ kind: "varial", address: v });
      setStage("start");
    })().catch((e) => { setError(friendly(e)); setStage("start"); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const newPasskey = (where: "device" | "phone") => guard("Preparing…", async () => {
    const s = await createPasskeyWallet(`SWITCH wallet, ${new Date().toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`, where, setBusy);
    await enter(asPasskey(s));
  });
  const existingPasskey = () => guard("Waiting for your passkey…", async () => enter(asPasskey(await signInPasskey())));
  const varial = () => guard("Waiting for Varial…", async () => {
    const r = await connect();
    if ("address" in r) { clearSession(); await enter({ kind: "varial", address: r.address }); }
    else { setNeedVarial(r.kind === "missing"); setError(r.error); }
  });
  const fund = () => guard("Asking friendbot…", async () => {
    const r = await fetch(`https://friendbot.stellar.org?addr=${account!.address}`);
    if (!r.ok) throw new Error("Friendbot could not fund this wallet right now.");
    setUnfunded(false);
  });
  const claim = (name: string, label: string) => {
    const checked = checkProfile({ ...draft, displayName: label }); // check the answers before anything is signed
    if (!checked.ok) { setError(checked.error); return; }
    return guard(account!.kind === "passkey" ? "Confirm with your passkey…" : "Confirm in Varial…", async () => {
      const a = account!;
      if (a.kind === "passkey") setContractWallet(passkeyWallet(a.session)); // then the passkey signs instead of Varial
      const r = await executeCall(NAMES, "claim", claimArgs(a.address, name, label), a.address, varialSigner, undefined, undefined, undefined, NAME_ERRORS);
      if (r.status !== "confirmed") throw new Error(r.error ?? "The claim did not go through. Nothing changed.");
      setMine({ name, label, owner: a.address });
      setBusy("Saving your profile…");
      try {
        const saved = await saveProfile(a.address, checked.profile);
        setProfile(saved.profile);
        if (saved.where === "device") setSavedNote("Your profile is saved on this device. The server database is not set up yet.");
      } catch { setSavedNote("Your ID is ready, but your profile did not save. You can add it any time in Profile."); }
      setStage("done");
    });
  };

  const saveMine = (p: Profile) => guard(account!.kind === "passkey" ? "Confirm with your passkey to save…" : "Sign the message in Varial to save…", async () => {
    const r = await saveProfile(account!.address, p, true);
    setProfile(r.profile);
    setSavedNote(r.existed ? "We found the profile you saved before and kept it." : r.where === "device" ? "Saved on this device. The server database is not set up yet." : null);
    if (returning) router.replace("/app"); else setStage("done");
  });
  const skipProfile = () => { if (returning) router.replace("/app"); else setStage("done"); };

  const step = stage === "id" || stage === "profile" ? 2 : stage === "done" ? 3 : 1;
  return (
    <div className="ob">
      <aside className="ob-side">
        <Link href="/" className="brand"><span className="brand-mark" />SWITCH</Link>
        <div>
          <h2>Send money to a name,<br /><em>not a 56-letter address.</em></h2>
          <p>One ID for your wallet. Friends type it, search it or scan it, and the money reaches you.</p>
          <NameStage name={mine?.name} />
        </div>
        <span className="ob-foot">Testnet · unaudited test software</span>
      </aside>

      <main className="ob-main">
        <div className="ob-top">
          <Link href="/" className="brand ob-brand-sm"><span className="brand-mark" />SWITCH</Link>
          <ThemeToggle />
        </div>
        <div className="ob-panel">
          <ol className="ob-steps" aria-label={`Step ${step} of 3`}>
            {["Sign in", "Your ID", "Ready"].map((t, i) => <li key={t} className={i + 1 < step ? "done" : i + 1 === step ? "now" : ""}>{t}</li>)}
          </ol>

          {stage === "loading" && <p className="muted">Checking this device…</p>}

          {stage === "start" && (
            <>
              <NameStage className="ns-sm" />
              <h1>Get started</h1>
              <p className="muted">Been here before? Sign in the same way as last time and your ID comes back with it.</p>
              <Choice icon="device" title="Sign in with passkey" sub="Opens the passkey wallet you already made." onClick={existingPasskey} disabled={!!busy} />
              <Choice icon="wallet" title="Connect Varial wallet" sub="Formerly Freighter. Sign with the browser extension." onClick={varial} disabled={!!busy} />
              <p className="ob-or">New to SWITCH?</p>
              <Choice icon="phone" title="Create a new wallet" sub="Face ID, fingerprint or Windows Hello. No seed phrase. It gets its own new ID." onClick={() => newPasskey("device")} disabled={!!busy} />
              <button type="button" className="ob-link" onClick={() => newPasskey("phone")} disabled={!!busy}>Create it with my phone instead</button>
              <p className="muted ids-none">Passkey wallets are Testnet Experimental (Unaudited Passkey Kit).</p>
            </>
          )}

          {stage === "id" && account && (
            <>
              <h1>Your ID and profile</h1>
              <p className="muted">This is how people pay you. Signed in as <b>{short(account.address)}</b>{account.kind === "passkey" ? " (passkey wallet)" : " (Varial)"}.</p>
              <p className="ob-note">This wallet has no ID yet, and one ID belongs to one wallet. Already have an ID? Go back and use the passkey or Varial account you made it with.</p>
              {unfunded && (
                <div className="alert alert-warn">This wallet has no test XLM yet, so it cannot pay the small network fee.{" "}
                  <button type="button" className="btn btn-sm" onClick={fund} disabled={!!busy}>Get free test XLM</button>
                </div>
              )}
              <ClaimId busy={!!busy} onClaim={claim} submitText={account.kind === "passkey" ? "Create my ID with one passkey tap" : "Create my ID"}>
                <ProfileFields value={draft} onChange={(v) => { setDraft(v); setError(null); }} withName={false} />
                <p className="muted ids-none">Only the ID and your name are required. One {account.kind === "passkey" ? "passkey confirmation" : "approval in Varial"} claims your ID and saves your profile. Your profile is private and stays on the SWITCH server.</p>
              </ClaimId>
              <button type="button" className="ob-link" onClick={() => { clearSession(); setAccount(null); setError(null); setStage("start"); }} disabled={!!busy}>Go back, I already have an ID</button>
            </>
          )}

          {stage === "profile" && account && (
            <>
              <h1>{returning ? "Finish your profile" : "Tell us about you"}</h1>
              <p className="muted">A few answers help SWITCH show you the right things first. Only your name is required, and you can change any of it later in Profile.</p>
              <ProfileForm initial={{ ...EMPTY_PROFILE, displayName: mine?.label ?? "" }} busy={!!busy} submitLabel={busy ? "Saving…" : returning ? "Save and open SWITCH" : "Save and continue"} onSubmit={saveMine}>
                <p className="muted ids-none">Your profile is private. It is stored on the SWITCH server, not on chain, and saving asks your {account.kind === "passkey" ? "passkey" : "wallet"} to confirm it is you.</p>
                <button type="button" className="ob-link" onClick={skipProfile} disabled={!!busy}>Skip for now</button>
              </ProfileForm>
            </>
          )}

          {stage === "done" && account && mine && (
            <>
              <h1>You are set, {(profile?.displayName || mine.label).split(" ")[0]}</h1>
              {savedNote && <p className="ob-note">{savedNote}</p>}
              <div className="ob-card">
                <span>Your SWITCH ID</span>
                <b>{mine.name}<i>{ID_SUFFIX}</i></b>
                <span className="mono">{short(account.address)}</span>
              </div>
              <button type="button" className="btn wide" onClick={() => { navigator.clipboard?.writeText(`${mine.name}${ID_SUFFIX}`); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? "Copied" : "Copy my ID"}</button>
              <Link className="btn btn-primary wide" href="/app">Open SWITCH</Link>
            </>
          )}

          {busy && <p className="ob-busy" role="status"><i />{busy}</p>}
          {error && (
            <div className="alert alert-bad">{error}{needVarial && <> <a href={varialInstallUrl} target="_blank" rel="noreferrer">Install Varial</a></>}</div>
          )}
        </div>
      </main>
    </div>
  );
}
