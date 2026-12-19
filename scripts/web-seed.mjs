// Prepare web-data/ for the web app from the saved testnet run (snapshot only, no ballots, unless --with-ballots).
// usage: node scripts/web-seed.mjs [--with-ballots]
import fs from "node:fs";
fs.mkdirSync("web-data", { recursive: true });
fs.copyFileSync("examples/testnet-run/snapshot.json", "web-data/snapshot.json");
fs.writeFileSync("web-data/ballots.json", process.argv.includes("--with-ballots") ? fs.readFileSync("examples/testnet-run/ballots.json") : "[]");
fs.writeFileSync("web-data/proposal.json", JSON.stringify({
  title: "Fund a Zcash community hub in Astana?",
  description: "Should the community pool fund a hub for Zcash events in Astana? Your vote counts as much as the shielded testnet ZEC your wallet held at the snapshot block.",
}, null, 2));
console.log("web-data/ ready" + (process.argv.includes("--with-ballots") ? " (with the 3 saved ballots)" : " (no ballots yet)"));
