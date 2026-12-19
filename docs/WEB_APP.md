# Web app

A small local web app for the demo: join, vote, and recount. Plain HTML/CSS/JS, no framework.
**All cryptography runs in the browser** (the same `src/core.mjs` as the Node scripts, bundled with esbuild). The server only stores finished ballots.

## Run it
```powershell
npm install
npm run build        # once: compiles the circuit and runs the dev setup (about 1 minute)
npm run build:web    # once, and after changing src/core.mjs: bundles the browser code
npm run web:seed     # loads the saved testnet snapshot into web-data/ with NO ballots (add --with-ballots to include the 3 saved ones)
npm run web -- --registrar-address <utest1... the registrar's testnet address>
# open http://127.0.0.1:8080
```
The server binds to 127.0.0.1 only. `web-data/` holds `snapshot.json`, `ballots.json`, `proposal.json` (edit the proposal text there).

## Look and feel
Zcash-inspired palette (gold on near-black) so it fits the event. It is **unofficial**: no Zcash logo or marks are used (the icon is a generic shield), the footer and page title say it is an unofficial hackathon project, and the exact official brand colours could not be fetched (z.cash refused the automated request), so the gold is an approximation. Responsive down to phone width, keyboard focus outlines, a skip link, live-region status messages, and reduced-motion support.

## Pages
| Tab | What it does |
|---|---|
| Join | Makes a secret in the browser, shows its public commitment, lets you download the secret file, and shows the exact memo, registrar address, copy buttons, a ZIP-321 payment link and a **QR code** of that link for the proof-of-control payment |
| Vote | Drag and drop (or choose) your secret file. A step list shows: read file, find you in the voter list (your weight is found by checking the public list), make the proof **in the browser** (about a second), send the ballot. Tells you how many voters your ballot hides among |
| Results | Recounts automatically when opened and every 8 s: downloads every ballot, checks every proof **in the browser**, shows the tally with percentages and who leads, rejected ballots, each ballot's anonymous tag, a download button and a copyable command-line check |
| What's private? | Who learns what, and the honest limits |

Server API: `GET /api/info`, `GET /snapshot.json`, `GET /ballots.json`, `POST /api/ballot` (checks the proof and rejects duplicates; body limit 64 KB).

## What was tested (Dec 19 2026)
| Check | Result |
|---|---|
| Page loads, proposal facts from snapshot (block 4762106, 3 voters, root) | Yes |
| Join: commitment, memo and ZIP-321 link generated in the page | Yes |
| In-browser proving: find weight, build tree, make proof, verify, reject a tampered ballot | Yes, about 0.4 s in total (throwaway identity created inside the page) |
| Server: 3 valid ballots accepted; duplicate rejected (409); tampered weight, flipped choice (400, invalid proof); garbage (400) | Yes |
| Results tab recount in the browser of the 3 saved ballots | YES 7, NO 5, all proofs valid |
| **Vote tab with a real secret file upload through the UI** | **NOT tested by me.** The automated browser refused to upload a file whose name looks like a credential (`...-secret.json`). Test it by hand: Vote tab, choose `.voters\alice-secret.json` |

| Polished version: layout, QR code render, auto-recount (YES leads by 2, 58.3%), phone width 375 px with no sideways scroll | Yes, checked in the app's built-in browser |
| Vote tab error state with an identity that is not in the voter list | Shows the error and marks step 2 failed (tested with a throwaway identity, not a real secret) |

## Limits
- The server is a demo bulletin board: a local file, no accounts, no rate limits. Anyone who can reach it can post valid ballots, but only voters in the snapshot can make one.
- The voter list is published in full (`snapshot.json`): it contains leaf hashes, no names or addresses.
- A secret file is a credential. Anyone who has it can vote as that voter. Do not email or commit it.
- The bundle is 5.6 MB because it contains the proof libraries. Fine locally, not optimised.
- Tested in one browser (the app's built-in one), desktop and phone width.

## "Private tally (ZK)" tab
Shows the report of the last run of the Rust zero-knowledge tally (`valar-delegation/`, see its README). The server serves `examples/zk-tally/report.json` at `/api/zk-report`; the tab renders the tally, each check (real vs simulated voters, attack tests) and the public roots. It is a report viewer, not a live voting path: the Rust run happens on the command line and the report contains only public values (no secrets, no per-voter choices). To regenerate: run `tally` with `ZPV_REPORT=examples/zk-tally/report.json`.
