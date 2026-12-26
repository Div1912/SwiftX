import Link from "next/link";
import { ThemeToggle } from "../../lib/ThemeToggle";
import { ProofContent } from "./ProofContent";
import { MainnetScan } from "./MainnetScan";
import { LiveMoves } from "./LiveMoves";

export default function Proof() {
  return (
    <>
      <header className="wrap topbar">
        <Link href="/" className="brand"><span className="brand-mark" />SWITCH</Link>
        <div className="row">
          <span className="badge">Testnet · unaudited</span>
          <ThemeToggle />
          <Link href="/login" className="btn btn-primary btn-sm">Launch app</Link>
        </div>
      </header>
      <main className="wrap" style={{ display: "grid", gap: 20, padding: "24px 24px 48px" }}>
        <div>
          <h1 style={{ margin: "0 0 6px" }}>Testnet proof</h1>
          <p className="muted" style={{ margin: 0 }}>Real Stellar Testnet transactions, for what works and for what must fail. Open any hash on Stellar Expert.</p>
        </div>
        <LiveMoves />
        <MainnetScan />
        <ProofContent />
      </main>
      <footer className="wrap footer">SWITCH is experimental software on Stellar Testnet. It is unaudited. Do not use real funds.</footer>
    </>
  );
}
