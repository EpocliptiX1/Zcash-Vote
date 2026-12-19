# Saved testnet run (Dec 19 2026)

- `weights.json`: weights read from the Zcash testnet at snapshot block 4762106 (alice 5, bob 5, carol 2; unit 0.01 TAZ).
- `snapshot.json`: the PUBLIC tree after proof of control (3 leaves, root). Proof-of-control payments were mined at blocks 4762163-4762164.
- `ballots.json`: the 3 anonymous ballots. Recount: `node scripts/verify.mjs examples/testnet-run/snapshot.json examples/testnet-run/ballots.json` -> YES=7 NO=5.

The ballots verify only against the circuit keys built by `npm run build` on the SAME machine run (the dev setup uses fixed entropy, so a rebuild on another machine gives the same keys only if the toolchain output is identical). If `verify` says "invalid proof" after a rebuild, regenerate the run following docs/PROOF_OF_CONTROL.md.
