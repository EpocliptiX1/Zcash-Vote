# Proof of control and weight binding (built and verified on testnet, Dec 19 2026)

Two holes in the first version of the snapshot step are closed here.

## Hole 1: a viewing key shows a wallet, it does not prove you own it
Anyone holding a voter's viewing key (UFVK) could register as that voter. A viewing key can see payments but **cannot spend**.

**Fix:** the voter **sends a tiny shielded payment** (0.0001 TAZ plus the 0.0001 network fee) to the registrar's address, with the memo
`zpv1|<round>|<C>` where `C = Poseidon(secret)` is the voter's public commitment.
Spending needs the spending key, so only the real wallet can make this payment. The registrar sees the outgoing payment through the viewing key
(address, memo, block height, status are all visible; verified on testnet) and accepts it only if ALL of these hold:

| Rule | Why |
|---|---|
| category `send`, status `mined` | it really happened |
| recipient == the registrar's address | cannot reuse a payment to someone else |
| mined **after** the snapshot height | the payment cannot change the snapshot balance |
| memo is exactly `zpv1|<this round>|<digits>` | no replay from another round, no junk |
| a wallet that sent two different commitments is rejected | ambiguity |
| one commitment on two wallets is rejected for both | a secret cannot carry two wallets' weight |

## Hole 2: the voter could claim any weight
The first version let the voter compute `leaf = Poseidon(secret, weight)` themselves, so they could put a bigger weight in their own leaf.
**Fix (circuit change):** `C = Poseidon(secret)`, and `leaf = Poseidon(C, weight)` is computed by the **registrar** from the weight it read from Zcash.
The voter only ever shows `C`. The ballot proves knowledge of the `secret` behind `C`; the registrar cannot link a ballot's nullifier to `C` without the secret.
Test: `a voter cannot claim more weight than the registrar put in the tree`.

## Runbook (after the snapshot step in ZCASH_SNAPSHOT.md)
```powershell
$env:ZECD_RPC_PASSWORD='local-test-only'
# registrar: receiving address (any wallet it controls); publish it with the round name
# voter (once the snapshot block is mined):
node scripts/join.mjs --out .voters/alice-secret.json
node scripts/prove-control.mjs --wallet alice --port 18232 --secret .voters/alice-secret.json --registrar-address <R> --round astana-demo-1
# registrar (after the payments are mined):
node scripts/verify-control.mjs --wallets alice,bob,carol --registrar-address <R> --round astana-demo-1 --proposal 1   # writes snapshot.json (public)
# voter: tell them their weight; they cast
node scripts/cast-vote.mjs --secret .voters/alice-secret.json --weight 5 --choice yes
# anyone
node scripts/verify.mjs
```

## Results
| Check | Result |
|---|---|
| memo payment accepted by z_sendmany, visible to the watch-only registrar with recipient, memo, height | **Yes** |
| 3 wallets prove control, registrar accepts all, weights 5/5/2 from the Zcash snapshot | **Yes** |
| Round with no matching payment | all rejected |
| Wrong recipient address | rejected |
| Voter claims weight 500 instead of 2 | cannot build a ballot (leaf not in tree) |
| Real votes + independent recount | YES 7, NO 5 |
| Rules unit-tested (9 tests, hand-made lists) | pass; total suite 23 tests |

## What this still does NOT give you
- **The registrar can see the proof payment**, so it knows which wallet registered which commitment `C`. It cannot link a ballot to `C` without the voter's secret, but if the registrar and the tally operator collude AND the secret leaks, anonymity is gone. Keep secrets private.
- **It costs the voter 0.0002 TAZ** (payment + fee) and requires sending funds once. That is a small deviation from "vote without sending funds". It could be returned by the registrar.
- **The registrar still sees the wallet's full history** through the viewing key.
- **Weights are public per ballot**; small voters with a unique weight can be fingerprinted.
- **Timing:** the payment must be mined after the snapshot block, so registration opens only after the snapshot.
- **No identity or uniqueness:** one person with many wallets gets many votes. This is stake-weighted voting.
- The circuit still runs on BN254 with a dev-only trusted setup.
- Tested with 3 wallets and one round. The registrar is a script, not a hardened service.


## Refund

The payment can be returned. After `verify-control` accepts a wallet, the registrar runs
`node scripts/refund-control.mjs --round <round> --registrar-port <port> --registrar-wallet <name>` (add `--send` to really send;
without it the script only prints what it would do). It sends 0.0001 TAZ to a fresh address of the voter's own wallet
(taken from the voter's watch-only wallet), with memo `zpv1-refund|<round>|<proof txid>`.

Rules (tested in `test/control.test.mjs`): only accepted wallets are refunded; each proof transaction is refunded at most once
(`refunds.private.json` records it, so re-running is safe); wallets rejected as ambiguous or duplicate are not refunded.
The voter keeps paying the network fee of the original payment; the registrar pays the fee of the refund.
Status: the rules are unit-tested, and the live path was run once on Zcash testnet: a spending wallet (acting as registrar) refunded 0.0001 TAZ to a fresh address of a watch-only voter wallet; the voter's wallet received it with memo `zpv1-refund|selftest|selftest-proof-0001` (mined at block 4762881); re-running refunded nothing a second time.
