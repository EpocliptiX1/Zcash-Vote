// ANYONE: recount from the two public files. usage: node scripts/verify.mjs [snapshot.json] [ballots.json]
import fs from "node:fs";
import { tally } from "../src/lib.mjs";
const snap = JSON.parse(fs.readFileSync(process.argv[2] ?? "snapshot.json", "utf8"));
const ballots = JSON.parse(fs.readFileSync(process.argv[3] ?? "ballots.json", "utf8"));
const res = await tally(ballots, { root: BigInt(snap.root), proposalId: snap.proposalId });
console.log(`Verified ${res.accepted} ballots against root ${snap.root.slice(0, 14)}... (testnet block ${snap.height})`);
console.log(`YES=${res.for}  NO=${res.against}`);
if (res.rejected.length) console.log("Rejected:", JSON.stringify(res.rejected));
process.exit(0);
