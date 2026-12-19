// REGISTRAR side: for each wallet, check proof of control, then build the public snapshot tree.
// leaf = Poseidon(C, weight) where weight comes from weights.json (the Zcash snapshot), NOT from the voter.
// usage: ZECD_RPC_PASSWORD=... node scripts/verify-control.mjs --wallets alice,bob,carol --registrar-address utest1... \
//          --round astana-1 --proposal 1 [--url http://127.0.0.1:18233]
// writes: snapshot.json (PUBLIC: height, round, root, leaves) and registrations.private.json (registrar only: wallet <-> commitment)
import fs from "node:fs";
import { listAllTransactions } from "../src/zecd.mjs";
import { findControlProof, rejectDuplicateCommitments } from "../src/control.mjs";
import { buildTree, leafFromCommitment } from "../src/lib.mjs";

const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const wallets = (arg("wallets") ?? "").split(",").filter(Boolean);
const R = arg("registrar-address"), round = arg("round"), proposalId = Number(arg("proposal", "1"));
const base = { url: arg("url", "http://127.0.0.1:18233"), user: "zec", pass: process.env.ZECD_RPC_PASSWORD };
const snap = JSON.parse(fs.readFileSync(arg("weights", "weights.json"), "utf8"));

let results = {};
for (const wallet of wallets) {
  const txs = await listAllTransactions({ ...base, wallet });
  results[wallet] = findControlProof(txs, { registrarAddress: R, snapshotHeight: snap.height, round });
}
results = rejectDuplicateCommitments(results);

const leaves = [], accepted = {};
for (const [wallet, r] of Object.entries(results)) {
  const weight = snap.weights[wallet] ?? 0;
  if (!r.ok) { console.log(`REJECTED ${wallet}: ${r.reason}`); continue; }
  if (weight <= 0) { console.log(`SKIPPED  ${wallet}: control proven but snapshot weight is 0`); continue; }
  const leaf = await leafFromCommitment(BigInt(r.commitment), BigInt(weight));
  leaves.push(leaf);
  accepted[wallet] = { commitment: r.commitment, weight, leaf: leaf.toString(), proofTxid: r.txid, proofHeight: r.blockheight };
  console.log(`ACCEPTED ${wallet}: control proven by tx ${r.txid.slice(0, 12)}... at block ${r.blockheight}; weight ${weight}`);
}
const tree = await buildTree(leaves);
fs.writeFileSync("snapshot.json", JSON.stringify({ height: snap.height, round, proposalId, root: tree.root.toString(), leaves: leaves.map(String) }, null, 2));
fs.writeFileSync("registrations.private.json", JSON.stringify(accepted, null, 2));
console.log(`snapshot.json written: ${leaves.length} eligible voters, root ${tree.root.toString().slice(0, 14)}...`);
process.exit(0);
