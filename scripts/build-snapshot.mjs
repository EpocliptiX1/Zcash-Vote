// REGISTRAR side: turn the collected public leaves into the published snapshot (root + leaves).
// usage: node scripts/build-snapshot.mjs <snapshotHeight> leaf1 leaf2 ...   -> writes snapshot.json
import fs from "node:fs";
import { buildTree } from "../src/lib.mjs";
const [height, ...leaves] = process.argv.slice(2);
const tree = await buildTree(leaves.map(BigInt));
fs.writeFileSync("snapshot.json", JSON.stringify({ height: Number(height), root: tree.root.toString(), leaves }, null, 2));
console.log("snapshot root:", tree.root.toString());
process.exit(0);
