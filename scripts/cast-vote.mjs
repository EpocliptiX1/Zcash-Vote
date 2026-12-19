// VOTER side: cast an anonymous ballot. Needs your secret file, the weight the registrar told you, and the public snapshot.json.
// usage: node scripts/cast-vote.mjs --secret .voters/alice-secret.json --weight 5 --choice yes [--snapshot snapshot.json] [--ballots ballots.json]
// The ballot is appended to ballots.json (the public bulletin board). It contains no name, address or index.
import fs from "node:fs";
import { buildTree, leafFromCommitment, proveBallot } from "../src/lib.mjs";

const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const { secret, commitment } = JSON.parse(fs.readFileSync(arg("secret"), "utf8"));
const weight = BigInt(arg("weight"));
const choice = arg("choice") === "yes" ? 1 : 0;
const snap = JSON.parse(fs.readFileSync(arg("snapshot", "snapshot.json"), "utf8"));
const ballotsFile = arg("ballots", "ballots.json");

const myLeaf = (await leafFromCommitment(BigInt(commitment), weight)).toString();
const index = snap.leaves.indexOf(myLeaf);
if (index < 0) { console.error("your leaf is not in the snapshot: wrong weight, or your proof of control was not accepted"); process.exit(1); }
const tree = await buildTree(snap.leaves.map(BigInt));
if (tree.root.toString() !== snap.root) { console.error("snapshot root does not match its leaves"); process.exit(1); }

const ballot = await proveBallot({ secret: BigInt(secret), weight, tree, index, proposalId: snap.proposalId, choice });
const all = fs.existsSync(ballotsFile) ? JSON.parse(fs.readFileSync(ballotsFile, "utf8")) : [];
all.push(ballot);
fs.writeFileSync(ballotsFile, JSON.stringify(all, null, 2));
console.log(`ballot cast (${choice ? "YES" : "NO"}), ${all.length} ballot(s) on the board`);
process.exit(0);
