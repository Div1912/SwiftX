"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { connect, currentAddress } from "../../lib/wallet";

export default function Login() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; missing: boolean } | null>(null);

  // Already connected and allowed: skip straight to the app.
  useEffect(() => {
    currentAddress().then((a) => a && router.replace("/app")).catch(() => {});
  }, [router]);

  async function onConnect() {
    setBusy(true);
    setError(null);
    try {
      const r = await connect();
      if ("address" in r) router.push("/app");
      else setError({ text: r.error, missing: r.kind === "missing" });
    } catch (e) {
      setError({ text: (e as Error).message, missing: false });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="wrap topbar">
        <Link href="/" className="brand"><span className="brand-mark" />SWITCH</Link>
        <span className="badge">Testnet · unaudited</span>
      </header>
      <main className="center">
        <div className="auth-card">
          <h1>Connect your wallet</h1>
          <p>SWITCH uses Freighter. There is no account or password: your wallet is your login, and nothing moves without your signature.</p>
          <button className="btn btn-primary" onClick={onConnect} disabled={busy}>
            {busy ? "Waiting for Freighter…" : "Connect Freighter"}
          </button>
          {error && (
            <div className={`alert ${error.missing ? "alert-warn" : "alert-bad"}`}>
              {error.text}{" "}
              {error.missing && <a href="https://www.freighter.app/" target="_blank" rel="noreferrer">Install Freighter</a>}
            </div>
          )}
          <div className="note">Set Freighter to <b>Testnet</b>. SWITCH is unaudited test software.</div>
        </div>
      </main>
    </>
  );
}
