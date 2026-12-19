// Local web server + simple bulletin board. Serves the web app and the circuit files, and accepts ballots.
// usage: node web/server.mjs [--data web-data] [--port 8080] [--registrar-address utest1...]
// The server never sees a voter's secret: proofs are made in the browser. It checks each submitted ballot's proof
// and rejects duplicates, but ANYONE can also recount from /snapshot.json + /ballots.json (the Results page does).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyBallot } from "../src/lib.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const dataDir = path.resolve(root, arg("data", "web-data"));
const port = Number(arg("port", "8080"));
const registrarAddress = arg("registrar-address", process.env.REGISTRAR_ADDRESS ?? "");
const MAX_BODY = 64 * 1024;

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".wasm": "application/wasm", ".zkey": "application/octet-stream" };
const CIRCUIT = {
  "/circuit/ballot.wasm": path.join(root, "build/ballot_js/ballot.wasm"),
  "/circuit/ballot.zkey": path.join(root, "build/ballot.zkey"),
  "/circuit/verification_key.json": path.join(root, "build/verification_key.json"),
};
const STATIC = { "/": "index.html", "/index.html": "index.html", "/app.js": "app.js", "/style.css": "style.css", "/zpv.bundle.js": "zpv.bundle.js" };

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, f), "utf8")); } catch { return d; } };
const send = (res, code, body, type = "application/json") => { res.writeHead(code, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" }); res.end(body); };
const sendFile = (res, file) => {
  if (!fs.existsSync(file)) return send(res, 404, JSON.stringify({ error: "not found" }));
  send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)] ?? "application/octet-stream");
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (req.method === "GET") {
      if (STATIC[url.pathname]) return sendFile(res, path.join(here, STATIC[url.pathname]));
      if (CIRCUIT[url.pathname]) return sendFile(res, CIRCUIT[url.pathname]);
      if (url.pathname === "/snapshot.json") return send(res, 200, JSON.stringify(readJson("snapshot.json", null)));
      if (url.pathname === "/api/zk-report") {
        try { return send(res, 200, fs.readFileSync(path.join(root, "examples/zk-tally/report.json"))); } catch { return send(res, 200, "null"); }
      }
      if (url.pathname === "/ballots.json") return send(res, 200, JSON.stringify(readJson("ballots.json", [])));
      if (url.pathname === "/api/info") {
        const snap = readJson("snapshot.json", null), prop = readJson("proposal.json", {});
        return send(res, 200, JSON.stringify({
          title: prop.title ?? "Untitled proposal", description: prop.description ?? "", network: "Zcash testnet",
          round: snap?.round, height: snap?.height, proposalId: snap?.proposalId, root: snap?.root,
          voters: snap?.leaves?.length ?? 0, ballots: readJson("ballots.json", []).length, registrarAddress,
        }));
      }
    }
    if (req.method === "POST" && url.pathname === "/api/ballot") {
      let size = 0; const chunks = [];
      for await (const c of req) { size += c.length; if (size > MAX_BODY) return send(res, 413, JSON.stringify({ error: "too large" })); chunks.push(c); }
      let ballot; try { ballot = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return send(res, 400, JSON.stringify({ error: "bad json" })); }
      if (!ballot?.proof || !Array.isArray(ballot?.publicSignals) || ballot.publicSignals.length !== 5) return send(res, 400, JSON.stringify({ error: "malformed ballot" }));
      const snap = readJson("snapshot.json", null);
      if (!snap) return send(res, 409, JSON.stringify({ error: "no snapshot loaded" }));
      const r = await verifyBallot(ballot, { root: BigInt(snap.root), proposalId: snap.proposalId });
      if (!r.ok) return send(res, 400, JSON.stringify({ error: r.reason }));
      const all = readJson("ballots.json", []);
      if (all.some((b) => b.publicSignals[0] === ballot.publicSignals[0])) return send(res, 409, JSON.stringify({ error: "duplicate vote (this voter already voted on this proposal)" }));
      all.push({ proof: ballot.proof, publicSignals: ballot.publicSignals });
      fs.writeFileSync(path.join(dataDir, "ballots.json"), JSON.stringify(all, null, 2));
      return send(res, 200, JSON.stringify({ ok: true, count: all.length, nullifier: r.nullifier }));
    }
    send(res, 404, JSON.stringify({ error: "not found" }));
  } catch (e) { send(res, 500, JSON.stringify({ error: "server error" })); console.error(e); }
});
fs.mkdirSync(dataDir, { recursive: true });
server.listen(port, "127.0.0.1", () => console.log(`Zcash Private Vote web app: http://127.0.0.1:${port}  (data: ${dataDir})`));
