// REGISTRAR side: read each voter wallet's shielded balance AT the snapshot height from a running zecd.
// usage: ZECD_RPC_PASSWORD=... node scripts/snapshot.mjs --height 4762088 --wallets alice,bob [--user zec] [--url http://127.0.0.1:18232]
// output: weights.json  { height, unit, weights: { alice: 12, ... } }   (weight unit = 0.01 TAZ)
import fs from "node:fs";
import { rpc, listAllTransactions, balanceAtHeightExact, zecdFeeLookup, toWeight } from "../src/zecd.mjs";

const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const height = Number(arg("height"));
const wallets = (arg("wallets") ?? "").split(",").filter(Boolean);
if (!height || !wallets.length) { console.error("need --height N --wallets a,b"); process.exit(1); }
const base = { url: arg("url", "http://127.0.0.1:18232"), user: arg("user", "zec"), pass: process.env.ZECD_RPC_PASSWORD };

const out = { height, unit: "0.01 TAZ", weights: {}, details: {} };
for (const wallet of wallets) {
  const opts = { ...base, wallet };
  const info = await rpc("getblockchaininfo", [], opts);
  if (info.blocks < height) throw new Error(`wallet ${wallet} is only synced to ${info.blocks}, snapshot height ${height} is not reached yet`);
  const txs = await listAllTransactions(opts);
  const zat = await balanceAtHeightExact(txs, height, zecdFeeLookup(opts));
  out.weights[wallet] = Number(toWeight(zat));
  out.details[wallet] = { zatoshi: zat.toString(), transactionsSeen: txs.length };
  console.log(`${wallet}: ${zat} zatoshi at height ${height} -> weight ${out.weights[wallet]}`);
}
fs.writeFileSync("weights.json", JSON.stringify(out, null, 2));
console.log("wrote weights.json");
