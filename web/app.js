// Zcash Private Vote: web app. All cryptography runs in the browser via window.ZPV (src/core.mjs bundled).
const $ = (id) => document.getElementById(id);
const Z = window.ZPV;
const CIRCUIT = { wasm: "/circuit/ballot.wasm", zkey: "/circuit/ballot.zkey", vkey: "/circuit/verification_key.json" };
let info = null, snapshot = null, identity = null, loaded = null, recounting = false, poll = null;

const getJson = async (u) => { const r = await fetch(u, { cache: "no-store" }); if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); };
const short = (s, n = 10) => (s && s.length > 2 * n + 1 ? s.slice(0, n) + "…" + s.slice(-4) : s ?? "–");
const b64url = (str) => btoa(String.fromCharCode(...new TextEncoder().encode(str))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 1800);
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); } catch {
    const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
  }
  toast("Copied");
}
document.addEventListener("click", (e) => {
  const c = e.target.closest("[data-copy]"); if (c) copy($(c.dataset.copy).textContent);
  const t = e.target.closest("[data-copytext]"); if (t) copy(t.dataset.copytext);
});
function setStatus(node, text, kind = "") { node.hidden = false; node.className = "status " + kind; node.textContent = text; }

async function loadInfo() {
  try {
    info = await getJson("/api/info");
    snapshot = await getJson("/snapshot.json");
  } catch (e) {
    $("p-title").textContent = "Can't reach the vote server";
    $("p-desc").textContent = "Start it with: npm run web -- --registrar-address <address>";
    return;
  }
  $("p-title").textContent = info.title;
  $("p-desc").textContent = info.description;
  $("net").textContent = info.network === "Zcash testnet" ? "Testnet" : info.network;
  $("f-height").textContent = info.height ?? "–";
  $("f-voters").textContent = info.voters;
  $("f-ballots").textContent = info.ballots;
  $("f-root").textContent = short(info.root, 5);
  $("f-root").title = info.root ?? "";
}

// ---- tabs
function openTab(name) {
  document.querySelectorAll(".tab").forEach((x) => { const on = x.dataset.tab === name; x.classList.toggle("active", on); x.setAttribute("aria-selected", on); });
  document.querySelectorAll(".panel").forEach((p) => (p.hidden = p.id !== "tab-" + name));
  clearInterval(poll);
  if (name === "zk") loadZk();
  if (name === "results") { recount(); poll = setInterval(() => { if (!document.hidden) recount(true); }, 8000); }
}
document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => openTab(b.dataset.tab)));
setInterval(() => { if (!document.hidden) getJson("/api/info").then((i) => { $("f-ballots").textContent = i.ballots; info = i; }).catch(() => {}); }, 6000);

// ---- 1. Join
$("btn-create").addEventListener("click", async () => {
  const secret = Z.randomSecret();
  const commitment = await Z.makeCommitment(secret);
  identity = { secret: secret.toString(), commitment: commitment.toString() };
  const memo = `zpv1|${info.round}|${identity.commitment}`;
  $("j-commit").textContent = identity.commitment;
  $("j-addr").textContent = info.registrarAddress || "(registrar address not configured)";
  $("j-memo").textContent = memo;
  const link = info.registrarAddress ? `zcash:${info.registrarAddress}?amount=0.0001&memo=${b64url(memo)}` : "";
  $("j-link").href = link || "#";
  $("j-qr").innerHTML = link ? window.ZPV_QR(link) : "";
  $("join-out").hidden = false;
  $("btn-create").textContent = "Create another identity";
  toast("Identity created in your browser");
});
$("btn-download").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(identity, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = "voter-secret.json"; a.click();
  URL.revokeObjectURL(a.href);
});

// ---- 2. Vote
const stepEls = () => [...document.querySelectorAll("#v-steps li")];
function step(n, state) { stepEls().forEach((li) => { const s = Number(li.dataset.s); if (s === n) li.className = state; else if (s < n && state !== "error") li.className = "done"; }); }
function resetSteps() { stepEls().forEach((li) => (li.className = "")); $("v-steps").hidden = true; }

async function handleSecretFile(file) {
  loaded = null; $("v-choice").hidden = true; resetSteps(); $("v-status").hidden = true;
  if (!file) return;
  $("v-steps").hidden = false; const st = $("v-status");
  try {
    step(1, "active");
    const data = JSON.parse(await file.text());
    if (!data.secret) throw new Error("this does not look like a secret file");
    const secret = BigInt(data.secret);
    const C = await Z.makeCommitment(secret);
    if (data.commitment && data.commitment !== C.toString()) throw new Error("this file's commitment does not match its secret");
    step(2, "active");
    snapshot = await getJson("/snapshot.json");
    const found = await Z.findMyWeight(C, snapshot.leaves);
    if (!found) { step(2, "error"); throw new Error("You are not in the voter list. Your proof-of-control payment may not be accepted yet, or this is a different secret."); }
    loaded = { secret, weight: found.weight, index: found.index, total: snapshot.leaves.length };
    stepEls().slice(0, 2).forEach((li) => (li.className = "done"));
    setStatus(st, `You are an eligible voter with weight ${found.weight}. Your ballot will hide among ${loaded.total} voters.`, "ok");
    $("v-choice").hidden = false;
  } catch (err) { setStatus(st, err.message, "err"); }
}
$("secret-file").addEventListener("change", (e) => handleSecretFile(e.target.files[0]));
const drop = $("drop");
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", (e) => handleSecretFile(e.dataTransfer.files[0]));

$("btn-cast").addEventListener("click", async () => {
  if (!loaded) return;
  const btn = $("btn-cast"), out = $("v-status");
  btn.disabled = true;
  try {
    const choice = Number(document.querySelector('input[name="choice"]:checked').value);
    snapshot = await getJson("/snapshot.json");
    const tree = await Z.buildTree(snapshot.leaves.map(BigInt));
    if (tree.root.toString() !== snapshot.root) throw new Error("the voter list does not match its published root; refusing to vote");
    step(3, "active"); setStatus(out, "Making your zero-knowledge proof in this browser…");
    const t0 = performance.now();
    const ballot = await Z.proveBallotWith({ wasm: CIRCUIT.wasm, zkey: CIRCUIT.zkey }, { secret: loaded.secret, weight: loaded.weight, tree, index: loaded.index, proposalId: snapshot.proposalId, choice });
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    step(4, "active"); setStatus(out, `Proof made in ${secs}s. Sending the ballot (it contains no name, address or position)…`);
    const res = await fetch("/api/ballot", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(ballot) });
    const body = await res.json();
    if (!res.ok) { step(4, "error"); throw new Error(body.error ?? "the server rejected the ballot"); }
    stepEls().forEach((li) => (li.className = "done"));
    setStatus(out, `Vote recorded: ${choice ? "YES" : "NO"}, weight ${loaded.weight}. Your anonymous tag is ${short(body.nullifier, 10)}. You cannot vote twice on this proposal.`, "ok");
    $("v-choice").hidden = true; toast("Vote recorded");
    await loadInfo();
  } catch (err) { setStatus(out, err.message, "err"); }
  btn.disabled = false;
});

// ---- 3. Results (recounted in the browser)
async function recount(quiet = false) {
  if (recounting) return; recounting = true;
  const btn = $("btn-recount"); btn.disabled = true;
  if (!quiet) $("r-summary").textContent = "Downloading ballots and checking every proof in your browser…";
  try {
    snapshot = await getJson("/snapshot.json");
    const ballots = await getJson("/ballots.json");
    const vkey = await getJson(CIRCUIT.vkey);
    const seen = new Set(); let yes = 0n, no = 0n, accepted = 0, rejected = 0;
    const rows = document.createDocumentFragment();
    for (const [i, b] of ballots.entries()) {
      const r = await Z.verifyBallotWith(vkey, b, { root: BigInt(snapshot.root), proposalId: snapshot.proposalId });
      const tr = document.createElement("tr");
      const cell = (t, cls) => { const td = document.createElement("td"); td.textContent = t; if (cls) td.className = cls; tr.appendChild(td); };
      let ok = r.ok, why = r.reason;
      if (ok && seen.has(r.nullifier)) { ok = false; why = "duplicate vote"; }
      cell(String(i + 1)); cell(short(b.publicSignals[0], 8), "mono");
      if (ok) { seen.add(r.nullifier); accepted++; if (r.choice) yes += r.weight; else no += r.weight; cell(r.choice ? "Yes" : "No", r.choice ? "ok" : "bad"); cell(r.weight.toString()); cell("✔ valid", "ok"); }
      else { rejected++; cell("–"); cell("–"); cell("✘ " + why, "bad"); }
      rows.appendChild(tr);
    }
    $("r-rows").replaceChildren(rows);
    const total = yes + no;
    const pct = (v) => (total ? Number((v * 1000n) / total) / 10 : 0);
    $("t-yes").textContent = yes.toString(); $("t-no").textContent = no.toString();
    $("p-yes").textContent = pct(yes) + "%"; $("p-no").textContent = pct(no) + "%";
    $("b-yes").style.width = pct(yes) + "%"; $("b-no").style.width = pct(no) + "%";
    const banner = $("r-banner");
    if (!accepted) { banner.hidden = true; }
    else { banner.hidden = false; banner.textContent = yes > no ? `YES leads by ${yes - no} weight` : no > yes ? `NO leads by ${no - yes} weight` : "Tied"; }
    $("r-summary").textContent = `${accepted} valid ballot(s), ${rejected} rejected, out of ${snapshot.leaves.length} eligible voters. Total weight counted: ${total}. Each ballot hides among ${snapshot.leaves.length} voters.`;
    $("r-updated").textContent = "Checked " + new Date().toLocaleTimeString();
  } catch (err) { $("r-summary").textContent = "Could not recount: " + err.message; }
  btn.disabled = false; recounting = false;
}
$("btn-recount").addEventListener("click", () => recount());

// ---- ZK tally report
async function loadZk() {
  let r = null;
  try { r = await getJson("/api/zk-report"); } catch {}
  $("zk-empty").hidden = !!r; $("zk-body").hidden = !r;
  if (!r) return;
  const yes = BigInt(r.yes), no = BigInt(r.no), tot = yes + no;
  const pct = (v) => (tot ? Number((v * 1000n) / tot) / 10 : 0);
  $("zk-t-yes").textContent = yes; $("zk-t-no").textContent = no;
  $("zk-b-yes").style.width = pct(yes) + "%"; $("zk-b-no").style.width = pct(no) + "%";
  $("zk-summary").textContent = `${r.voters} voters (${r.realVoters} real, ${r.voters - r.realVoters} simulated), ${r.shareReveals} share reveals, counted in ballots of 0.125 TAZ. ` + (r.matchesPlaintext ? "The decrypted tally matches the plaintext check." : "WARNING: tally differs from plaintext check.");
  const ev = document.createDocumentFragment();
  for (const e of r.events) {
    const li = document.createElement("li");
    li.className = e.ok ? "done" : "error";
    const tag = document.createElement("b");
    tag.textContent = e.kind === "real" ? `REAL · ${e.who}` : e.kind === "simulated" ? `SIMULATED · ${e.who}` : e.kind === "check" ? "ATTACK TEST" : "TALLY";
    li.append(tag, " — ", e.text);
    ev.appendChild(li);
  }
  $("zk-events").replaceChildren(ev);
  const facts = [["Zcash testnet snapshot block", r.snapshotHeight], ["Ironwood notes scanned", r.ironwoodCommitments.toLocaleString()], ["Note tree root", r.noteTreeRoot], ["Vote tree root (VANs registered)", r.voteTreeRootRegistered], ["Vote tree root (final)", r.voteTreeRootFinal], ["Election authority public key", r.electionAuthorityKey]];
  const fr = document.createDocumentFragment();
  for (const [k, v] of facts) { const d = document.createElement("div"), dt = document.createElement("dt"), dd = document.createElement("dd"); dt.textContent = k; dd.textContent = String(v); dd.className = "mono wrap"; d.append(dt, dd); fr.appendChild(d); }
  $("zk-facts").replaceChildren(fr);
}

loadInfo();
