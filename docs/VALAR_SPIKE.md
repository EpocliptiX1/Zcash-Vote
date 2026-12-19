# Spike: could we replace the trusted registrar with a real Zcash ZK proof?

Question: our registrar reads each voter's balance with a viewing key, so it sees that voter's wallet history. Valar Group publishes open-source Halo2 circuits for "shielded voting" that prove a Zcash balance without revealing it. Can we use them?

Time-boxed spike, Dec 19 2026. Code read: `valargroup/voting-circuits`, `valargroup/zcash_voting` (third-party, not copied into this repo).

## What we confirmed
- `voting-circuits` builds on this Windows machine in about 1.5 minutes.
- Its real delegation proof test (Halo2, K=12) passes here: proof creation and verification round trip in about 1 second (`cargo test --release --lib delegation::prove -- --include-ignored`).
- The circuit proves, without revealing amounts: the note exists in the Ironwood note commitment tree, the note's nullifier is not in the spent-nullifier tree (indexed Merkle tree), and the total value, with per-round alternate nullifiers so a note counts once.
- Our zecd wallet DB already stores what a note witness needs (`ironwood_received_notes` rho, rseed, diversifier, value, tree position; `ironwood_tree_shards`).

## Why we did not adopt it (no-go)
1. **It is a whole protocol, not a library.** The delegation proof outputs a hidden vote-authority commitment. Turning it into a counted weight needs their vote-proof and share-reveal circuits, a Cosmos chain (`svoted`) with validator key generation and threshold decryption, a PIR service for nullifier non-membership, and a coordinator. Our Groth16/BN254 ballots cannot consume a Halo2/Pallas proof. Taking only their first circuit would give a proof we cannot turn into a tally without trusting someone again.
2. **Their live testnet chain is not usable by us.** Their staging vote chain is anchored to testnet at snapshot height 4,245,460. Our wallets were funded around block 4.75M, so they hold no eligible notes at that snapshot, and creating a new round needs the vote manager's signing key, which we do not have.
3. **Building the missing inputs ourselves** (scan every testnet Ironwood nullifier into an indexed Merkle tree, derive witnesses from the wallet DB, run our own vote chain) is several days of Rust plus Go infrastructure work, not a hackathon-weekend task for one person.

## Decision
Keep the working registrar design and be explicit about it. Future work: Valar's delegation proof as the registration step, with their ballot layer, would remove the registrar's view of wallet history. We credit their open-source work for showing this is possible.

## Update: we tried anyway, and the first piece works
We wrote our own scanner and prover glue (`valar-delegation/`, see its README). On Dec 19 2026 it produced a real Halo2 delegation proof from real testnet notes of our wallet and verified it in 0.64 s, using nullifier and commitment trees we built ourselves from 1.6 million Ironwood commitments scanned from testnet. The Valar tally chain is still not part of our app, so the votes remain Groth16 ballots. See the README there for exactly what is and is not proven.

## Update 2: the full tally runs
`valar-delegation/src/tally.rs` chains Valar's delegation, vote-proof and share-reveal circuits and tallies the votes locally with one election-authority key (replacing their chain and validator key ceremony). First end-to-end run: YES 2, NO 2, matching the plaintext; double votes and flipped-choice reveals are rejected. One voter (alice) is backed by real testnet notes, the other two are simulated because our other wallets hold less than one ballot (0.125 TAZ) and the faucet allows one claim per day. See `valar-delegation/README.md`.

## Update 3: threshold election key
The single election-authority key was replaced by a dealer-free 3-of-5 threshold key (Feldman VSS). The tally is decrypted by combining partial decryptions from any 3 trustees; the run verifies that two different trustee subsets agree and that 2 trustees cannot decrypt. Trustees are simulated in one process in the demo.
