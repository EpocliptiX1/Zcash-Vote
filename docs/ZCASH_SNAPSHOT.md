# Zcash snapshot step: what was built and verified (testnet, Dec 19 2026)

This documents **what was actually run**, not what the docs promise. Dev machine: Windows 11, Node 24, Rust 1.100.1, zecd 0.11.0-rc1.

## What it does
Reads each voter's **shielded testnet balance at snapshot block N** from their viewing key, and turns it into the `weight` used by the voting circuit.

```
voter wallets (spending keys stay with the voter)
      | each voter gives the registrar their testnet UFVK  (uviewtest1...)
      v
registrar zecd  (watch-only wallets, light mode via testnet.zec.rocks)
      | scripts/snapshot.mjs  --height N   -> weights.json
      v
voters: scripts/join.mjs <weight>  -> private secret + public leaf
registrar: scripts/build-snapshot.mjs  -> Merkle root (published)
voters: ballots (zero-knowledge)  -> scripts/verify.mjs (anyone recounts)
```

## Verified results (real testnet data)
| Check | Result |
|---|---|
| zecd builds on Windows | Yes (`cargo install zecd --version 0.11.0-rc1 --locked`, about 3 min) |
| zecd 0.10.0 works on current testnet | **No**: refuses to sync, does not know NU8 (branch id 42e13092). Use 0.11.0-rc1 |
| Reach testnet via `server = "zecrocks"` (testnet.zec.rocks:443) | Yes, tip about 4762060 |
| Watch-only wallet from UFVK (`init --ufvk`) sees receives, spends and **change** | Yes. Registrar's alice matched alice's own spending wallet (0.0548 TAZ) |
| Historical balance by summing `z_listtransactions` | Matches zecd's own balance at the tip, and gave sensible values at earlier heights |
| Fees | `z_listtransactions` omits them; `gettransaction` returns `fee`. Subtracted once per tx in `balanceAtHeightExact` |
| Full pipeline on real balances | weights alice 5, bob 5, carol 2 at block 4762106 -> 3 anonymous ballots -> YES 7 / NO 5, recounted by `scripts/verify.mjs` |

Saved outputs: `examples/testnet-run/` (`weights.json`, `snapshot.json`, `ballots.json`).

Test wallets: alice received 0.125 TAZ from the faucet (block 4762088), sent 0.05 to bob (block 4762101) and 0.02 to carol (block 4762106). Each send cost a 0.0001 fee.

Snapshot at 4762101 -> alice 7490000 zat (weight 7), bob 5000000 (5), carol 0. At 4762106 -> alice 5480000 (5), bob 5000000 (5), carol 2000000 (2).

## Runbook (Windows PowerShell)
```powershell
$env:Path += ";$env:USERPROFILE\.cargo\bin"
$env:ZECD_RPC_PASSWORD = 'local-test-only'      # local-only demo password, change it
# 1. registrar datadir with one watch-only wallet per voter UFVK
zecd --datadir .registrar --testnet --server zecrocks --rpcuser zec init --ufvk "<uviewtest1...>" --birthday <height-before-first-funding> --wallet alice
# .registrar\zecd.toml must contain: network="test", [backend] server="zecrocks", [rpc] port=18233 user="zec",
#   [health] port=9234, and an empty [wallets.<name>] section per voter
zecd --datadir .registrar run                  # leave running
# 2. snapshot
node scripts/snapshot.mjs --height <N> --wallets alice,bob,carol --url http://127.0.0.1:18233
# 3. demo vote + recount
node scripts/vote-from-snapshot.mjs alice=yes bob=no carol=yes
node scripts/verify.mjs
```
Creating a spending test wallet: `zecd --datadir <dir> --testnet --server zecrocks --rpcuser zec init --wallet <name>`; export its key with `export-ufvk`.

## Gotchas found the hard way
1. **One spending wallet per zecd daemon.** Voters' spending wallets need separate datadirs; the registrar uses watch-only wallets.
2. **Birthday must be before the first funding block**, or the wallet never scans it. (First attempt used the current tip and missed the faucet payment; fixed by restoring with an earlier birthday.)
3. **Faucets:**
   - `faucet.testnet.valargroup.dev`: `POST /api/claim {"address": "..."}`, no captcha, 0.125 TAZ, one per IP per 24h. **Worked.**
   - `fauzec.com` API: reported `confirmed` with a txid and block height, but the txid was **never visible** on testnet.zec.rocks (`No such mempool or blockchain transaction`) and nothing arrived. Do not rely on it.
4. Funds land in the pool called **ironwood** (Orchard-key notes). Fine, zecd reads it.
5. A fresh change note shows as `immature` in `getbalances` until it has confirmations; add `trusted + untrusted_pending + immature` when you want a total.
6. `circom2` (WASM) only writes outputs when run from inside the circuit folder; `npm run build` already handles it.
7. Spending needs about 10 confirmations on a third-party receipt (about 2.5 min on testnet) and 3 on own change.

## Privacy and trust: what this step reveals
- Giving the registrar a **UFVK shows it the wallet's full history**: incoming AND outgoing payments, amounts and memos. This is much more than the balance. Use fresh wallets for voting.
- A viewing key proves you can **see** a wallet, not that you **control** it. This is now handled by a memo payment, see [PROOF_OF_CONTROL.md](PROOF_OF_CONTROL.md).
- The weight (floor of balance / 0.01 TAZ) appears in each ballot.
- Historical balance is reconstructed from the transaction list, not read from chain state. It matched on this small history. Large histories, shielding/unshielding, and wallets with spends of unmatched notes are untested.
