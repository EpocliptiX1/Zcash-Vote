// Tests the balance ARITHMETIC only, on hand-made transaction lists. This is NOT a test against real zecd.
import test from "node:test";
import assert from "node:assert/strict";
import { balanceAtHeight, balanceAtHeightExact, toWeight } from "../src/zecd.mjs";

const tx = (category, zat, blockheight, status = "mined") => ({ category, amountZat: String(zat), blockheight, status });

test("counts receives at or below the snapshot height only", () => {
  const txs = [tx("receive", 100_000_000, 10), tx("receive", 50_000_000, 20), tx("receive", 70_000_000, 21)];
  assert.equal(balanceAtHeight(txs, 20), 150_000_000n);
});
test("subtracts sends made before the snapshot, ignores later ones", () => {
  const txs = [tx("receive", 100_000_000, 10), tx("send", 30_000_000, 15), tx("send", 10_000_000, 25)];
  assert.equal(balanceAtHeight(txs, 20), 70_000_000n);
});
test("ignores unmined transactions", () => {
  assert.equal(balanceAtHeight([tx("receive", 5, 10, "waiting")], 20), 0n);
});
test("weight is in units of 0.01 TAZ", () => {
  assert.equal(toWeight(250_000_000n), 250n);
});

test("exact balance subtracts each send's fee once, only for sends at or below the height", async () => {
  const mk = (category, zat, blockheight, txid) => ({ category, amountZat: String(zat), blockheight, status: "mined", txid });
  const txs = [mk("receive", 12_500_000, 10, "r"), mk("send", -5_000_000, 20, "s1"), mk("send", -2_000_000, 30, "s2"), mk("send", -1_000_000, 30, "s2")];
  const fee = async () => 10_000n;
  assert.equal(await balanceAtHeightExact(txs, 25, fee), 7_490_000n);          // one send + one fee
  assert.equal(await balanceAtHeightExact(txs, 30, fee), 12_500_000n - 8_000_000n - 20_000n); // s2 has two outputs but ONE fee
});
