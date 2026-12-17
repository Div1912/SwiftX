import Link from "next/link";

const HOW = [
  { k: "01 · CHECK", t: "See your position and the route", d: "We read your loan on the source pool, then check the destination: fresh prices, enough liquidity, and a healthy result." },
  { k: "02 · REVIEW", t: "Approve exact amounts", d: "You see both pools, every token ID, the repay, withdraw and deposit amounts, and exactly what your signature covers." },
  { k: "03 · SIGN ONCE", t: "One atomic transaction", d: "Borrow on the new pool, repay the old one, move collateral. It all lands together or not at all." },
];
const CHECKS = [
  { t: "Only you can start it", d: "The migration needs your signature. The flash-loan helper accepts calls only from the router and the destination pool." },
  { t: "Fresh destination prices", d: "Prices for both assets must exist, be positive and be recent before the new pool is touched." },
  { t: "Old debt fully closed", d: "After the move your source debt must be zero and the contracts must keep no tokens, or everything reverts." },
];
const FEATURES = [
  { t: "Borrow within a safe limit", d: "Limits are stress-tested: your health must survive a 20% price drop." },
  { t: "Repay with Cashflow Shield", d: "Tell us the health you want, and we suggest the exact repayment, never touching cash you keep." },
  { t: "Switch & Protect", d: "Compare pools, move the whole loan in one transaction, or set a rescue policy." },
];

export default function Landing() {
  return (
    <>
      <header className="wrap topbar">
        <Link href="/" className="brand"><span className="brand-mark" />SWITCH</Link>
        <div className="row">
          <span className="badge max-sm:hidden">Testnet · unaudited</span>
          <Link href="/proof" className="btn btn-ghost btn-sm">Testnet proof</Link>
          <Link href="/login" className="btn btn-primary btn-sm">Launch app</Link>
        </div>
      </header>

      <main className="wrap">
        <section className="grid items-center gap-14 py-20 lg:grid-cols-[1.15fr_0.85fr]">
          <div>
            <span className="badge ok">Blend V2 · Stellar Testnet</span>
            <h1 className="mt-5 mb-5 text-5xl leading-[1.04] font-semibold tracking-[-0.035em] sm:text-[64px]">
              Move your loan to a better pool{" "}
              <span className="bg-gradient-to-r from-mint via-cyan to-violet bg-clip-text text-transparent">in one transaction.</span>
            </h1>
            <p className="mb-8 max-w-[540px] text-lg text-mute">
              SWITCH moves your whole debt and collateral from one Blend V2 pool to another, atomically. A flash loan repays the old pool,
              so you never need cash up front. If any check fails, nothing moves.
            </p>
            <div className="row flex-wrap">
              <Link href="/login" className="btn btn-accent h-12 px-7 text-[15px]">Launch app</Link>
              <a href="#how" className="btn btn-ghost h-12 px-7 text-[15px]">How it works</a>
            </div>
          </div>

          <div className="relative" aria-label="Example migration">
            <div className="absolute -inset-6 -z-10 rounded-[40px] bg-gradient-to-br from-mint/20 via-transparent to-violet/25 blur-3xl" />
            <div className="glass rounded-[28px] p-6">
              <Pool title="Pool A · today" debt="300 USDC" coll="1,000 XLM" />
              <div className="my-3 flex items-center justify-center gap-3 text-xs font-semibold text-mint">
                <span className="h-px flex-1 bg-gradient-to-r from-transparent to-mint/40" />one signature · one transaction<span className="h-px flex-1 bg-gradient-to-l from-transparent to-mint/40" />
              </div>
              <Pool title="Pool B · after" debt="301 USDC" coll="1,000 XLM" lit />
              <p className="mt-4 mb-0 text-xs text-mute">Real Testnet run: Pool A closed to zero, wallet held 0 USDC before.</p>
            </div>
          </div>
        </section>

        <section className="border-t border-white/8 py-14" id="how">
          <h2 className="mb-7 text-3xl font-semibold tracking-tight">How it works</h2>
          <div className="grid gap-4 md:grid-cols-3">
            {HOW.map((x) => (
              <div key={x.k} className="card transition hover:-translate-y-0.5 hover:border-white/20">
                <div className="text-xs font-bold tracking-widest text-mint">{x.k}</div>
                <h3 className="mt-2 mb-2 text-lg font-semibold tracking-tight">{x.t}</h3>
                <p className="m-0 text-sm text-mute">{x.d}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="border-t border-white/8 py-14">
          <h2 className="mb-7 text-3xl font-semibold tracking-tight">Everything in one app</h2>
          <div className="grid gap-4 md:grid-cols-3">
            {FEATURES.map((x) => (
              <div key={x.t} className="card">
                <h3 className="mt-0 mb-2 text-lg font-semibold tracking-tight">{x.t}</h3>
                <p className="m-0 text-sm text-mute">{x.d}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="border-t border-white/8 py-14">
          <h2 className="mb-7 text-3xl font-semibold tracking-tight">Checks enforced on-chain</h2>
          <div className="grid gap-4 md:grid-cols-3">
            {CHECKS.map((x) => (
              <div key={x.t} className="card">
                <h3 className="mt-0 mb-2 text-lg font-semibold tracking-tight">{x.t}</h3>
                <p className="m-0 text-sm text-mute">{x.d}</p>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="wrap footer">SWITCH is experimental software on Stellar Testnet. It is unaudited. Do not use real funds.</footer>
    </>
  );
}

function Pool({ title, debt, coll, lit }: { title: string; debt: string; coll: string; lit?: boolean }) {
  return (
    <div className={`rounded-2xl border p-4 ${lit ? "border-mint/30 bg-mint/[0.07]" : "border-white/10 bg-black/20"}`}>
      <h4 className="m-0 mb-2 text-[13px] font-semibold text-mute">{title}</h4>
      <div className="flex justify-between text-sm tabular-nums"><span className="text-mute">Debt</span><b>{debt}</b></div>
      <div className="flex justify-between text-sm tabular-nums"><span className="text-mute">Collateral</span><b>{coll}</b></div>
    </div>
  );
}
