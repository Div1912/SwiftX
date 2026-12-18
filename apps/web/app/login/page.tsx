"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ThemeToggle } from "../../lib/ThemeToggle";
import { connect, currentAddress, detectWallet, varialInstallUrl } from "../../lib/wallet";

type WalletKind = "checking" | "ready" | "missing" | "incompatible";

export default function Login() {
  const router = useRouter();
  const [walletState, setWalletState] = useState<WalletKind>("checking");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; kind: "missing" | "network" | "rejected" | "incompatible" } | null>(null);

  const probeWallet = useCallback(async () => {
    setWalletState("checking");
    try {
      const addr = await currentAddress();
      if (addr) {
        router.replace("/app");
        return;
      }
      const status = await detectWallet();
      setWalletState(status.state);
      if (status.state !== "ready") {
        setError({ text: status.error, kind: status.state });
      } else {
        setError((prev) => (prev?.kind === "missing" || prev?.kind === "incompatible" ? null : prev));
      }
    } catch {
      setWalletState("missing");
    }
  }, [router]);

  // Detect Varial extension and auto-continue if already authorized on Testnet.
  useEffect(() => {
    probeWallet();
  }, [probeWallet]);

  async function onConnect() {
    setBusy(true);
    setError(null);
    try {
      const r = await connect();
      if ("address" in r) router.push("/app");
      else {
        if (r.kind === "missing" || r.kind === "incompatible") setWalletState(r.kind);
        setError({ text: r.error, kind: r.kind });
      }
    } catch (e) {
      setError({ text: (e as Error).message || "Could not connect to Varial.", kind: "rejected" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="wrap topbar">
        <Link href="/" className="brand"><span className="brand-mark" />SWITCH</Link>
        <div className="row">
          <span className="badge">Testnet · unaudited</span>
          <ThemeToggle />
        </div>
      </header>
      <main className="center">
        <div className="auth-card">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 14 }}>
            <span className={`badge ${walletState === "ready" ? "ok" : ""}`}>
              {walletState === "checking"
                ? "Detecting Varial…"
                : walletState === "ready"
                  ? "Varial (formerly Freighter) ready"
                  : walletState === "incompatible"
                    ? "Browser unsupported"
                    : "Extension not detected"}
            </span>
          </div>
          <h1>Connect your wallet</h1>
          <p>SWITCH uses Varial (formerly Freighter). There is no account or password: your wallet is your login, and nothing moves without your signature.</p>
          <button
            className="btn btn-primary"
            onClick={onConnect}
            disabled={busy || walletState === "incompatible"}
          >
            {busy ? "Waiting for Varial…" : "Connect Varial"}
          </button>
          {error && (
            <div className={`alert ${error.kind === "rejected" ? "alert-bad" : "alert-warn"}`}>
              {error.text}{" "}
              {error.kind === "missing" && (
                <>
                  <a href={varialInstallUrl} target="_blank" rel="noreferrer">Install Varial</a>
                  {" · "}
                  <button
                    type="button"
                    onClick={probeWallet}
                    style={{ background: "none", border: 0, padding: 0, font: "inherit", color: "inherit", textDecoration: "underline", cursor: "pointer" }}
                  >
                    Check again
                  </button>
                </>
              )}
            </div>
          )}
          <div className="note">Set Varial (formerly Freighter) to <b>Testnet</b>. SWITCH is unaudited test software.</div>
        </div>
      </main>
    </>
  );
}
