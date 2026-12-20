// A paid data endpoint (HTTP 402): 2 test USDC, paid as a private zk_spend through /api/relay. The data is a live
// borrow and supply rate report of the Testnet pools.
import deploy from "../../../../../cli/testnet.json";
import { poolRates } from "../../../../../../sdk/discover";
import { fmt, server } from "../../../../../../sdk/positions";
import { fetchTx } from "../../../../../../sdk/private";
import { createPaywall, X402_NETWORK, X402_SCHEME } from "../../../../lib/paywall";
import { serverStore } from "../../../../lib/store";
import { isPrivateVault } from "../../../../lib/private-vaults";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PRICE = "20000000"; // 2 USDC (7 decimals)
const { private: v4, assets, pools } = deploy;
const pct = (v: bigint) => `${fmt(v * 100n, 7)}%`;

// ?vault=C… lets a card of another vault of this app pay; the money still goes to the same merchant.
const paywallFor = (vaultId: string) => createPaywall({
  requirements: {
    scheme: X402_SCHEME, network: X402_NETWORK, amount: PRICE, asset: assets.USDC, payTo: v4.merchant, maxTimeoutSeconds: 900,
    extra: { vaultId, relay: "/api/relay", decimals: 7, assetCode: "USDC" },
  },
  description: "Stellar Alpha: live Blend rate report (Testnet)",
  fetchTx: (hash) => fetchTx(server(), hash),
  claim: (hash, resource) => serverStore().claimReceipt(hash, resource),
  async data() {
    const rows = await Promise.all(Object.entries(pools).map(async ([name, pool]) => {
      const r = await poolRates(pool, assets.USDC, assets.XLM);
      return { pool: name, id: pool, usdcBorrowApy: pct(r.borrowApy), xlmSupplyApy: pct(r.collSupplyApy), usdcUtilization: pct(r.debtUtil) };
    }));
    return { report: "stellar-alpha", network: "Testnet", at: new Date().toISOString(), pools: rows };
  },
});

export async function GET(req: Request) {
  const asked = new URL(req.url).searchParams.get("vault");
  if (asked && !(await isPrivateVault(asked).catch(() => false))) return Response.json({ error: "not a private card vault of this app" }, { status: 404 });
  return paywallFor(asked ?? v4.vault)(req);
}
