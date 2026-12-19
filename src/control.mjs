// Proof of control: a wallet proves it holds spending keys by SENDING a tiny shielded payment to the
// registrar's address with a memo that carries the voter's commitment C = Poseidon(secret).
// The registrar sees that outgoing payment through the voter's viewing key (UFVK). A UFVK cannot spend,
// so a viewing-key holder who does not control the wallet cannot produce such a payment.

export const MEMO_PREFIX = "zpv1";
export const PROOF_AMOUNT_TAZ = 0.0001;

export const controlMemo = (round, commitment) => `${MEMO_PREFIX}|${round}|${commitment}`;

// Decide, from one wallet's transaction list, which commitment (if any) the wallet proved control for.
// Returns { ok:true, commitment, txid, blockheight } or { ok:false, reason }.
// Rules (all must hold for a payment to count):
//  - category "send", status "mined"
//  - recipient address == the registrar's address
//  - mined strictly AFTER the snapshot height (so it can never change the snapshot balance)
//  - memo is exactly zpv1|<round>|<digits> for THIS round (stops replay from another round)
//  - if the wallet sent several different valid commitments, reject as ambiguous
export function findControlProof(txs, { registrarAddress, snapshotHeight, round }) {
  const re = new RegExp(`^${MEMO_PREFIX}\\|${round.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\|(\\d+)$`);
  const hits = [];
  for (const t of txs) {
    if (t.category !== "send" || t.status !== "mined") continue;
    if (t.address !== registrarAddress) continue;
    if (typeof t.blockheight !== "number" || t.blockheight <= snapshotHeight) continue;
    const m = re.exec(t.memoStr ?? "");
    if (m) hits.push({ commitment: m[1], txid: t.txid, blockheight: t.blockheight });
  }
  if (!hits.length) return { ok: false, reason: "no valid proof-of-control payment found" };
  const distinct = new Set(hits.map((h) => h.commitment));
  if (distinct.size > 1) return { ok: false, reason: "ambiguous: several different commitments were sent" };
  return { ok: true, ...hits[0] };
}

// Across wallets: the same commitment may not be claimed by two wallets (that would let one secret
// carry the weight of two wallets, or hide a duplicate).
export function rejectDuplicateCommitments(results) {
  const byC = new Map();
  for (const [wallet, r] of Object.entries(results)) if (r.ok) byC.set(r.commitment, [...(byC.get(r.commitment) ?? []), wallet]);
  for (const wallets of byC.values()) if (wallets.length > 1) for (const w of wallets) results[w] = { ok: false, reason: "commitment claimed by more than one wallet" };
  return results;
}

// ---- Refund of the proof-of-control payment (registrar side) ----
// After a wallet is ACCEPTED (control proven, weight > 0) the registrar can send the payment amount back to
// an address of that same wallet. Rules: only accepted wallets; each proof tx is refunded at most once
// (idempotent across re-runs); rejected or ambiguous wallets are NOT refunded. The voter pays the network fee
// of the original payment; the registrar pays the fee of the refund.
export const REFUND_MEMO_PREFIX = "zpv1-refund";
export const refundMemo = (round, proofTxid) => `${REFUND_MEMO_PREFIX}|${round}|${proofTxid}`;

// accepted: { wallet: { proofTxid, ... } } (registrations.private.json); done: { proofTxid: refundTxid }
// returns [{ wallet, proofTxid }] still to refund
export function planRefunds(accepted, done = {}) {
  const out = [];
  for (const [wallet, a] of Object.entries(accepted ?? {})) {
    if (!a?.proofTxid) continue;
    if (done[a.proofTxid]) continue;
    out.push({ wallet, proofTxid: a.proofTxid });
  }
  return out;
}
