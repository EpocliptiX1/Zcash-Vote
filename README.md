# Zcash Private Vote

**Challenge:** Governance & Coordination (also targeting the Unstoppable "coinholder voting" challenge)
**Team / roles:** _TODO before submitting: list each member and role (e.g. Damir: lead; teammate: backup project)_
**License:** MIT
**Network:** Zcash **testnet** (TAZ) only, no real money. `npm run demo` uses simulated weights.
**Status:** hackathon prototype. Path A (web app, trusted registrar) is interactive end to end. Path B (`valar-delegation/`, no registrar) is a verified command-line research prototype.

## Problem and users
Cryptocurrency communities decide things by letting coin holders vote, weighted by holdings.
On Zcash most holdings are shielded, so a normal weighted vote forces holders to either reveal balances or move funds.
This project lets holders vote **anonymously**, **once**, **weighted by a snapshot balance**, with a result **anyone can verify**.

## How it works
1. A snapshot at block height N fixes each voter's weight W (read from Zcash). Each voter has a private `secret` and shows only `C = Poseidon(secret)`.
2. Each voter proves they control their wallet by sending a tiny shielded payment to the registrar with `C` in the memo.
3. The registrar publishes a Merkle tree of `leaf = Poseidon(C, W)`, computed with the snapshot weight (voters cannot inflate it), and its root R.
4. To vote, the voter creates a Groth16 zero-knowledge proof of: "my leaf is in R, my weight is W, I vote X on proposal P, and my tag is `Poseidon(secret, P)`".
5. Anyone verifies each ballot's proof, rejects repeated tags (double votes), and adds up W per choice.

## Zcash integration: what comes from where
| Guarantee | Comes from |
|---|---|
| Weights reflect real holdings | Zcash testnet chain, read by the registrar from each voter's viewing key with zecd (`scripts/snapshot.mjs`). Verified on 3 test wallets, see `docs/ZCASH_SNAPSHOT.md` |
| Ballot anonymity, one-vote-per-holder, tamper-proof weights and choices | This app's zero-knowledge circuit (BN254 / Groth16) |
| Voter controls the wallet | A tiny shielded memo payment to the registrar, seen through the viewing key (`docs/PROOF_OF_CONTROL.md`) |
| Eligibility of registered leaves | Trusted registrar (limitation) |

## Zero-knowledge track (experimental, Rust)
`valar-delegation/` runs Valar Group's open-source Halo2 circuits on real Zcash testnet data: a voter proves unspent shielded balance without revealing which notes or how much, casts an encrypted vote, and a decrypted tally is produced. It removes the registrar's view of wallet history for that voter, but is a command-line demo with a single election-authority key, not part of the web app. See `valar-delegation/README.md` and `docs/VALAR_SPIKE.md`.

## Install and run
```
npm install
npm run build   # compiles circuits/ballot.circom and runs a LOCAL dev trusted setup
npm run demo    # simulated weights, no Zcash needed
npm test
```
Real testnet snapshot (needs Rust and zecd 0.11.0-rc1): follow `docs/ZCASH_SNAPSHOT.md`, then `docs/PROOF_OF_CONTROL.md` (join, prove-control, verify-control, cast, verify). A saved run is in `examples/testnet-run/`.
Requires Node 20+. Rust is NOT needed for the voting circuit (WASM circom compiler); it is only needed to build zecd for the Zcash snapshot step.

## Web app
`npm run web:seed`, `npm run build:web`, `npm run web -- --registrar-address <addr>`, then open http://127.0.0.1:8080. Join, vote (proof made in the browser) and recount (every proof checked in the browser). See `docs/WEB_APP.md`.

## Tests
`npm test` runs 23 tests (5 balance arithmetic and 9 proof-of-control rules, both on hand-made transaction lists; 9 on the proofs, including weight inflation): correct weighted tally, double vote rejected, per-proposal nullifiers, inflated weight rejected, flipped choice rejected, non-member cannot vote, wrong snapshot root rejected, ballots contain no secrets.

## Limitations (honest)
- `npm run demo` weights are simulated. The testnet snapshot path is real but tested only on 3 small test wallets.
- Proof of control costs the voter a tiny payment (0.0001 TAZ + fee) to the registrar. The registrar can send the 0.0001 TAZ back to the same wallet with `npm run refund-control` (dry run by default, `--send` to send; the original network fee is not returned). The refund script is unit-tested and was run once live on testnet (sent, received with the right memo, and not repeated on re-run); it is not part of the web demo. See `docs/PROOF_OF_CONTROL.md`.
- Trust assumption: the registrar learns each voter's wallet history (via the viewing key). The public learns nothing about who voted what. Removing this assumption needs a zero-knowledge proof over Zcash's note tree; we studied the open-source Valar Group implementation of that and explain why we did not adopt it in `docs/VALAR_SPIKE.md`.
- Splitting funds over several wallets gives each wallet its own weight; the total is the same, as is normal for stake-weighted voting.
- Historical balance is rebuilt from the transaction list (not from chain state); large or complex histories are untested.
- The registrar is trusted for eligibility (Path A).
- Each ballot's weight is public, which can fingerprint very large holders.
- Dev-only single-party trusted setup; not production safe.
- The circuit does not verify Zcash's own proofs; Zcash is used to decide weights only.

## Existing work and AI assistance
Built during the hackathon. **AI assistance:** the plan, the circom circuit, the JavaScript and Rust code, the web app and the documentation were written by Claude (Anthropic) working with the team in an agentic coding tool; the team directed the design, ran the testnet steps and reviewed the results. Everything claimed above was run, and unverified or simulated parts are labelled.

Third-party code and services:
- circom / circomlib, snarkjs, circomlibjs (Path A proofs).
- zecd (zecrocks) for reading the Zcash testnet wallet.
- **Valar Group's open-source `voting-circuits` and `zcash_voting`** (MIT / Apache-2.0, https://github.com/valargroup): the Halo2 delegation, vote and share-reveal circuits used in Path B. They are NOT copied into this repo: `valar-delegation/` is our own glue (chain scan, tree building, tally, threshold key) that depends on them. See `valar-delegation/README.md` to reproduce.
- Zcash testnet faucet (faucet.testnet.valargroup.dev) for test coins.
