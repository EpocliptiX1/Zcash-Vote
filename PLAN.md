# PLAN: Private Coinholder Voting for Zcash

Track: **Governance & Coordination** (also eligible for the Unstoppable sponsor challenge #6, "coinholder voting").
Deadline: **Sun Dec 20, 2026, 23:59 (UTC+5)**. Judges score the commit hash you submit, so tag it early and keep tagging.

---

## 0. The idea in plain words

Coin holders vote on proposals. A vote counts as much as the ZEC you held at a fixed past block (the **snapshot**).
Three promises:

1. **Private**: nobody can tell which voter cast which ballot, and ballots don't carry names or addresses.
2. **Fair**: one vote per holder per proposal. You cannot inflate your weight or vote twice.
3. **Checkable**: anyone can re-run the tally from the published ballots and get the same answer.

The trick is a **zero-knowledge proof** (the same family of math Zcash uses for shielded payments).
Each ballot proves: "I am one of the people in the snapshot, my weight is W, I vote X, and here is my one-time tag"
without saying who.

---

## 1. Status (what is already DONE, verified by running it)

| Piece | State |
| --- | --- |
| Circuit `circuits/ballot.circom` (Merkle membership + weight + nullifier + choice) | Done. About 6,200 constraints, depth 10 (1,024 voters) |
| Build script (compile circuit, local Groth16 setup) | Done: `npm run build` |
| Library `src/lib.mjs` (tree, prove, verify, tally) | Done |
| Demo `scripts/demo.mjs` (4 voters, repeat vote rejected, tally 75 vs 15) | Done and run |
| Tests `test/ballot.test.mjs` (8 tests incl. attacks) | 8/8 passing |
| Zcash snapshot: real testnet balances at a block height via zecd (`scripts/snapshot.mjs`) | **Done and verified** on 3 test wallets, see `docs/ZCASH_SNAPSHOT.md` |
| Proof of control (memo payment to the registrar) + registrar-computed leaf (no weight inflation) | **Done and verified** on testnet, see `docs/PROOF_OF_CONTROL.md` |
| Web UI (join, vote with in-browser proofs, in-browser recount) | **Done**, see `docs/WEB_APP.md`. Manual test of the secret-file upload still to do |
| README for judges | Draft done, needs final numbers and demo link |

`npm run demo` still uses simulated weights. The snapshot path (`snapshot` -> `vote` -> `verify`) uses real testnet balances. The README must keep saying which is which.

---

## 2. Architecture

```
 Zcash chain (testnet)
        |
        |  scan with voter's viewing key at snapshot height N
        v
 [Registrar] ---- learns each voter's weight W (trusted for eligibility only)
        |   voter sends  leaf = Poseidon(secret, W)   (secret never leaves the voter)
        v
 Snapshot tree (Merkle root R published, leaves public)
        |
        v
 [Voter's browser/CLI]  proves: "my leaf is in R, weight W, vote X, tag T=Poseidon(secret, proposalId)"
        |  anonymous ballot = (proof, R, proposalId, X, W, T)
        v
 [Bulletin board]  (a list of ballots, anyone can read)
        |
        v
 [Anyone]  verifies each proof, drops repeated T, sums W per choice  => result
```

### What each party learns (write this honestly in the README)

| Party | Learns | Does NOT learn |
| --- | --- | --- |
| Registrar | each voter's balance at the snapshot and their identity/viewing key | which ballot is whose (it never sees `secret`, only the leaf) |
| Public / tally | each ballot's weight W and choice | who cast it (hidden among all leaves) |
| Other voters | nothing extra |  |

Known weak spots (be upfront, judges reward honesty):
- **Registrar is trusted for eligibility.** A dishonest registrar could add fake leaves. Mitigation: publish all leaves and the root, publish how weights were derived; future work is a proof directly over Zcash's note tree.
- **Weight W is public in each ballot.** A whale's weight can narrow who they are. Mitigations (in order of effort): bucket weights (round to tiers); then encrypted tally.
- **Dev trusted setup.** `npm run build` makes a single-party Groth16 setup. For production you need a real multi-party ceremony.
- **Curve mismatch.** The circuit runs on BN254. Zcash Sapling uses BLS12-381 and Orchard uses Pallas/Vesta. We do NOT verify Zcash proofs inside our circuit. We only use Zcash to determine weights.

---

## 3. Work breakdown (time-boxed)

Assume you start with about 10-12 hours remaining. Adjust the boxes, never skip the gates.

### Phase 0: Done (see section 1)

### Phase 1: Harden the core (30-45 min)
- [ ] Run `npm run build && npm test && npm run demo` on a clean clone to prove it reproduces.
- [ ] Add a `proposal` object: `{id, title, description, snapshotHeight, opensAt, closesAt}` and have `tally` refuse ballots for another proposal id.
- [ ] Add ballot export/import as JSON so the bulletin board is just a file.
- [ ] Weight bucketing helper (optional): `bucket(w)` rounds to tiers to reduce whale fingerprinting.
- GATE: all tests green, commit, note the commit hash.

### Phase 2: Real Zcash snapshot (the points live here: Use of Zcash = 25%)
**Status: steps 2.1-2.4 DONE (zecd light mode, snapshot, proof of control). Details in `docs/ZCASH_SNAPSHOT.md` and `docs/PROOF_OF_CONTROL.md`.**
Goal: weights come from real shielded balances on **testnet** (TAZ), not made-up numbers.

Step 2.1 Get testnet running (45 min)
- Get a testnet wallet that can export a **unified full viewing key (UFVK)**. Candidates from the guide: Zingo, Zkool, Zodl, Unstoppable. Check which supports testnet + UFVK export.
- Fund 3-5 test wallets from a faucet (guide lists `fauzec.com` and `faucet.testnet.valargroup.dev`). Use different amounts so weights differ. Record the funding tx ids and block heights.

Step 2.2 Pick ONE way to read a balance at height N (decision gate, 30 min max)
- Option A: **zecd** wallet server (`zecd.org`): import UFVK, query balance. Read its docs first; I have not verified its API.
- Option B: **zingo-cli** or another CLI wallet that imports a UFVK in watch-only mode and reports balance.
- Option C: tiny Rust helper on **librustzcash** (`zcash_client_backend` + lightwalletd). Most precise, most work, and Rust is not installed on this machine yet.
- Rule: whichever works first for one wallet wins. Do not compare all three.
- "Balance at height N" must be computed from notes received at or before N and not spent at or before N. If the tool only gives the current balance, freeze the testnet wallets after the snapshot (do not spend) and document that.

Step 2.3 Registrar script `scripts/register.mjs` (45 min)
- Input: a list of `{ufvk, secretCommitment?}` or an interactive CLI.
- For each voter: fetch weight (in zatoshi or rounded to 0.01 TAZ), then compute `leaf = Poseidon(secret, weight)` (the voter computes this locally and sends only the leaf, so the registrar never sees `secret`). Build tree, write `snapshot.json` = `{height, root, leaves}`.
- Voter secrets saved by the voter in a local file (`voter-secret.json`), never committed.

Step 2.4 Proof of control (30 min, pick the cheapest that is honest)
- Problem: giving a viewing key proves you can see a wallet, not that you control it.
- Cheapest honest fix: voter sends a tiny testnet transaction to the registrar's testnet address with a memo containing the leaf hash. The registrar matches memo to viewing key. State clearly this proves control of the funds via a spend.
- If short on time: document it as a limitation and move on.

GATE (important): by the end of Phase 2 you must be able to say "these N testnet wallets hold these balances at block H, here is the snapshot root R, and here are ballots counted against R." If Phase 2 is stuck at hour 3, **cut to the fallback** below and spend the time on Phase 3.

Fallback if Zcash reading fails: voters register by sending a small testnet payment with a memo (the leaf) and the registrar sets weight from the payment amount. The README must say "weight = amount deposited as a registration payment". That is still real Zcash usage, but weaker than "hold-only".

### Phase 3: Make it usable (2-3 hours)
- [ ] Minimal web app (plain HTML + JS is fine) with three screens: Proposal, Cast vote, Results. Proof generation can run in the browser with `snarkjs` using `ballot.wasm` and `ballot.zkey` served as static files (zkey is a few MB).
- [ ] "Verify it yourself" page: paste/load `ballots.json`, recompute the tally in the browser.
- [ ] Show a clear privacy panel: what is public, what is hidden (copy the table from section 2).
- [ ] Demo data seeded from the real testnet snapshot.

### Phase 4: Stretch goals (only if everything above is done)
1. Weight buckets or encrypted tally (hide individual W).
2. Proposal creation UI + time window enforcement.
3. Publish ballots as a Zcash memo or inscription so the bulletin board is on-chain.
4. Voter-side link: vote from Unstoppable/Zodl via claim link (sponsor challenge).
5. Real multi-party setup using `snarkjs zkey contribute` with teammates.

### Phase 5: Submission (last 90 minutes, do not skip)
- [ ] Finish README using the official template (buildz.cash/guides/PROJECT-README-TEMPLATE.md). The draft in `README.md` already follows the required sections.
- [ ] Record the demo video, **max 3 minutes**: problem (20s), snapshot (30s), cast 3 votes (45s), duplicate vote rejected (20s), tally and verification (40s), limitations (25s). No seed phrases or private keys on screen.
- [ ] Post the video as a Telegram message in `t.me/zcashkz/595` and copy the message link.
- [ ] `git rev-parse HEAD` for the full 40-character hash, push to a public GitHub repo, make sure that commit is on GitHub.
- [ ] Fill the form at `buildz.cash/submit` (full name, Luma email, +7 phone, university, challenge, repo URL, commit hash, video link).
- [ ] If entering two challenges, submit the form twice with the same repo, commit and video.
- [ ] Submit with margin before 23:59 (UTC+5) on Dec 20. Aim for 20:00.

---

## 4. Scoring map (what judges want)

| Criterion | Weight | How this project earns it |
| --- | --- | --- |
| Functionality 30% | End-to-end demo that works: tests, scripts, UI. No faked steps. |  |
| Use of Zcash 25% | Phase 2. Weights from real testnet balances; memo-based registration. This is where the project can lose points, so do Phase 2 properly. |  |
| Usefulness & creativity 20% | Real unsolved problem for Zcash governance; relates to Vizor/Zodl coinholder voting work. |  |
| Privacy & security 15% | ZK anonymity, nullifiers, attack tests, and an **honest threat model**. |  |
| Code & docs 10% | Clean README, test suite, comments, reproducible build. |  |

Rule from the guide: complexity alone does not score. A smaller, working, honest project beats an ambitious one that is half-wired.

## 5. Cautions from the guide (obey these)
- Do not present mocked or simulated parts as completed. Label them in README.
- Shielded transactions alone do not give voter eligibility or stop double voting. Our nullifiers solve double voting; the registrar solves eligibility.
- Wallet control does not prove identity.
- Disclose AI assistance and third-party code in the README.
- No secrets, seed phrases, viewing keys or private contact details in the repo or video.
- Testnet only for anything experimental with funds.

## 6. Risks and decisions
| Risk | Likelihood | Response |
| --- | --- | --- |
| Cannot read shielded balance at a height | Medium-high | Fallback in Phase 2; decide at the 3-hour mark |
| Browser proving too slow or large | Low | Node CLI prover; ballots are small (about 1 s proof) |
| Registrar trust criticized | Certain | State it plainly in README; present as known limitation + path to full ZK over note tree |
| Teammates unfamiliar with crypto | Medium | Keep the plain-language explanation up front in README |

## 7. Commands
```
npm install
npm run build     # compile circuit + dev trusted setup (about 1 minute)
npm test          # 8 tests, including attacks
npm run demo      # 4 voters, repeat vote rejected, tally
```
