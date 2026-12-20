"use client";
// Cards tab: the vault on screen (switch, create, fund), the cards held for it, and for its sponsor issue and revoke.
import { useEffect, useState } from "react";
import deploy from "../../../../cli/testnet.json";
import { effectiveBorrowable } from "../../../../../sdk/blend";
import { quotePay, readMarket, readRisk } from "../../../../../sdk/credit";
import { server } from "../../../../../sdk/positions";
import { i128, u256 } from "../../../../../sdk/private";
import { deployPrivateVaultOp, privateVaultArgs } from "../../../../../sdk/private-vault";
import { addr } from "../../../../../sdk/positions";
import { useApp } from "../../../lib/app-context";
import { cardShareLink } from "../../../lib/card-link";
import { vaultViewPublicKey, type CardVaults } from "../../../lib/card-vaults";
import { vaultDeployer } from "../../../lib/passkey";
import { spentOfCard, type CardState, type CardWallet, type Kept, type Leaves, type VaultSet } from "../../../lib/card-wallet";
import { Icon } from "../../../lib/icons";
import { AmountField, Stat, TxPanel, amt, hfText, parseUnits, useTx } from "../../../lib/ui";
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

interface VaultStats { vault: string; headroom: bigint; stressed: bigint | null; collateral: bigint; debt: bigint }

export function Cards({ vaults, sponsor, wallet, set, tick, onChanged, onSpend }: { vaults: CardVaults; sponsor: string | null; wallet: CardWallet; set: VaultSet | null; tick: number; onChanged: () => void; onSpend: () => void }) {
  const { address, load } = useApp();
  const vault = vaults.vault, owner = !!sponsor && sponsor === address;
  const demoSponsor = address === v4.sponsor;
  const [read, setRead] = useState<VaultStats | null>(null);
  const [issuing, setIssuing] = useState(false), [funding, setFunding] = useState(false);
  const [creating, setCreating] = useState(false), [createErr, setCreateErr] = useState<string | null>(null);
  const tx = useTx(address, async () => { onChanged(); await load(); });
  const create = useTx(address, () => {});
  const stats = read?.vault === vault ? read : null;

  useEffect(() => {
    if (!vault) return;
    let live = true;
    (async () => {
      const [market, risk] = await Promise.all([readMarket(deploy.pools.B, deploy.assets.XLM, deploy.assets.USDC), readRisk(deploy.pools.B, vault)]);
      const q = quotePay(0n, 0n, risk.lines, market, { shockBps: BigInt(v4.shockBps), minHf: BigInt(v4.vaultMinStressHf) }, false);
      const collateral = risk.lines.find((l) => l.asset === deploy.assets.XLM)?.collateral ?? 0n;
      const debt = risk.lines.find((l) => l.asset === deploy.assets.USDC)?.debt ?? 0n;
      if (live) setRead({ vault, headroom: effectiveBorrowable(q.eligible, market).amount, stressed: q.stressedAfter, collateral, debt });
    })().catch(() => live && setRead(null));
    return () => { live = false; };
  }, [vault, tick]);

  async function createVault() {
    setCreating(true); setCreateErr(null);
    try {
      const deployer = await vaultDeployer(address);
      const r = await create.runOp(deployPrivateVaultOp(address, v4.wasmHash, await privateVaultArgs(v4.vault, address), deployer), "open", "Created my private card vault");
      if (r?.status === "confirmed") { vaults.reload(); vaults.choose(vaults.own); }
    } catch (e) { setCreateErr((e as Error).message.split("\n")[0]); } finally { setCreating(false); }
  }
  async function revoke(card: Kept) {
    if (!set?.leaves) return;
    const { activeTreeOf } = await import("../../../../../sdk/card");
    const leaves: Leaves = { ...set.leaves };
    delete leaves[card.slot];
    const r = await tx.run(vault, "set_active_cards_root", [u256(activeTreeOf({ ...card, activeLeaves: leaves }).root())], "open", `Revoked private card “${card.nickname}”`);
    if (r?.status === "confirmed") { await wallet.setLeaves(vault, leaves); onChanged(); }
  }

  const count = set?.leaves ? String(Object.keys(set.leaves).length) : "—";
  return (
    <div className="stack">
      {vaults.ready && !vaults.hasOwn && !demoSponsor && (
        <div className="gate">
          <span className="lock-ico"><Icon name="privatecard" /></span>
          <h2>Get your own card vault</h2>
          <p>Deploys your own isolated BLS12-381 vault on Blend Pool B, using the already uploaded V4 WASM and verifying key. You become its sponsor.</p>
          <button className="btn btn-primary" disabled={creating || create.running} onClick={createVault}>{creating || create.running ? "Creating your vault…" : "Create My Private Vault"}</button>
          {createErr && <div className="alert alert-bad">{createErr}</div>}
        </div>
      )}
      <TxPanel tx={create} done="Your vault is ready. Deposit XLM, then issue a card" />

      <section className="card">
        <div className="card-head">
          <h2>Card vault</h2>
          <div className="vault-pick">
            <select aria-label="Card vault" value={vault} onChange={(e) => vaults.choose(e.target.value)}>
              {vaults.options.map((o) => <option key={o.id} value={o.id}>{o.label} · {short(o.id)}</option>)}
            </select>
            {vault && <a className="muted" href={`https://stellar.expert/explorer/testnet/contract/${vault}`} target="_blank" rel="noreferrer" aria-label="Open the vault on Stellar Expert">↗</a>}
          </div>
        </div>
        <div className="stats four">
          <Stat label="XLM collateral" value={stats ? amt(stats.collateral, 7) : "…"} unit="XLM" />
          <Stat label="Safe to borrow" value={stats ? amt(stats.headroom, 7) : "…"} unit="USDC" sub="Survives a 20% price drop" />
          <Stat label="Stressed health factor" value={stats ? hfText(stats.stressed) : "…"} sub="The vault refuses spends under 1.3" />
          <Stat label="Active cards" value={count} sub={set?.leaves ? "Committed on chain" : "Upload a current card file to see"} />
        </div>
        {owner && (
          <div className="actions" style={{ alignItems: "center" }}>
            <button className={`btn ${stats && stats.collateral === 0n ? "btn-primary" : "btn-ghost"}`} aria-expanded={funding} onClick={() => setFunding(!funding)}>Deposit XLM</button>
            {stats && stats.collateral === 0n && <span className="muted">Cards can spend only after the vault holds XLM.</span>}
          </div>
        )}
        {!owner && sponsor && <p className="muted" style={{ margin: "12px 0 0", fontSize: 13 }}>Sponsored by <span className="mono">{short(sponsor)}</span>. You can hold and spend its cards{vaults.hasOwn ? "; switch to My vault to issue your own." : "."}</p>}
      </section>
      {owner && funding && <Funding vault={vault} address={address} debt={stats?.debt ?? 0n} busy={tx.running} run={tx.run} />}
      {!issuing && <TxPanel tx={tx} done="Confirmed. After a card change, other holders need a new share link" />}

      <div className="lines-head">
        <div><h2>Your cards</h2><p className="muted" style={{ margin: "4px 0 0", fontSize: 14 }}>The card holder needs no XLM and no USDC. The relayer pays the fee.</p></div>
        <div className="actions" style={{ margin: 0 }}>
          {owner && <button className="btn btn-primary" onClick={() => setIssuing(true)}>+ Issue Private Card</button>}
          <Upload wallet={wallet} className="btn btn-ghost" />
        </div>
      </div>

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
          <h2>No cards for this vault yet</h2>
          <p>{owner ? "Issue a card for a teammate or an AI agent, or upload a card file you already have." : "Upload the card file you were given, or open the share link."}</p>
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
                {owner && state === "active" && <button className="btn btn-sm btn-danger" disabled={tx.running} onClick={() => revoke(c)}>Revoke</button>}
                <button className="btn btn-ghost btn-sm" onClick={() => confirm("Remove this card from this browser? Without its file or link it cannot be restored.") && wallet.remove(c.secret)}>Remove</button>
              </div>
            </article>
          );
        })}
      </div>
      {issuing && <Issue vault={vault} wallet={wallet} set={set} onChanged={onChanged} onClose={() => setIssuing(false)} />}
    </div>
  );
}

type Run = ReturnType<typeof useTx>["run"];

/** The sponsor's money in the vault: XLM in and out, and paying down what cards borrowed. */
function Funding({ vault, address, debt, busy, run }: { vault: string; address: string; debt: bigint; busy: boolean; run: Run }) {
  const { balances } = useApp();
  const [xlm, setXlm] = useState(""), [usdc, setUsdc] = useState("");
  const x = parseUnits(xlm, 7), u = parseUnits(usdc, 7);
  return (
    <section className="card">
      <div className="card-head"><h2>Deposit XLM</h2>{balances && <span className="muted">Wallet: {amt(balances.xlm, 7)} XLM</span>}</div>
      <div className="grid2s">
        <div>
          <AmountField label="XLM collateral" unit="XLM" value={xlm} onChange={setXlm} disabled={busy} />
          <div className="chips">
            <button className="btn btn-primary btn-sm" disabled={busy || !x} onClick={() => run(vault, "deposit_collateral", [i128(x!)], "open", `Deposited ${amt(x!, 7)} XLM into my card vault`)}>Deposit</button>
            <button className="btn btn-ghost btn-sm" disabled={busy || !x} onClick={() => run(vault, "withdraw_collateral", [i128(x!)], "open", `Withdrew ${amt(x!, 7)} XLM from my card vault`)}>Withdraw</button>
          </div>
        </div>
        <div>
          <AmountField label={`Repay card debt (${amt(debt, 7)} USDC)`} unit="USDC" value={usdc} onChange={setUsdc} disabled={busy} hint="Blend refunds anything above the debt." />
          <button className="btn btn-ghost btn-sm" disabled={busy || !u} onClick={async () => {
            const r = await run(vault, "repay", [addr(address), i128(u!)], "repay", `Repaid ${amt(u!, 7, 4)} USDC of card debt`);
            if (r?.status === "confirmed") await fetch("/api/v4/records", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "repay", hash: r.hash, vault }) }).catch(() => {});
          }}>Repay</button>
        </div>
      </div>
    </section>
  );
}

function Issue({ vault, wallet, set, onChanged, onClose }: { vault: string; wallet: CardWallet; set: VaultSet | null; onChanged: () => void; onClose: () => void }) {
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
      const viewPublicKey = await vaultViewPublicKey(vault, address); // memos of this card are readable with this vault's key
      const card: Kept = { vaultId: vault, nickname: name.trim(), kind, secret: secret.toString(), limit: value!.toString(), expiryLedger, slot, activeLeaves: leaves, viewPublicKey };
      await wallet.add(card); // saved before signing, so a confirmed card can never be lost
      const r = await tx.run(vault, "set_active_cards_root", [u256(activeTreeOf(card).root())], "open", `Issued private card “${card.nickname}”`);
      if (r?.status !== "confirmed") return void (await wallet.remove(card.secret));
      await wallet.setLeaves(vault, leaves);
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
