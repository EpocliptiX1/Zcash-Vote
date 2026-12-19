// VOTER side: prove you control your wallet by sending a tiny shielded payment to the registrar, memo = your commitment.
// Do this AFTER the snapshot block is mined (so it cannot change your snapshot balance).
// usage: ZECD_RPC_PASSWORD=... node scripts/prove-control.mjs --wallet alice --port 18232 --secret .voters/alice-secret.json \
//          --registrar-address utest1... --round astana-1
import fs from "node:fs";
import { rpc } from "../src/zecd.mjs";
import { controlMemo, PROOF_AMOUNT_TAZ } from "../src/control.mjs";

const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const wallet = arg("wallet"), port = arg("port", "18232"), round = arg("round"), R = arg("registrar-address");
const { commitment } = JSON.parse(fs.readFileSync(arg("secret"), "utf8"));
if (!wallet || !round || !R || !commitment) { console.error("need --wallet --secret --registrar-address --round"); process.exit(1); }
const opts = { url: `http://127.0.0.1:${port}`, user: "zec", pass: process.env.ZECD_RPC_PASSWORD, wallet };

const memo = controlMemo(round, commitment);
const memoHex = Buffer.from(memo, "utf8").toString("hex");
const from = await rpc("getnewaddress", [], opts); // any address of this wallet; funds come from the account
const opid = await rpc("z_sendmany", [from, [{ address: R, amount: PROOF_AMOUNT_TAZ, memo: memoHex }]], opts);
for (let i = 0; i < 60; i++) {
  const [op] = await rpc("z_getoperationstatus", [[opid]], opts);
  if (op.status === "success") { console.log(`proof-of-control sent. txid ${op.result.txid}\nmemo: ${memo.slice(0, 40)}...`); setTimeout(() => process.exit(0), 300); await new Promise(() => {}); }
  if (op.status === "failed") { console.error("send failed:", JSON.stringify(op.error)); process.exit(1); }
  await new Promise((r) => setTimeout(r, 1000));
}
console.error("timed out waiting for the send"); process.exit(1);
