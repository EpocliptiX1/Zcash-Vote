import test from "node:test";
import assert from "node:assert/strict";
import { randomSecret, makeLeaf, makeCommitment, leafFromCommitment, buildTree, proveBallot, verifyBallot, tally } from "../src/lib.mjs";

const mk = async () => {
  const voters = [50n, 10n, 25n].map((w) => ({ weight: w, secret: randomSecret() }));
  const tree = await buildTree(await Promise.all(voters.map((v) => makeLeaf(v.secret, v.weight))));
  return { voters, tree };
};
const cast = (v, tree, i, choice, proposalId = 1) =>
  proveBallot({ secret: v.secret, weight: v.weight, tree, index: i, proposalId, choice });

test("valid ballots are counted with the right weights", async () => {
  const { voters, tree } = await mk();
  const b = [await cast(voters[0], tree, 0, 1), await cast(voters[1], tree, 1, 0)];
  const r = await tally(b, { root: tree.root, proposalId: 1 });
  assert.equal(r.for, 50n); assert.equal(r.against, 10n); assert.equal(r.rejected.length, 0);
});

test("double vote on the same proposal is rejected", async () => {
  const { voters, tree } = await mk();
  const b = [await cast(voters[0], tree, 0, 1), await cast(voters[0], tree, 0, 0)];
  const r = await tally(b, { root: tree.root, proposalId: 1 });
  assert.equal(r.accepted, 1); assert.match(r.rejected[0].reason, /duplicate/);
});

test("same voter CAN vote on a different proposal (nullifiers are per-proposal)", async () => {
  const { voters, tree } = await mk();
  const a = await cast(voters[0], tree, 0, 1, 1), c = await cast(voters[0], tree, 0, 1, 2);
  assert.notEqual(a.publicSignals[0], c.publicSignals[0]);
});

test("inflating the weight in the public signals breaks the proof", async () => {
  const { voters, tree } = await mk();
  const b = await cast(voters[1], tree, 1, 1);
  b.publicSignals[4] = "1000000";
  assert.equal((await verifyBallot(b, { root: tree.root, proposalId: 1 })).reason, "invalid proof");
});

test("flipping the choice after proving breaks the proof", async () => {
  const { voters, tree } = await mk();
  const b = await cast(voters[0], tree, 0, 1);
  b.publicSignals[3] = "0";
  assert.equal((await verifyBallot(b, { root: tree.root, proposalId: 1 })).reason, "invalid proof");
});

test("a voter NOT in the snapshot cannot produce a valid ballot", async () => {
  const { tree } = await mk();
  const outsider = { weight: 999n, secret: randomSecret() };
  await assert.rejects(cast(outsider, tree, 0, 1)); // witness generation fails: not in tree
});

test("ballot for a different snapshot root is rejected", async () => {
  const { voters, tree } = await mk();
  const other = await mk();
  const b = await cast(voters[0], tree, 0, 1);
  assert.equal((await verifyBallot(b, { root: other.tree.root, proposalId: 1 })).reason, "wrong snapshot root");
});

test("ballots contain no secret, index or name", async () => {
  const { voters, tree } = await mk();
  const b = await cast(voters[0], tree, 0, 1);
  const s = JSON.stringify(b);
  assert.ok(!s.includes(voters[0].secret.toString()));
});

test("a voter cannot claim more weight than the registrar put in the tree", async () => {
  const secret = randomSecret();
  const C = await makeCommitment(secret);
  const tree = await buildTree([await leafFromCommitment(C, 5n)]); // registrar says weight 5
  await assert.rejects(proveBallot({ secret, weight: 500n, tree, index: 0, proposalId: 1, choice: 1 })); // voter claims 500
  const ok = await proveBallot({ secret, weight: 5n, tree, index: 0, proposalId: 1, choice: 1 });
  assert.equal(ok.publicSignals[4], "5");
});
