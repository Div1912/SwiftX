import Link from "next/link";

export default function Landing() {
  return (
    <>
      <header className="wrap topbar">
        <Link href="/" className="brand"><span className="brand-mark" />SWITCH</Link>
        <div className="row">
          <span className="badge">Testnet · unaudited</span>
          <Link href="/proof" className="btn btn-ghost btn-sm">Testnet proof</Link>
          <Link href="/login" className="btn btn-primary btn-sm">Launch app</Link>
        </div>
      </header>

      <main className="wrap">
        <section className="hero">
          <div>
            <span className="badge">Blend V2 · Stellar Testnet</span>
            <h1>Move your Blend loan to a better pool in one transaction.</h1>
            <p className="lead">
              SWITCH moves your whole debt and collateral from one Blend V2 pool to another, atomically.
              A flash loan repays the old pool, so you never need cash up front. If any check fails, nothing moves.
            </p>
            <div className="row">
              <Link href="/login" className="btn btn-accent">Launch app</Link>
              <a href="#how" className="btn btn-ghost">How it works</a>
            </div>
          </div>

          <div className="flow" aria-label="Example migration">
            <div className="flow-pool">
              <h4>Pool A · today</h4>
              <div className="flow-line num"><span>Debt</span><b>300 USDC</b></div>
              <div className="flow-line num"><span>Collateral</span><b>1,000 XLM</b></div>
            </div>
            <div className="flow-arrow">↓ one signature, one transaction ↓</div>
            <div className="flow-pool">
              <h4>Pool B · after</h4>
              <div className="flow-line num"><span>Debt</span><b>301 USDC</b></div>
              <div className="flow-line num"><span>Collateral</span><b>1,000 XLM</b></div>
            </div>
            <div className="flow-tx">Real Testnet run: Pool A closed to zero, wallet held 0 USDC before.</div>
          </div>
        </section>

        <section className="section" id="how">
          <h2>How it works</h2>
          <div className="grid3">
            <div className="tile">
              <div className="k">01 · CHECK</div>
              <h3>See your position and the route</h3>
              <p>We read your loan on the source pool, then check the destination: fresh prices, enough liquidity, and a healthy result.</p>
            </div>
            <div className="tile">
              <div className="k">02 · REVIEW</div>
              <h3>Approve exact amounts</h3>
              <p>You see both pools, every token ID, the repay, withdraw and deposit amounts, and exactly what your signature covers.</p>
            </div>
            <div className="tile">
              <div className="k">03 · SIGN ONCE</div>
              <h3>One atomic transaction</h3>
              <p>Borrow on the new pool, repay the old one, move collateral. It all lands together or not at all.</p>
            </div>
          </div>
        </section>

        <section className="section">
          <h2>Checks enforced on-chain</h2>
          <div className="grid3">
            <div className="tile">
              <h3>Only you can start it</h3>
              <p>The migration needs your signature. The flash-loan helper accepts calls only from the router and the destination pool.</p>
            </div>
            <div className="tile">
              <h3>Fresh destination prices</h3>
              <p>Prices for both assets must exist, be positive and be recent before the new pool is touched.</p>
            </div>
            <div className="tile">
              <h3>Old debt fully closed</h3>
              <p>After the move your source debt must be zero and the contracts must keep no tokens, or everything reverts.</p>
            </div>
          </div>
        </section>
      </main>

      <footer className="wrap footer">
        SWITCH is experimental software on Stellar Testnet. It is unaudited. Do not use real funds.
      </footer>
    </>
  );
}
