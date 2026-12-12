// Screenshots of the gallery's proposals view, one per row plus the whole page,
// and the checks each card reported. Starts its own Vite dev server.
// Usage: node scripts/proposal-shots.mjs [out-dir]   (default shots/step4)
//
// Playwright is not a dependency of the viewer. Install it once to use this script:
//   npm install --no-save playwright && npx playwright install chromium
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require("playwright"));
} catch {
  ({ chromium } = createRequire(`${process.env.NODE_PATH ?? ""}/`)("playwright"));
}

const outDir = resolve(process.argv[2] ?? "shots/step4");
mkdirSync(outDir, { recursive: true });
const viewer = resolve(import.meta.dirname, "..");
// --bypass-lock: a gallery you already have open in `npm run dev` can stay open.
const port = 5400 + Math.floor(Math.random() * 90);
const server = spawn("npx", ["vite", "--host", "127.0.0.1", "--port", String(port), "--strictPort", "--bypass-lock"], { cwd: viewer, stdio: "ignore" });
for (let i = 0; i < 60; i++) {
  const up = await fetch(`http://127.0.0.1:${port}/gallery.html`).then((r) => r.ok, () => false);
  if (up) break;
  await new Promise((r) => setTimeout(r, 500));
}

const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: Number(process.env.SHOT_SCALE ?? 1) });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));

/** Set a param on one row the way a person would: move its control. */
const setParam = (row, name, value) =>
  page.evaluate(
    ([row, name, value]) => {
      const section = [...document.querySelectorAll(".proposal-row")].find((s) => s.querySelector("h2")?.textContent === row);
      const label = [...section.querySelectorAll(".param")].find((l) => l.querySelector("span")?.textContent === name);
      const input = label.querySelector("input, select");
      if (input.type === "checkbox") input.checked = Boolean(value);
      else input.value = String(value);
      input.dispatchEvent(new Event(input.type === "range" ? "input" : "change"));
    },
    [row, name, value],
  );

try {
  await page.goto(`http://127.0.0.1:${port}/gallery.html?proposals`);
  await page.waitForSelector(".proposal-card .badge", { timeout: 30000 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: resolve(outDir, "00-proposals-page.png"), fullPage: true });

  // Each row at its defaults, then with the params that show what the row is about.
  const rows = await page.$$eval(".proposal-row h2", (hs) => hs.map((h) => h.textContent));
  const tweaks = {
    drum: [["bands", 3], ["height", 1.6]],
    orb: [["ring", true]],
    beacon: [["height", 2.6]],
    gate: [["lanes", 3], ["width", 3]],
  };
  let n = 1;
  for (const row of rows) {
    const section = page.locator(".proposal-row", { has: page.locator("h2", { hasText: row }) }).first();
    await section.scrollIntoViewIfNeeded();
    await page.waitForTimeout(1200);
    await section.screenshot({ path: resolve(outDir, `${String(n++).padStart(2, "0")}-${row}-defaults.png`) });
    for (const [name, value] of tweaks[row] ?? []) await setParam(row, name, value);
    if (tweaks[row]) {
      await page.waitForTimeout(1200);
      await section.screenshot({ path: resolve(outDir, `${String(n++).padStart(2, "0")}-${row}-${tweaks[row].map(([k, v]) => `${k}-${v}`).join("-")}.png`) });
    }
  }
  const reports = await page.evaluate(() => window.codeatlasProposals.reports());
  writeFileSync(resolve(outDir, "checks.json"), JSON.stringify(reports, null, 2));
  console.log(`Saved to ${outDir}. Page errors: ${errors.length ? errors.join("; ") : "none"}`);
} finally {
  await browser.close();
  server.kill();
}
