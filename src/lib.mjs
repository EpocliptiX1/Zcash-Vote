// Node wrapper around the browser-safe core: adds file paths for the circuit artifacts and keeps the old API.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { proveBallotWith, verifyBallotWith, tallyWith } from "./core.mjs";

export * from "./core.mjs";

const ROOT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
export const WASM = path.join(ROOT_DIR, "build/ballot_js/ballot.wasm");
export const ZKEY = path.join(ROOT_DIR, "build/ballot.zkey");
export const VKEY = path.join(ROOT_DIR, "build/verification_key.json");
const vkey = () => JSON.parse(fs.readFileSync(VKEY, "utf8"));

export const proveBallot = (args) => proveBallotWith({ wasm: WASM, zkey: ZKEY }, args);
export const verifyBallot = (ballot, ctx) => verifyBallotWith(vkey(), ballot, ctx);
export const tally = (ballots, ctx) => tallyWith(vkey(), ballots, ctx);
