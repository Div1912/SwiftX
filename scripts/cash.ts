// npm run cash: how much USDC is saved in the biggest places on Stellar Mainnet and how much cash is there to pay it
// out, read from the contracts (sdk/cash.ts, the same code as the app's /leave page). Add an address to check it.
import { cashSnapshot, mySavings } from "../sdk/cash";

const usd = (v: bigint) => `$${(Number(v) / 1e7).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const account = process.argv[2];
if (account) {
  const mine = await mySavings(account);
  if (!mine.length) console.log("No savings in the places SWITCH reads.");
  for (const m of mine) console.log(`${m.name}: holds ${usd(m.saved)}, could take out ${usd(m.payable)} now`);
} else {
  const s = await cashSnapshot();
  console.log(`Stellar Mainnet, ledger ${s.ledger}`);
  for (const p of s.places) console.log(`${p.name.padEnd(46)} saved ${usd(p.saved).padStart(12)}   cash ${usd(p.cash).padStart(12)}`);
  console.log("The last two keep their money inside the Blend pool, so those three share the same cash.");
}
