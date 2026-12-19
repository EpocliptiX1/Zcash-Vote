// VOTER side: make a private secret and its PUBLIC commitment C = Poseidon(secret).
// usage: node scripts/join.mjs [--out file]  -> writes voter-secret.json (PRIVATE, never commit) and prints {"commitment": "..."}
// The weight is NOT chosen by the voter: the registrar computes leaf = Poseidon(C, weight) from the Zcash snapshot.
import fs from "node:fs";
import { randomSecret, makeCommitment } from "../src/lib.mjs";
const secret = randomSecret();
const commitment = await makeCommitment(secret);
const out = process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : "voter-secret.json";
fs.writeFileSync(out, JSON.stringify({ secret: secret.toString(), commitment: commitment.toString() }, null, 2));
console.log(JSON.stringify({ commitment: commitment.toString() }));
process.exit(0);
