// Browser-safe core (no Node APIs): Poseidon, commitments, snapshot tree, proving, verifying, tally.
// Used by both Node (src/lib.mjs adds file paths) and the web app (bundled with esbuild).
import { buildPoseidon } from "circomlibjs";
import * as snarkjs from "snarkjs";

export const DEPTH = 10; // must match circuits/ballot.circom (1024 voters)

let _poseidon;
export async function getPoseidon() {
  if (!_poseidon) _poseidon = await buildPoseidon("bn128");
  return _poseidon;
}
export const H = async (...xs) => {
  const p = await getPoseidon();
  return p.F.toObject(p(xs.map((x) => BigInt(x))));
};

// A voter's private secret (31 random bytes, below the field size).
export function randomSecret() {
  const b = new Uint8Array(31);
  globalThis.crypto.getRandomValues(b);
  return BigInt("0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(""));
}

// C = Poseidon(secret): the voter's public commitment, shown to the registrar (never the secret).
export const makeCommitment = (secret) => H(secret);

// leaf = Poseidon(C, weight). The REGISTRAR computes this from C and the weight read from the Zcash snapshot.
export const leafFromCommitment = (commitment, weight) => H(commitment, weight);

// Convenience for tests/demos where one process plays the voter.
export const makeLeaf = async (secret, weight) => leafFromCommitment(await makeCommitment(secret), weight);

// Fixed-depth Poseidon Merkle tree. Empty leaves are 0.
export async function buildTree(leaves) {
  if (leaves.length > 2 ** DEPTH) throw new Error("too many voters for tree depth");
  const layers = [leaves.map(BigInt)];
  let zero = 0n;
  for (let d = 0; d < DEPTH; d++) {
    const cur = layers[d], next = [];
    for (let i = 0; i < Math.max(1, Math.ceil(cur.length / 2)); i++) {
      next.push(await H(cur[2 * i] ?? zero, cur[2 * i + 1] ?? zero));
    }
    layers.push(next);
    zero = await H(zero, zero);
  }
  return { layers, root: layers[DEPTH][0] };
}

export async function getProof(tree, index) {
  const pathElements = [], pathIndices = [];
  let idx = index, zero = 0n;
  for (let d = 0; d < DEPTH; d++) {
    const layer = tree.layers[d];
    pathElements.push(layer[idx ^ 1] ?? zero);
    pathIndices.push(idx & 1);
    idx >>= 1;
    zero = await H(zero, zero);
  }
  return { pathElements, pathIndices };
}

// Create an anonymous ballot. `wasm` and `zkey` are file paths (Node) or URLs (browser).
export async function proveBallotWith({ wasm, zkey }, { secret, weight, tree, index, proposalId, choice }) {
  const { pathElements, pathIndices } = await getProof(tree, index);
  const input = {
    secret: secret.toString(),
    pathElements: pathElements.map(String),
    pathIndices: pathIndices.map(String),
    root: tree.root.toString(),
    proposalId: String(proposalId),
    choice: String(choice),
    weight: String(weight),
  };
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, wasm, zkey);
  // publicSignals order: [nullifier, root, proposalId, choice, weight]
  return { proof, publicSignals };
}

// Verify ONE ballot against the expected snapshot root and proposal.
export async function verifyBallotWith(vkey, ballot, { root, proposalId }) {
  const [nullifier, bRoot, bProposal, choice, weight] = ballot.publicSignals;
  if (bRoot !== root.toString()) return { ok: false, reason: "wrong snapshot root" };
  if (bProposal !== String(proposalId)) return { ok: false, reason: "wrong proposal" };
  const valid = await snarkjs.groth16.verify(vkey, ballot.publicSignals, ballot.proof);
  if (!valid) return { ok: false, reason: "invalid proof" };
  return { ok: true, nullifier, choice: Number(choice), weight: BigInt(weight) };
}

// Public tally: anyone can re-run this on the published ballots.
export async function tallyWith(vkey, ballots, { root, proposalId }) {
  const seen = new Set();
  const totals = { 0: 0n, 1: 0n };
  const rejected = [];
  let accepted = 0;
  for (const [i, b] of ballots.entries()) {
    const r = await verifyBallotWith(vkey, b, { root, proposalId });
    if (!r.ok) { rejected.push({ i, reason: r.reason }); continue; }
    if (seen.has(r.nullifier)) { rejected.push({ i, reason: "duplicate vote (same nullifier)" }); continue; }
    seen.add(r.nullifier);
    totals[r.choice] += r.weight;
    accepted++;
  }
  return { accepted, rejected, against: totals[0], for: totals[1] };
}

// Find the weight a voter was given: the registrar's leaf is Poseidon(C, weight), so try weights until one is in the list.
export async function findMyWeight(commitment, leaves, maxWeight = 100000) {
  const set = new Map(leaves.map((l, i) => [l.toString(), i]));
  for (let w = 1; w <= maxWeight; w++) {
    const leaf = (await leafFromCommitment(commitment, w)).toString();
    if (set.has(leaf)) return { weight: w, index: set.get(leaf) };
  }
  return null;
}
