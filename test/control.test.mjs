// Pure rule tests for proof of control (hand-made transaction lists, not live zecd).
import { planRefunds, refundMemo } from "../src/control.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { findControlProof, rejectDuplicateCommitments, controlMemo } from "../src/control.mjs";

const R = "utest1registrar";
const ctx = { registrarAddress: R, snapshotHeight: 100, round: "r1" };
const tx = (o = {}) => ({ category: "send", status: "mined", address: R, blockheight: 150, memoStr: controlMemo("r1", "12345"), txid: "t1", ...o });

test("a valid payment after the snapshot proves control", () => {
  const r = findControlProof([tx()], ctx);
  assert.equal(r.ok, true); assert.equal(r.commitment, "12345");
});
test("a viewing-key holder who cannot spend has no send, so no proof", () => {
  assert.equal(findControlProof([{ category: "receive", status: "mined", address: R, blockheight: 150, memoStr: controlMemo("r1", "1") }], ctx).ok, false);
});
test("payment at or before the snapshot height does not count", () => {
  assert.equal(findControlProof([tx({ blockheight: 100 })], ctx).ok, false);
  assert.equal(findControlProof([tx({ blockheight: 90 })], ctx).ok, false);
});
test("payment to a different address does not count", () => {
  assert.equal(findControlProof([tx({ address: "utest1someoneelse" })], ctx).ok, false);
});
test("memo from another round (replay) does not count", () => {
  assert.equal(findControlProof([tx({ memoStr: controlMemo("r0", "12345") })], ctx).ok, false);
});
test("unmined payment does not count", () => {
  assert.equal(findControlProof([tx({ status: "waiting" })], ctx).ok, false);
});
test("malformed memo does not count", () => {
  assert.equal(findControlProof([tx({ memoStr: "zpv1|r1|12x45" })], ctx).ok, false);
  assert.equal(findControlProof([tx({ memoStr: "hello" })], ctx).ok, false);
});
test("the same commitment sent twice is fine, two different commitments is ambiguous", () => {
  assert.equal(findControlProof([tx(), tx({ txid: "t2" })], ctx).ok, true);
  assert.equal(findControlProof([tx(), tx({ txid: "t2", memoStr: controlMemo("r1", "999") })], ctx).ok, false);
});
test("one commitment claimed by two wallets is rejected for both", () => {
  const res = rejectDuplicateCommitments({ a: { ok: true, commitment: "7" }, b: { ok: true, commitment: "7" }, c: { ok: true, commitment: "8" } });
  assert.equal(res.a.ok, false); assert.equal(res.b.ok, false); assert.equal(res.c.ok, true);
});

test("refund plan: only accepted wallets, each proof tx at most once", () => {
  const accepted = { alice: { proofTxid: "aa" }, bob: { proofTxid: "bb" }, carol: {} };
  assert.deepEqual(planRefunds(accepted, {}), [{ wallet: "alice", proofTxid: "aa" }, { wallet: "bob", proofTxid: "bb" }]);
  assert.deepEqual(planRefunds(accepted, { aa: "refundtx" }), [{ wallet: "bob", proofTxid: "bb" }]);
  assert.deepEqual(planRefunds({}, {}), []);
  assert.equal(refundMemo("r1", "aa"), "zpv1-refund|r1|aa");
});
