// REGISTRAR side: refund the tiny proof-of-control payment to every ACCEPTED voter wallet.
// Default is a DRY RUN (prints what it would send). Add --send to really send (testnet funds only).
// usage: ZECD_RPC_PASSWORD=... node scripts/refund-control.mjs --round astana-1 \
//          --registrar-port 18236 --registrar-wallet registrar [--voter-url http://127.0.0.1:18233] [--send]
// reads:  registrations.private.json (from verify-control)   writes: refunds.private.json (proof txid -> refund txid)
// The refund goes to a fresh address of the SAME wallet that paid (obtained from the voter's watch-only wallet),
// so no new link between a person and an address is created: the registrar already knows that wallet.
import fs from "node:fs";
import { rpc } from "../src/zecd.mjs";
import { planRefunds, refundMemo, PROOF_AMOUNT_TAZ } from "../src/control.mjs";

const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const send = process.argv.includes("--send");
const round = arg("round");
if (!round) { console.error("need --round"); process.exit(1); }
const pass = process.env.ZECD_RPC_PASSWORD;
const voterBase = { url: arg("voter-url", "http://127.0.0.1:18233"), user: "zec", pass };
const regOpts = { url: `http://127.0.0.1:${arg("registrar-port", "18236")}`, user: "zec", pass, wallet: arg("registrar-wallet", "registrar") };

const accepted = JSON.parse(fs.readFileSync(arg("registrations", "registrations.private.json"), "utf8"));
const doneFile = arg("refunds", "refunds.private.json");
const done = fs.existsSync(doneFile) ? JSON.parse(fs.readFileSync(doneFile, "utf8")) : {};
const todo = planRefunds(accepted, done);
console.log(`${Object.keys(accepted).length} accepted, ${Object.keys(done).length} already refunded, ${todo.length} to refund${send ? "" : " (DRY RUN, add --send)"}`);

for (const { wallet, proofTxid } of todo) {
  if (!send) { console.log(`WOULD refund ${PROOF_AMOUNT_TAZ} TAZ to a fresh address of wallet ${wallet} (proof tx ${proofTxid.slice(0, 12)}...)`); continue; }
  const to = await rpc("getnewaddress", [], { ...voterBase, wallet });
  const from = await rpc("getnewaddress", [], regOpts); // any registrar address; funds come from the account
  const memoHex = Buffer.from(refundMemo(round, proofTxid), "utf8").toString("hex");
  const opid = await rpc("z_sendmany", [from, [{ address: to, amount: PROOF_AMOUNT_TAZ, memo: memoHex }]], regOpts);
  let ok = false;
  for (let i = 0; i < 90 && !ok; i++) {
    const [op] = await rpc("z_getoperationstatus", [[opid]], regOpts);
    if (op.status === "success") { done[proofTxid] = op.result.txid; fs.writeFileSync(doneFile, JSON.stringify(done, null, 2)); console.log(`REFUNDED ${wallet}: tx ${op.result.txid.slice(0, 12)}...`); ok = true; }
    else if (op.status === "failed") { console.error(`FAILED ${wallet}:`, JSON.stringify(op.error)); break; }
    else await new Promise((r) => setTimeout(r, 1000));
  }
}
process.exit(0);
