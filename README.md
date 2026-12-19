# Zcash Private Vote

**Challenge:** Governance & Coordination (also targeting the Unstoppable "coinholder voting" challenge)
**Team / roles:** Damir (lead: direction, testnet runs, review, demo video and voice-over); Claude by Anthropic (AI coding assistant: circuit, code, web app, docs; see AI assistance below). Project name in the demo: VoteZ.
**License:** MIT
**Demo video (≤3 min):** https://drive.google.com/file/d/1W8xkeCnK-dGlKKALs35aVUC59_tWrPOg/view?usp=sharing
**Network:** Zcash **testnet** (TAZ) only, no real money. `npm run demo` uses simulated weights.
**Status:** two working builds of the same idea. **Path A** is an interactive web app, end to end. **Path B** (`valar-delegation/`) is a Rust/Halo2 zero-knowledge version with no registrar, run on real testnet data from the command line.

## Problem and users
Cryptocurrency communities decide things by letting coin holders vote, weighted by holdings.
On Zcash most holdings are shielded, so a normal weighted vote forces holders to either reveal balances or move funds.
This project lets holders vote **anonymously**, **once**, **weighted by a snapshot balance**, with a result **anyone can verify**. Users: DAOs, grant committees and any Zcash community that wants a real stake-weighted vote without exposing who holds or votes what.

## Two builds
| | Path A: web app | Path B: zero-knowledge, no registrar |
|---|---|---|
| Proof system | Groth16 (circom, runs in the browser) | Halo2 (Valar Group circuits, Rust) |
| Who decides eligibility | A registrar reads wallets through viewing keys | Nobody: a ZK proof over Zcash's own note tree |
| Election key | Not needed (ballots are public, identities hidden) | Dealer-free 3-of-5 threshold key; ballots encrypted |
| Interface | Join, Vote, Recount in the browser | Command line (`tally`), result shown in the web ZK tab |
| Data | Real testnet snapshot of 3 wallets + saved examples | Real testnet chain (1,608,699 shielded commitments) |

## Path A: how it works
1. A snapshot at block height N fixes each voter's weight W (read from Zcash). Each voter has a private `secret` and shows only `C = Poseidon(secret)`.
2. Each voter proves they control their wallet by sending a tiny shielded payment to the registrar with `C` in the memo.
3. The registrar publishes a Merkle tree of `leaf = Poseidon(C, W)`, computed with the snapshot weight (voters cannot inflate it), and its root R.
4. To vote, the voter creates a Groth16 zero-knowledge proof in the browser of: "my leaf is in R, my weight is W, I vote X on proposal P, and my tag is `Poseidon(secret, P)`".
5. Anyone verifies each ballot's proof, rejects repeated tags (double votes), and adds up W per choice. The Recount tab does this in the browser, so the server's count is never taken on trust.

## Path B: zero-knowledge voting with no registrar (`valar-delegation/`)
Path B removes the registrar. Eligibility is proven in zero knowledge against Zcash's own note tree, and ballots are encrypted so only a threshold of trustees can open the total.

Built on Valar Group's open-source Halo2 circuits (`voting-circuits`, `zcash_voting`). Our own code (`scan`, `prove`, `tally`) is the glue that makes them run on real testnet data:
1. **Chain scan.** Reads every testnet block from Ironwood activation (height 4,134,570) and collects all 1,608,699 shielded commitments and nullifiers at height 4,762,335, checking the commitment count against the chain's own tree size at every block.
2. **ZKP1, delegation.** The voter proves "I hold unspent shielded notes worth at least one ballot" without revealing which notes or how much. The proof is 11,328 bytes, made in 0.64 s. The circuit counts whole ballots of 0.125 TAZ.
3. **ZKP2, vote.** The voter spends their vote-authority note once, and the choice is split into 16 El Gamal-encrypted shares. Weight and choice stay hidden.
4. **ZKP3, share reveal.** Each share is revealed with a membership proof, not linked to the voter.
5. **Threshold tally.** Ciphertexts are summed per choice and decrypted with a dealer-free 3-of-5 key (Feldman verifiable secret sharing). The full key is never held by anyone; any 3 trustees can decrypt, 2 cannot.

Saved run (`examples/zk-tally/report.json`, about 10 s): 3 voters, 48 share reveals proved and verified, **YES 2 / NO 2, equal to the plaintext count**. A second vote from the same voter is rejected, and a reveal with a flipped choice is rejected.

Scope, stated plainly: the real wallet in this run is one voter (alice). The other two voters are labelled `[SIMUL]` and use synthetic notes, because our other test wallets hold less than one ballot and the faucet allows one claim per day. The five trustees run in one process, so this demonstrates the cryptography, not five separate people. We build the note, nullifier and vote trees locally rather than running Valar's chain. The web app's ZK tab displays the saved report; it does not run Path B live. Full detail and reproduction steps: `valar-delegation/README.md`, `docs/VALAR_SPIKE.md`.

## Zcash integration: what comes from where
| Guarantee | Comes from |
|---|---|
| Weights reflect real holdings (Path A) | Zcash testnet chain, read by the registrar from each voter's viewing key with zecd (`scripts/snapshot.mjs`). Verified on 3 test wallets, see `docs/ZCASH_SNAPSHOT.md` |
| Voter controls the wallet (Path A) | A tiny shielded memo payment to the registrar, seen through the viewing key (`docs/PROOF_OF_CONTROL.md`). The registrar can refund it |
| Ballot anonymity, one-vote-per-holder, tamper-proof weights and choices (Path A) | This app's zero-knowledge circuit (BN254 / Groth16) |
| Eligibility from real unspent shielded notes, with no registrar (Path B) | Halo2 delegation proof against Zcash's Ironwood note commitment tree and spent-nullifier tree |
| Secret ballots, count only revealed in total (Path B) | El Gamal encryption under a 3-of-5 threshold key |

## Privacy model
| Who | Learns |
|---|---|
| The public, from published ballots | The total per choice, and each ballot's weight in Path A. Not who cast which ballot, and not which wallet it came from |
| The registrar (Path A) | Which wallets joined, and their balance history (it reads them with viewing keys). Not how anyone voted: ballots carry a proof, not an identity |
| The server hosting ballots (Path A) | Nothing it can use to change a ballot, forge one or count one twice (each is checked by proof). It could leave ballots out, so compare the snapshot root with the published one |
| Trustees (Path B) | Nothing alone. Any 3 together can open the summed tally |
| A voter's second device or browser | Nothing new: the same secret gives the same tag, so a repeat vote is rejected. Two secrets from one wallet get both disqualified |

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
`npm test` runs 24 tests (5 balance arithmetic and 10 proof-of-control and refund rules, both on hand-made transaction lists; 9 on the proofs, including weight inflation): correct weighted tally, double vote rejected, per-proposal nullifiers, inflated weight rejected, flipped choice rejected, non-member cannot vote, wrong snapshot root rejected, ballots contain no secrets.

## Limitations and next steps
- Path A needs a trusted registrar for eligibility. Path B is the answer to that, but is not yet in the web app.
- `npm run demo` weights are simulated. The testnet snapshot path is real but tested on 3 small test wallets, and historical balance is rebuilt from the transaction list, so very large histories are untested.
- Proof of control costs the voter 0.0001 TAZ + network fee. The registrar can return the 0.0001 TAZ with `npm run refund-control` (dry run by default, `--send` to send). It was run live on testnet once: sent, received with the right memo, not repeated on re-run. It is not part of the web demo.
- Splitting funds over several wallets gives each wallet its own weight; the total is the same, as is normal for stake-weighted voting. Each ballot's weight is public in Path A, which can fingerprint very large holders.
- Trusted setup is a single-party dev setup, so it is not production safe. The Path A circuit does not verify Zcash's own proofs; Zcash decides weights only.
- Next: run Path B from the web app, add a second real Path B voter after the faucet cooldown, and spread the trustees across machines.

## Existing work and AI assistance
Built during the hackathon. **AI assistance:** the plan, the circom circuit, the JavaScript and Rust code, the web app and the documentation were written by Claude (Anthropic) working with the team in an agentic coding tool; the team directed the design, ran the testnet steps and reviewed the results. Everything claimed above was run, and unverified or simulated parts are labelled.

Third-party code and services:
- circom / circomlib, snarkjs, circomlibjs (Path A proofs).
- zecd (zecrocks) for reading the Zcash testnet wallet.
- **Valar Group's open-source `voting-circuits` and `zcash_voting`** (MIT / Apache-2.0, https://github.com/valargroup): the Halo2 delegation, vote and share-reveal circuits used in Path B. They are NOT copied into this repo: `valar-delegation/` is our own glue (chain scan, tree building, tally, threshold key) that depends on them. See `valar-delegation/README.md` to reproduce.
- Zcash testnet faucet (faucet.testnet.valargroup.dev) for test coins.
