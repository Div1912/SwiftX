"use client";
// Cards tab: what the vault can still lend, the cards held here, and (for the vault sponsor) issue and revoke.
import { useEffect, useState } from "react";
import deploy from "../../../../cli/testnet.json";
import { effectiveBorrowable } from "../../../../../sdk/blend";
import { quotePay, readMarket, readRisk } from "../../../../../sdk/credit";
import { server } from "../../../../../sdk/positions";
import { u256 } from "../../../../../sdk/private";
import { useApp } from "../../../lib/app-context";
import { cardShareLink } from "../../../lib/card-link";
import { spentOfCard, type CardState, type CardWallet, type Kept, type Leaves, type VaultSet } from "../../../lib/card-wallet";
import { Icon } from "../../../lib/icons";
import { Stat, TxPanel, amt, hfText, parseUnits, useTx } from "../../../lib/ui";
import { short } from "../../../lib/wallet";
import { Upload } from "./Upload";

const v4 = deploy.private;
export const STATE_LABEL: Record<CardState, string> = { active: "Active", revoked: "Revoked", expired: "Expired", outdated: "Needs a newer file", checking: "Checking" };
export const fresh = (c: Kept, set: VaultSet | null): Kept => (set?.leaves ? { ...c, activeLeaves: set.leaves } : c);

const fileName = (c: Kept) => `switch-card-${c.nickname.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "card"}.json`;
const forShare = ({ unclaimed: _u, recent: _r, ...c }: Kept) => c;
function download(c: Kept) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(forShare(c), null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url; a.download = fileName(c); a.click();
  URL.revokeObjectURL(url);
}
const mcpConfig = (c: Kept) => JSON.stringify({ mcpServers: { switch: { command: "node", args: ["/path/to/SwiftX/packages/mcp-server/dist/index.js"], env: { SWITCH_CARD_FILE: `/path/to/${fileName(c)}`, SWITCH_RELAY_URL: `${window.location.origin}/api/relay` } } } }, null, 2);

function ShareButtons({ card }: { card: Kept }) {
  const [done, setDone] = useState("");
  const copy = async (what: string, text: string) => { try { await navigator.clipboard.writeText(text); setDone(what); } catch { setDone("copy failed"); } setTimeout(() => setDone(""), 1800); };
  return (
    <>
      <button className="btn btn-ghost btn-sm" onClick={() => copy("link", cardShareLink(forShare(card)))}>{done === "link" ? "Link copied" : "Copy Share Link"}</button>
      <button className="btn btn-ghost btn-sm" onClick={() => download(card)}>Download .json</button>
      <button className="btn btn-ghost btn-sm" onClick={() => copy("mcp", mcpConfig(card))}>{done === "mcp" ? "Config copied" : "Copy MCP Config"}</button>
      {done === "copy failed" && <span className="muted">The browser blocked copying.</span>}
    </>
  );
}

interface VaultStats { headroom: bigint; stressed: bigint | null }

export function Cards({ wallet, set, tick, onChanged, onSpend }: { wallet: CardWallet; set: VaultSet | null; tick: number; onChanged: () => void; onSpend: () => void }) {
  const { address } = useApp();
  const sponsor = address === v4.sponsor;
  const [stats, setStats] = useState<VaultStats | null>(null);
  const [issuing, setIssuing] = useState(false);
  const tx = useTx(address, onChanged);

  useEffect(() => {
    let live = true;
    (async () => {
      const [market, risk] = await Promise.all([readMarket(deploy.pools.B, deploy.assets.XLM, deploy.assets.USDC), readRisk(deploy.pools.B, v4.vault)]);
      const q = quotePay(0n, 0n, risk.lines, market, { shockBps: BigInt(v4.shockBps), minHf: BigInt(v4.vaultMinStressHf) }, false);
      if (live) setStats({ headroom: effectiveBorrowable(q.eligible, market).amount, stressed: q.stressedAfter });
    })().catch(() => live && setStats(null));
    return () => { live = false; };
  }, [tick]);

  async function revoke(card: Kept) {
    if (!set?.leaves) return;
    const { activeTreeOf } = await import("../../../../../sdk/card");
    const leaves: Leaves = { ...set.leaves };
    delete leaves[card.slot];
    const r = await tx.run(v4.vault, "set_active_cards_root", [u256(activeTreeOf({ ...card, activeLeaves: leaves }).root())], "open", `Revoked private card “${card.nickname}”`);
    if (r?.status === "confirmed") { await wallet.setLeaves(leaves); onChanged(); }
  }

  const count = set?.leaves ? String(Object.keys(set.leaves).length) : "—";
  return (
    <div className="stack">
      <section className="card">
        <div className="card-head"><h2>Card vault</h2><a className="mono muted" href={`https://stellar.expert/explorer/testnet/contract/${v4.vault}`} target="_blank" rel="noreferrer">{short(v4.vault)} ↗</a></div>
        <div className="stats">
          <Stat label="Safe to borrow" value={stats ? amt(stats.headroom, 7) : "…"} unit="USDC" sub="Survives a 20% price drop" />
          <Stat label="Stressed health factor" value={stats ? hfText(stats.stressed) : "…"} sub="The vault refuses spends under 1.3" />
          <Stat label="Active cards" value={count} sub={set?.leaves ? "Committed on chain" : "Upload a current card file to see"} />
        </div>
      </section>

      <div className="lines-head">
        <div><h2>Your cards</h2><p className="muted" style={{ margin: "4px 0 0", fontSize: 14 }}>The card holder needs no XLM and no USDC. The relayer pays the fee.</p></div>
        <div className="actions" style={{ margin: 0 }}>
          {sponsor && <button className="btn btn-primary" onClick={() => setIssuing(true)}>+ Issue Private Card</button>}
          <Upload wallet={wallet} className={`btn ${sponsor ? "btn-ghost" : "btn-primary"}`} />
        </div>
      </div>
      {!sponsor && <div className="alert alert-warn">Only the vault sponsor (<span className="mono">{short(v4.sponsor)}</span>) can issue or revoke cards. You can hold and spend any card they give you.</div>}

      {wallet.locked && (
        <div className="gate">
          <span className="lock-ico"><Icon name="credit" /></span>
          <h2>Your saved cards are encrypted</h2>
          <p>One wallet signature opens them in this tab.</p>
          <button className="btn btn-primary" onClick={() => wallet.unlock().catch((e) => wallet.setNote((e as Error).message.split("\n")[0]))}>Unlock my cards</button>
        </div>
      )}
      {!wallet.ready && <section className="card"><div className="empty">Looking for your cards…</div></section>}
      {wallet.ready && !wallet.locked && wallet.cards.length === 0 && (
        <div className="gate">
          <span className="lock-ico"><Icon name="credit" /></span>
          <h2>No cards here yet</h2>
          <p>{sponsor ? "Issue a card for a teammate or an AI agent, or upload a card file you already have." : "Upload the card file you were given, or open the share link."}</p>
        </div>
      )}
      <div className="pcards">
        {wallet.cards.map((c) => {
          const state: CardState = set?.states[c.secret] ?? "checking";
          const limit = BigInt(c.limit), spent = spentOfCard(c), days = set ? Math.max(0, Math.round(((c.expiryLedger - set.ledger) * 5) / 86_400)) : null;
          return (
            <article key={c.secret} className={`card pcard${c.secret === wallet.selected ? " on" : ""}`}>
              <div className="pcard-top">
                <div><h3>{c.nickname}</h3><span className="muted">{c.kind === "agent" ? "Agent card" : c.kind === "team" ? "Team card" : "Card"} · slot {c.slot}</span></div>
                <span className={`badge ${state === "active" ? "ok" : ""}`}>{STATE_LABEL[state]}</span>
              </div>
              <div className="pcard-amt"><b className="num">{amt(limit > spent ? limit - spent : 0n, 7)}</b><span>USDC left of {amt(limit, 7)}</span></div>
              <div className="meter" role="img" aria-label={`${amt(spent, 7)} of ${amt(limit, 7)} USDC spent`}><i style={{ width: `${limit > 0n ? Math.min(100, Number((spent * 100n) / limit)) : 0}%` }} /></div>
              <div className="pcard-foot"><span className="muted">{days === null ? " " : state === "expired" ? "Expired" : `Expires in about ${days} day${days === 1 ? "" : "s"}`}</span><span className="chip">0 XLM Gasless</span></div>
              <div className="pcard-actions">
                <button className="btn btn-primary btn-sm" disabled={state !== "active"} onClick={() => { void wallet.select(c.secret); onSpend(); }}>Spend with it</button>
                <ShareButtons card={fresh(c, set)} />
                {sponsor && state === "active" && <button className="btn btn-sm btn-danger" disabled={tx.running} onClick={() => revoke(c)}>Revoke</button>}
                <button className="btn btn-ghost btn-sm" onClick={() => confirm("Remove this card from this browser? Without its file or link it cannot be restored.") && wallet.remove(c.secret)}>Remove</button>
              </div>
            </article>
          );
        })}
      </div>
      {!issuing && <TxPanel tx={tx} done="Card revoked. Other holders need a new share link" />}
      {issuing && <Issue wallet={wallet} set={set} onChanged={onChanged} onClose={() => setIssuing(false)} />}
    </div>
  );
}

function Issue({ wallet, set, onChanged, onClose }: { wallet: CardWallet; set: VaultSet | null; onChanged: () => void; onClose: () => void }) {
  const { address } = useApp();
  const [name, setName] = useState(""), [limit, setLimit] = useState("10"), [days, setDays] = useState(30);
  const [kind, setKind] = useState<"team" | "agent">("team");
  const [replace, setReplace] = useState(false);
  const [made, setMade] = useState<Kept | null>(null);
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const tx = useTx(address, () => {});
  const unknown = !!set && !set.leaves;
  const value = parseUnits(limit, 7);
  const ready = !!set && !!name.trim() && value !== null && value > 0n && (!unknown || replace) && !busy;

  async function issue() {
    setBusy(true); setErr(null);
    try {
      const [{ activeTreeOf }, { cardLeaf, randomField }] = await Promise.all([import("../../../../../sdk/card"), import("../../../../../sdk/zk")]);
      const base: Leaves = set!.leaves ?? {};
      let slot = 0;
      while (base[slot] !== undefined) slot++;
      if (slot > 255) throw new Error("The vault already has 256 cards.");
      const secret = randomField(), expiryLedger = (await server().getLatestLedger()).sequence + days * 17_280;
      const leaves = { ...base, [slot]: cardLeaf({ secret, limit: value!, expiryLedger, slot }).toString() };
      const card: Kept = { vaultId: v4.vault, nickname: name.trim(), kind, secret: secret.toString(), limit: value!.toString(), expiryLedger, slot, activeLeaves: leaves, viewPublicKey: v4.viewPublicKey };
      await wallet.add(card); // saved before signing, so a confirmed card can never be lost
      const r = await tx.run(v4.vault, "set_active_cards_root", [u256(activeTreeOf(card).root())], "open", `Issued private card “${card.nickname}”`);
      if (r?.status !== "confirmed") return void (await wallet.remove(card.secret));
      await wallet.setLeaves(leaves);
      setMade(card); onChanged();
    } catch (e) { setErr((e as Error).message.split("\n")[0]); } finally { setBusy(false); }
  }

  return (
    <div className="modal-back" onClick={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="modal card" role="dialog" aria-modal="true" aria-label="Issue a private card">
        <div className="card-head"><h2>{made ? "Card issued" : "Issue a private card"}</h2><button className="btn btn-ghost btn-sm" disabled={busy} onClick={onClose}>Close</button></div>
        {made ? (
          <>
            <p className="muted">“{made.nickname}” can spend up to {amt(BigInt(made.limit), 7)} USDC. Give it to its holder now.</p>
            <div className="actions"><ShareButtons card={made} /></div>
            <div className="alert alert-warn">The link and the file hold the card secret. Anyone who has them can spend up to the limit. Cards you shared earlier need a new link too.</div>
            <button className="btn btn-primary wide" onClick={onClose}>Done</button>
          </>
        ) : (
          <>
            <label className="field"><span className="field-l">Name</span><span className="field-in"><input value={name} maxLength={40} placeholder="Research agent" onChange={(e) => setName(e.target.value)} /></span></label>
            <label className="field"><span className="field-l">Limit</span><span className="field-in"><input className="num" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} /><span className="unit">USDC</span></span></label>
            <div className="field"><span className="field-l">Expires in</span><div className="seg">{[7, 30, 90].map((d) => <button key={d} className={days === d ? "on" : ""} onClick={() => setDays(d)}>{d} days</button>)}</div></div>
            <div className="field"><span className="field-l">Type</span><div className="seg">{(["team", "agent"] as const).map((k) => <button key={k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{k === "team" ? "Team" : "Agent"}</button>)}</div></div>
            {unknown && (
              <label className="alert alert-warn" style={{ display: "flex", gap: 10 }}>
                <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
                <span>This browser does not know the vault's current cards. Upload any current card file to keep them, or tick this to revoke them all and start a new set.</span>
              </label>
            )}
            {err && <div className="alert alert-bad">{err}</div>}
            <TxPanel tx={tx} done="Card committed on chain" />
            <button className="btn btn-accent wide" disabled={!ready} onClick={issue}>{busy ? "Waiting for your wallet…" : "Sign and issue"}</button>
          </>
        )}
      </div>
    </div>
  );
}
