// DEMO driver: weights.json (real testnet snapshot from scripts/snapshot.mjs) -> tree -> ballots -> tally.
// In a real run each voter runs scripts/join.mjs themselves; here one process plays all voters for the demo.
// usage: node scripts/vote-from-snapshot.mjs  alice=yes bob=no carol=yes
import fs from "node:fs";
import { randomSecret, makeLeaf, buildTree, proveBallot, tally } from "../src/lib.mjs";

const snap = JSON.parse(fs.readFileSync("weights.json", "utf8"));
const choices = Object.fromEntries(process.argv.slice(2).map((a) => a.split("=")));
const PROPOSAL = 1;

const voters = Object.entries(snap.weights)
  .filter(([, w]) => w > 0)                       // zero-weight wallets are not eligible
  .map(([name, w]) => ({ name, weight: BigInt(w), secret: randomSecret() }));
console.log(`Snapshot at Zcash testnet block ${snap.height}; eligible voters:`, voters.map((v) => `${v.name}(${v.weight})`).join(", "));

const tree = await buildTree(await Promise.all(voters.map((v) => makeLeaf(v.secret, v.weight))));
const ballots = [];
for (const [i, v] of voters.entries()) {
  const choice = choices[v.name] === "yes" ? 1 : 0;
  ballots.push(await proveBallot({ secret: v.secret, weight: v.weight, tree, index: i, proposalId: PROPOSAL, choice }));
  console.log(`  ${v.name} voted ${choice ? "YES" : "NO"} (ballot has no name)`);
}
// Public files: anyone can recount from these two.
fs.writeFileSync("snapshot.json", JSON.stringify({ height: snap.height, proposalId: PROPOSAL, root: tree.root.toString() }, null, 2));
fs.writeFileSync("ballots.json", JSON.stringify(ballots, null, 2));
const res = await tally(ballots, { root: tree.root, proposalId: PROPOSAL });
console.log(`Tally: YES=${res.for} NO=${res.against}  accepted=${res.accepted} rejected=${res.rejected.length}`);
process.exit(0);
