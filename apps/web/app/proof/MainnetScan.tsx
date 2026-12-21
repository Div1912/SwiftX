import scan from "../../public/mainnet-scan.json";

// Read only scan of Blend V2 on Stellar Mainnet (scripts/mainnet-scan.ts, `npm run scan`). Values are USD with 7 decimals.
const dollars = (v: string) => `$${Math.round(Number(BigInt(v) / 10_000_000n)).toLocaleString("en-US")}`;
const pct = (v: string) => `${(Number(BigInt(v)) / 100_000).toFixed(2)}%`;

export function MainnetScan() {
  const pools = [...scan.pools].sort((a, b) => (BigInt(b.borrowedUsd) > BigInt(a.borrowedUsd) ? 1 : -1));
  const closed = pools.filter((p) => !p.open);
  const open = pools.filter((p) => p.open);
  const moves = scan.moves.slice(0, 5);
  return (
    <section className="card">
      <div className="card-head"><h2>Why move a loan: Blend on Stellar Mainnet today</h2></div>
      <p style={{ margin: "0 0 10px" }}>
        Of {pools.length} Blend V2 pools, {open.length === 1 ? "only one is" : `${open.length} are`} open for new borrowing. The other {closed.length} are On Ice or Frozen,
        and <b>{dollars(scan.totals.stuckUsd)}</b> of debt sits in them: those borrowers can repay but cannot borrow more there.
        Moving that debt out today means repaying first, which needs the cash up front. SWITCH does it in one signature with a flash loan.
      </p>
      <table className="cmp">
        <thead><tr><th>Pool</th><th>Status</th><th>Borrowed</th></tr></thead>
        <tbody>{pools.map((p) => (
          <tr key={p.pool}><td className="mono">{p.name || p.pool.slice(0, 8)}</td><td>{p.status}</td><td>{dollars(p.borrowedUsd)}</td></tr>
        ))}</tbody>
      </table>
      <p style={{ margin: "12px 0 0" }}>
        Rate savings are small right now: moving to a cheaper open pool would save about {dollars(scan.totals.savingsUsdPerYear)} a year on {dollars(scan.totals.movableUsd)} of debt,
        because almost all borrowing already sits in the one open pool.
      </p>
      {moves.length > 0 && (
        <table className="cmp" style={{ marginTop: 10 }}>
          <thead><tr><th>Move</th><th>Amount</th><th>Borrow rate now</th><th>After the move</th></tr></thead>
          <tbody>{moves.map((m) => (
            <tr key={`${m.from}${m.to}${m.asset}`}>
              <td className="mono">{m.symbol}: {m.from.slice(0, 6)} to {m.to.slice(0, 6)}</td>
              <td>{dollars(m.amountUsd)}</td><td>{pct(m.apyFrom)}</td><td>{pct(m.apyTo)}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <p className="muted" style={{ margin: "10px 0 0", fontSize: 13 }}>
        Read from Stellar Mainnet at ledger {scan.ledger} ({scan.at.slice(0, 10)}) with each pool&apos;s own oracle and Blend&apos;s rate model. Sends nothing.
        It cannot see whether the open pool accepts each borrower&apos;s collateral. SWITCH moves loans on Testnet today; mainnet needs an audit first.
        Reproduce with <span className="mono">npm run scan</span>.
      </p>
    </section>
  );
}
