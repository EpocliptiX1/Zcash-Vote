# valar-delegation: a real zero-knowledge eligibility proof on Zcash testnet

Our own glue code (about 250 lines of Rust) around Valar Group's open-source `voting-circuits` and `zcash_voting` (MIT / Apache-2.0, https://github.com/valargroup). Their Halo2 delegation circuit (ZKP1) proves, without revealing which notes or what amount: the notes are in the Ironwood note commitment tree, are NOT spent (nullifier non-membership in an indexed Merkle tree), and sum to a number of ballots.

What the glue does (the part Valar's deployment normally gets from a Cosmos chain and PIR servers):
1. `scan`: reads every testnet block from Ironwood's start (height 4,134,570) via lightwalletd and collects all Ironwood commitments (1,608,699 at height 4,762,335) and nullifiers. It checks the commitment count against the chain's own tree size at every block.
2. `prove`: builds the 32-level commitment tree and the 29-level nullifier tree locally, rebuilds the wallet's notes from the zecd wallet database (checking each rebuilt note commitment equals the one on chain), skips spent notes, and produces and verifies the Halo2 proof.

## Result (Dec 19 2026, real testnet wallet)
Two real unspent notes (0.0544 + 0.125 TAZ), one proof: 11,328 bytes, created in 0.64 s, verified against the locally built roots. The three earlier notes of the same wallet were correctly found to be spent.

Findings along the way:
- The circuit counts whole ballots of 0.125 TAZ (12,500,000 zat). A wallet below that cannot produce a valid proof (a single 0.0544 TAZ note failed the range check, as designed).
- The roots are built by us, not by Valar's vote chain. This shows the proof works on real testnet data; it is not their live round.
- Proof outputs are hidden commitments. Turning them into a counted tally still needs their vote and share-reveal circuits and chain.

## Reproduce
```
git clone https://github.com/valargroup/zcash_voting
cp -r valar-delegation zcash_voting/zpv-elig      # add "zpv-elig" to the workspace members
cargo build --release -p zpv-elig
target/release/scan 4134570 <height> chain.bin
ZPV_MNEMONIC="<testnet seed phrase>" target/release/prove chain.bin <zecd data.sqlite>
```
Testnet seed only. Never use a real wallet's phrase.

## Full tally (`tally`): all three Valar circuits, locally, no registrar
`tally` chains Valar's three circuits end to end and prints a count:
1. ZKP1 delegation: each voter proves unspent testnet balance and creates a hidden vote-authority note (VAN).
2. ZKP2 vote proof: the VAN is spent in a Poseidon vote-commitment tree; the choice is split into 16 El Gamal-encrypted shares under the election-authority key. Weight and choice stay hidden. A VAN can only be spent once (nullifier).
3. ZKP3 share reveal: each encrypted share is revealed with a membership proof, without linking it to the voter.
4. Tally: ciphertexts are summed per choice and decrypted with a 3-of-5 threshold key (below), then a discrete log of a small number.

Run on Dec 19 2026 (about 10 s after the chain data is loaded):
```
[REAL ] alice: delegation proof verified against the testnet roots (1 ballots, amount not revealed)
[SIMUL] bob:   delegation proof verified against a SYNTHETIC tree (2 ballots)
[SIMUL] carol: delegation proof verified against a SYNTHETIC tree (1 ballots)
... vote proofs verified; second vote by alice => REJECTED; reveal with flipped choice => REJECTED
[TALLY] 48 share reveals proved and verified
YES: 2   NO: 2      (matches the plaintext expectation)
```
Honest limits:
- Only alice is a real chain-backed voter. Our other test wallets hold less than one ballot (0.125 TAZ), and the faucet allows one claim per network per day, so bob and carol here are SIMULATED with synthetic notes in a throwaway tree. Output labels them.
- Threshold key: 5 trustees generate the election key together with no dealer (Feldman verifiable secret sharing); any 3 can decrypt the summed tally, and the full secret key is never held or computed. The check run shows trustees {1,3,5} and {2,4,5} agree and 2 trustees cannot decrypt. Limits: the trustees are simulated in one process, so this shows the maths, not separate people; there is no complaint handling for a cheating dealer beyond detecting bad shares. Revealed shares still expose share amounts (not who sent them, and the choice is public per share anyway) to a colluding 3 trustees.
- We do not run Valar's Cosmos chain or PIR servers. The commitment tree, nullifier tree and vote tree are built locally by us.
- Voters and the authority run in one process: this is a protocol demonstration, not a deployed service.

Usage: `tally <chain.bin> <name>|<wallet data.sqlite>|<ENVVAR holding testnet mnemonic>|<choice 1=YES,2=NO> [--sim name:zatoshi:choice ...]`
