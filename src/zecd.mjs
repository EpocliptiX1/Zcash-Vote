// Minimal zecd JSON-RPC client + historical balance reconstruction.
// zecd has NO "balance at height" call, so we rebuild it from the transaction list.
// STATUS: written from zecd's documentation. Not yet run against a real zecd (see docs/ZCASH_FEASIBILITY.md).

export async function rpc(method, params = [], { url = "http://127.0.0.1:18232", user, pass, wallet } = {}) {
  const endpoint = wallet ? `${url.replace(/\/$/, "")}/wallet/${wallet}` : url;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "content-type": "text/plain;",
      authorization: "Basic " + Buffer.from(`${user}:${pass}`).toString("base64"),
    },
    body: JSON.stringify({ jsonrpc: "1.0", id: "snap", method, params }),
  });
  const body = await res.json();
  if (body.error) throw new Error(`zecd ${method}: ${body.error.message} (code ${body.error.code})`);
  return body.result;
}

// Page through z_listtransactions( count, from, includeWatchonly ).
export async function listAllTransactions(opts, pageSize = 200) {
  const all = [];
  for (let from = 0; ; from += pageSize) {
    const page = await rpc("z_listtransactions", [pageSize, from, true], opts);
    all.push(...page);
    if (page.length < pageSize) return all;
  }
}

// Balance (in zatoshi, as BigInt) at block height N, from a list of wallet transactions.
// Counts only mined transactions at or below N. Receives add, sends subtract.
// KNOWN LIMITS (documented, unverified against real data): change outputs are hidden in history,
// and fees on sends are not modelled. Cross-check with getbalances when nothing happened after N.
export function balanceAtHeight(txs, height) {
  let zat = 0n;
  for (const t of txs) {
    if (t.status && t.status !== "mined") continue;
    if (typeof t.blockheight !== "number" || t.blockheight > height) continue;
    const a = BigInt(t.amountZat ?? Math.round(Math.abs(t.amount) * 1e8));
    const abs = a < 0n ? -a : a;
    if (t.category === "receive") zat += abs;
    else if (t.category === "send") zat -= abs;
  }
  return zat < 0n ? 0n : zat;
}

// Exact version: also subtracts the network fee of every send, once per transaction.
// z_listtransactions does not include fees; gettransaction does (verified on testnet: fee = -0.0001).
// `feeOf(txid)` must return the fee in zatoshi (BigInt, positive).
export async function balanceAtHeightExact(txs, height, feeOf) {
  let zat = balanceAtHeight(txs, height);
  const feeTxids = new Set();
  for (const t of txs) {
    if (t.category !== "send") continue;
    if (t.status && t.status !== "mined") continue;
    if (typeof t.blockheight !== "number" || t.blockheight > height) continue;
    feeTxids.add(t.txid);
  }
  for (const txid of feeTxids) zat -= await feeOf(txid);
  return zat < 0n ? 0n : zat;
}

// Fee lookup against a running zecd wallet (gettransaction returns fee as a negative TAZ amount).
export const zecdFeeLookup = (opts) => async (txid) => {
  const t = await rpc("gettransaction", [txid], opts);
  return BigInt(Math.round(Math.abs(t.fee ?? 0) * 1e8));
};

// Weight used in the voting circuit: whole units of 0.01 TAZ (1_000_000 zatoshi).
export const toWeight = (zat) => zat / 1_000_000n;
