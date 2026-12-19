# Zcash snapshot step: feasibility findings

> **UPDATE (same day): RESOLVED.** zecd 0.11.0-rc1 builds on Windows and works. See [ZCASH_SNAPSHOT.md](ZCASH_SNAPSHOT.md) for what was actually verified. The text below is the original pre-build research, kept for the record; its Windows/Rust blockers no longer apply.

Written during Build Weekend, Dec 19 2026. **Everything below comes from reading docs. Nothing here has been run yet**, unless marked "verified on this machine".

## Goal
Get each voter's **shielded testnet balance at a snapshot block height N**, from their viewing key, so it can become the `weight` in `leaf = Poseidon(secret, weight)`.

## This machine (verified)
| Tool | Present? |
|---|---|
| Node 24, npm, git, Python 3.14 | yes |
| Rust (`cargo`, `rustc`) | **no** |
| C++ build tools (MSVC `cl`) | **no** (Rust on Windows needs them) |
| Docker | **no** |
| WSL | **no** (command exists, no distro installed) |
| winget | yes |
| Free disk | about 191 GB |

## Tool options

### A. zecd (recommended) - https://zecd.org, github.com/zecrocks/zecd
- Wallet server on librustzcash. **Bitcoin-style JSON-RPC over HTTP**, so it is easy to call from Node.
- **Testnet: yes** (`--testnet`, RPC port 18232).
- **UFVK watch-only import: yes**: `zecd --datadir ./watch --testnet init --ufvk "uviewtest1..." --birthday <height>`.
- **Light mode via lightwalletd**: opt-in; `testnet.zec.rocks:443` is the public testnet server. By default zecd wants its own Zebra full node, which is too heavy for a hackathon, so light mode is required.
- Methods that matter: `z_listtransactions` (returns `pool`, `amountZat`, `blockheight`, `memoStr`, category send/receive), `listtransactions`, `gettransaction`, `getbalances`.
- **No balance-at-height parameter.** The docs say zcashd's `asOfHeight` does not exist here.
  - Workaround (my inference, NOT documented or verified): sum receives minus sends with `blockheight <= N` from `z_listtransactions`. Change outputs and fees need care. Cross-check against `getbalances` when no transactions happen after N.
- **Install: the blocker.** Docs list only Linux binaries and Docker. `cargo install zecd` needs Rust 1.97+. Whether it builds on Windows is **unconfirmed**.

### B. zcash-devtool (official, github.com/zcash/zcash-devtool)
- `wallet init-fvk` imports a UFVK (needs a seed fingerprint and HD index), `-n test` for testnet, `-s zecrocks` for the testnet server. Has `sync` and `balance`.
- No prebuilt binaries; **requires Rust**. Walkthrough shows no note listing with heights.

### C. zingo-cli (github.com/zingolabs/zingolib)
- `--viewkey <UFVK> --birthday <H> --chain testnet`. Has `balance`. No confirmed Windows binary, no confirmed per-note heights.

### D. ChainSafe WebZjs
- Has `create_account_view_ufvk`, testnet support. Built for **browsers**, needs a **gRPC-web proxy** (the docs say `zec.rocks` direct will not work). Node support unconfirmed. Not a good fit.

### E. Write our own scanner in Node
Needs Orchard note decryption (Pallas curve, trial decryption of compact blocks over gRPC). Far too much for this timebox. Rejected.

## Testnet resources
- Server: `https://testnet.zec.rocks` (port 443). Confirmed by ZKool docs.
- Faucets: `fauzec.com` (1 TAZ/day per address, captcha in the UI, accepts unified and sapling testnet addresses and a memo; has an API `POST /api/v1/claim`), `faucet.testnet.valargroup.dev` (0.125 TAZ/day per IP; JS app, behavior not fully known).
- Explorer: `testnet.zecblock.com` (from ZKool docs, not opened).
- Wallet to create test voters: **ZKool** (`hhanh00.github.io/zkool2`). Testnet is chosen **per database at creation** and cannot be changed later. Imports and exports viewing keys. The exact UFVK export screen is unconfirmed.
- Key prefixes: testnet UFVK `uviewtest1...`, UIVK `uivktest1...`. A **UIVK** shows incoming payments only; a **UFVK** also shows outgoing, so use UFVK to compute a balance correctly.
- Zingo, Zodl, Unstoppable: testnet and UFVK export **unconfirmed**.

## Decision
Use **zecd in light mode** as the balance reader, called over JSON-RPC from Node. It is the only option with a clean API, per-transaction block heights and UFVK watch-only.

**The blocker is installing it on this Windows machine.** Options, in order:
1. Install Rust + Microsoft C++ Build Tools (via winget/rustup), then `cargo install zecd` (or build from source). Several GB, 15-40 min. Unconfirmed that it builds on Windows.
2. Enable WSL2 + Ubuntu, then use the prebuilt Linux zecd binary. Needs admin rights and a reboot.
3. Skip real balances: use the **fallback** below.

## Fallback (if zecd cannot be installed in time)
Registration-by-payment: each voter sends a small testnet payment to a registrar testnet address with the leaf hash in the memo. The weight is the amount sent (or a tier). It is real Zcash usage (shielded memo plus payment), but weaker than "weight = holdings". The README must state this plainly. Reading incoming memos still needs a wallet that can show them (ZKool or zecd).

## Open questions to settle by actually trying
1. Does `cargo install zecd` build on Windows?
2. Does `z_listtransactions` on a watch-only wallet show spends, and are change outputs hidden?
3. How long does a light-mode sync from a recent birthday take on `testnet.zec.rocks`?
4. Does ZKool export a `uviewtest1...` key easily?
