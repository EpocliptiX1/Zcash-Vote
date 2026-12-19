// End-to-end demo with SIMULATED snapshot weights (see README: Zcash snapshot step is not wired yet).
import { randomSecret, makeLeaf, buildTree, proveBallot, tally } from "../src/lib.mjs";

const voters = [
  { name: "Alice", weight: 50n },
  { name: "Bob", weight: 10n },
  { name: "Carol", weight: 25n },
  { name: "Dave", weight: 5n },
].map((v) => ({ ...v, secret: randomSecret() }));

const PROPOSAL = 1;
console.log("1) Snapshot: building the voter tree (leaf = Poseidon(secret, weight))");
const tree = await buildTree(await Promise.all(voters.map((v) => makeLeaf(v.secret, v.weight))));
console.log("   snapshot root:", tree.root.toString().slice(0, 20) + "...");

console.log("2) Voting (each proof takes about a second)");
const choices = [1, 0, 1, 0]; // Alice yes, Bob no, Carol yes, Dave no
const ballots = [];
for (const [i, v] of voters.entries()) {
  ballots.push(await proveBallot({ secret: v.secret, weight: v.weight, tree, index: i, proposalId: PROPOSAL, choice: choices[i] }));
  console.log(`   ${v.name} cast a ballot (the ballot does not contain their name)`);
}
console.log("3) Alice tries to vote again:");
ballots.push(await proveBallot({ secret: voters[0].secret, weight: voters[0].weight, tree, index: 0, proposalId: PROPOSAL, choice: 0 }));

console.log("4) Public tally:");
const res = await tally(ballots, { root: tree.root, proposalId: PROPOSAL });
console.log("   accepted ballots:", res.accepted);
console.log("   rejected:", JSON.stringify(res.rejected));
console.log("   FOR:", res.for.toString(), " AGAINST:", res.against.toString());
process.exit(0);
