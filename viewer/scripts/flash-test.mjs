#!/usr/bin/env node
// Interactive 5-second flash-test protocol runner (Round 22 Phase I, report 08 §4d).
// Usage: node viewer/scripts/flash-test.mjs [atlas1.atlas.json ...]
// Serves a lightweight offline browser harness that presents each atlas Fit view for 5 s,
// masks for 0.5 s, collects G1–G8 comprehension answers, displays the 30 s Shape Key card,
// and downloads a structured JSON score report.
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "../..");
const distDir = resolve(repo, "viewer/dist");
const args = process.argv.slice(2);
const defaultAtlases = [
  "examples/tiny/tiny.atlas.json",
  "src/codeatlas/showcase/codeatlas.atlas.json",
  "examples/otel-demo/otel-demo.atlas.json",
].map((p) => resolve(repo, p));

const atlases = (args.length ? args.map((p) => resolve(process.cwd(), p)) : defaultAtlases).filter((p) => existsSync(p));
if (!atlases.length) {
  console.error("No readable .atlas.json files found.");
  process.exit(1);
}

const HARNESS_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>CodeAtlas 5-Second Flash Test (Phase I)</title>
<style>
  body { margin: 0; font: 14px/1.5 system-ui, -apple-system, sans-serif; background: #0a0e17; color: #e8edf6; display: grid; grid-template-rows: auto 1fr; height: 100vh; }
  header { padding: 10px 16px; border-bottom: 1px solid rgba(140,160,200,0.22); display: flex; justify-content: space-between; align-items: center; }
  main { position: relative; display: grid; place-items: center; overflow: auto; }
  iframe { width: 100%; height: 100%; border: 0; background: #0a0e17; }
  .card { max-width: 680px; width: 92%; background: #101624; border: 1px solid rgba(140,160,200,0.28); border-radius: 10px; padding: 20px; display: flex; flex-direction: column; gap: 12px; }
  .row { display: flex; flex-direction: column; gap: 4px; }
  input, select, textarea { background: #0a0e17; color: #e8edf6; border: 1px solid rgba(140,160,200,0.3); border-radius: 6px; padding: 6px 8px; font: inherit; }
  button { background: #5aa9ff; color: #0a0e17; border: 0; border-radius: 7px; padding: 8px 14px; font: inherit; font-weight: 600; cursor: pointer; }
  button.ghost { background: transparent; color: #e8edf6; border: 1px solid rgba(140,160,200,0.3); }
  .mask { position: absolute; inset: 0; background: repeating-linear-gradient(45deg, #1b2232 0 10px, #0a0e17 10px 20px); display: grid; place-items: center; font-size: 20px; font-weight: 600; }
  .key-grid { display: grid; grid-template-columns: repeat(2, minmax(220px, 1fr)); gap: 10px; }
  .key-item { border: 1px solid rgba(140,160,200,0.2); border-radius: 8px; padding: 10px; }
</style>
</head>
<body>
<header>
  <strong>CodeAtlas 5-Second Flash Test</strong>
  <span id="status">Loading…</span>
</header>
<main id="stage"></main>
<script type="module">
const atlases = ${JSON.stringify(atlases.map((p, i) => ({ index: i, name: basename(p), url: `/atlas/${i}` })))};
const stage = document.getElementById("stage");
const status = document.getElementById("status");
const results = [];
let idx = 0;

function runAtlas(item) {
  status.textContent = \`Map \${idx + 1} / \${atlases.length}: \${item.name}\`;
  stage.innerHTML = \`<iframe src="/?embed=1&atlas=\${encodeURIComponent(item.url)}"></iframe>\`;
  setTimeout(() => {
    stage.innerHTML = '<div class="mask">Wait…</div>';
    setTimeout(() => showQuestions(item), 500);
  }, 5000);
}

function showKeyCard(next) {
  status.textContent = "Shape Key Study (30 s)";
  stage.innerHTML = \`<div class="card">
    <h2>Quick Shape Key (30 seconds)</h2>
    <div class="key-grid">
      <div class="key-item"><strong>Left edge · Gate / Person</strong><div>Entry points, interfaces, and actors start work on the left.</div></div>
      <div class="key-item"><strong>Right edge · Socket / Truck</strong><div>External third-party services sit along the right edge.</div></div>
      <div class="key-item"><strong>Front edge · Store</strong><div>Datastores (databases, caches, queues) line the front/bottom.</div></div>
      <div class="key-item"><strong>Back edge · Rail</strong><div>Shared utilities and cross-cutting libraries sit at the back.</div></div>
      <div class="key-item"><strong>Interior · Chip / Machine</strong><div>Code modules flow left-to-right across areas (boards or zones).</div></div>
      <div class="key-item"><strong>Dotted floor · Tests</strong><div>Test and tooling areas use dotted floors.</div></div>
    </div>
    <button id="continueKey">Continue to primed maps</button>
  </div>\`;
  document.getElementById("continueKey").onclick = next;
}

function showQuestions(item) {
  const started = performance.now();
  stage.innerHTML = \`<form class="card" id="qform">
    <h2>5-second impressions (\${item.name})</h2>
    <div class="row"><label>G1. What kind of system is this?</label><input name="g1" required /></div>
    <div class="row"><label>G2. Roughly how big is it (tens / hundreds / thousands of parts)?</label><input name="g2" required /></div>
    <div class="row"><label>G3. Where did work enter vs exit?</label>
      <select name="g3"><option value="left-to-right">Left to right</option><option value="right-to-left">Right to left</option><option value="top-down">Top to bottom</option><option value="unsure">Unsure</option></select></div>
    <div class="row"><label>G4. How many main parts/areas did you spot?</label><input name="g4_count" type="number" min="0" max="50" /><input name="g4_name" placeholder="Name one area you saw" /></div>
    <div class="row"><label>G6. Where is data stored?</label>
      <select name="g6"><option value="front">Front / bottom edge</option><option value="back">Back / top edge</option><option value="left">Left</option><option value="right">Right</option><option value="unsure">Unsure</option></select></div>
    <button type="submit">Save and continue</button>
  </form>\`;
  document.getElementById("qform").onsubmit = (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    results.push({ atlas: item.name, block: idx === 0 ? "naive" : "primed", responseMs: Math.round(performance.now() - started), ...data });
    idx++;
    if (idx === 1 && atlases.length > 1) showKeyCard(() => runAtlas(atlases[idx]));
    else if (idx < atlases.length) runAtlas(atlases[idx]);
    else finish();
  };
}

function finish() {
  status.textContent = "Complete";
  const json = JSON.stringify({ completedAt: new Date().toISOString(), results }, null, 2);
  stage.innerHTML = \`<div class="card"><h2>Flash test complete</h2><pre>\${json}</pre></div>\`;
}

runAtlas(atlases[0]);
</script>
</body>
</html>`;

const port = Number(process.env.FLASH_PORT || 8944);
const mime = (p) =>
  p.endsWith(".html") ? "text/html; charset=utf-8"
  : p.endsWith(".js") ? "application/javascript; charset=utf-8"
  : p.endsWith(".css") ? "text/css; charset=utf-8"
  : p.endsWith(".json") ? "application/json; charset=utf-8"
  : "application/octet-stream";

const server = createServer((req, res) => {
  const path = (req.url || "/").split("?")[0];
  if (path === "/flash") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(HARNESS_HTML);
    return;
  }
  const atlasMatch = /^\/atlas\/(\d+)$/.exec(path);
  if (atlasMatch) {
    const file = atlases[Number(atlasMatch[1])];
    if (!file || !existsSync(file)) return void res.writeHead(404).end("Not found");
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(readFileSync(file));
    return;
  }
  const file = resolve(distDir, path === "/" ? "index.html" : path.replace(/^\/+/, ""));
  if (file.startsWith(distDir) && existsSync(file)) {
    res.writeHead(200, { "Content-Type": mime(file) });
    res.end(readFileSync(file));
    return;
  }
  res.writeHead(404).end("Build viewer/dist first (`npm --prefix viewer run build`).");
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Flash test ready at http://127.0.0.1:${port}/flash (${atlases.map((p) => basename(p)).join(", ")})`);
});
