"use client";
import { useEffect, useState } from "react";

// Live count of loan moves on Testnet, read from chain events by /api/moves. It includes the team's own test runs
// and every `npm run demo`, and says so, because the count is only worth something if it is honest.
type Stats = {
  fromAt: string | null; moves: number; wallets: number; smartWallets: number; automatic: number;
  latest: { hash: string; at: string; borrower: string }[];
};
const X = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`;
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export function LiveMoves() {
  const [s, setS] = useState<Stats | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    fetch("/api/moves").then(async (r) => (r.ok ? setS(await r.json()) : setErr("Could not read the chain just now."))).catch(() => setErr("Could not read the chain just now."));
  }, []);
  return (
    <section className="card">
      <div className="card-head"><h2>Loan moves on Testnet, live from the chain</h2></div>
      {!s && !err && <p className="muted" style={{ margin: 0 }}>Reading router events…</p>}
      {err && <p className="muted" style={{ margin: 0 }}>{err}</p>}
      {s && (
        <>
          <div style={{ display: "flex", gap: 28, flexWrap: "wrap", margin: "0 0 10px" }}>
            <div><div style={{ fontSize: 28, fontWeight: 700 }}>{s.moves}</div><div className="muted">loans moved</div></div>
            <div><div style={{ fontSize: 28, fontWeight: 700 }}>{s.wallets}</div><div className="muted">wallets</div></div>
            <div><div style={{ fontSize: 28, fontWeight: 700 }}>{s.smartWallets}</div><div className="muted">smart wallets</div></div>
            <div><div style={{ fontSize: 28, fontWeight: 700 }}>{s.automatic}</div><div className="muted">automatic (MoveGuard)</div></div>
          </div>
          {s.latest.length > 0 && (
            <table className="cmp">
              <thead><tr><th>Latest moves</th><th>Wallet</th><th>Transaction</th></tr></thead>
              <tbody>{s.latest.slice(0, 5).map((m) => (
                <tr key={m.hash}><td>{m.at.replace("T", " ").slice(0, 16)} UTC</td><td className="mono">{short(m.borrower)}</td><td className="mono"><a href={X(m.hash)} target="_blank" rel="noreferrer">{m.hash.slice(0, 8)}…</a></td></tr>
              ))}</tbody>
            </table>
          )}
          <p className="muted" style={{ margin: "10px 0 0", fontSize: 13 }}>
            Every SwitchRouter <span className="mono">migrated</span> event since {s.fromAt ? s.fromAt.slice(0, 10) : "the start of the RPC's event window"} (the RPC keeps about 7 days).
            This includes our own test runs, every <span className="mono">npm run demo</span> and every run of the <a href="/try">Try it</a> page. Reproduce with <span className="mono">npm run switch -- moves</span>.
          </p>
        </>
      )}
    </section>
  );
}
