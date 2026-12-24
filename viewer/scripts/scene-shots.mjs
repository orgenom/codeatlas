// Screenshots of stories told as scenes, and a check that every scene of every story plays.
// Usage: node scripts/scene-shots.mjs [atlas] [out-folder] [--story N]
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const { chromium } = createRequire(import.meta.url)("playwright");
const repo = resolve(import.meta.dirname, "../..");
const atlas = resolve(process.argv[2] ?? resolve(repo, "examples/otel-demo/otel-demo.atlas.json"));
// `--story N` walks one story only.
const only = process.argv.includes("--story") ? Number(process.argv[process.argv.indexOf("--story") + 1]) - 1 : null;
const out = resolve(process.argv[3] ?? resolve(repo, "viewer/shots"));
mkdirSync(out, { recursive: true });
const port = 8900 + Math.floor(Math.random() * 90);
const server = spawn("uv", ["run", "--quiet", "codeatlas", "view", atlas, "--no-open", "--port", String(port)], { cwd: repo, stdio: "inherit" });
await new Promise((r) => setTimeout(r, 2500));
const failures = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failures.push(name);
};
const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const errors = [];
const totals = { overlaps: 0, looks: 0, fill: [], wired: 0, legs: 0 };
const settle = (page, ms = 700) => page.waitForTimeout(ms);
/** Call the dock in the page: `fn(dock, arg)`. */
const dock = (page, fn, arg) => page.evaluate(([source, a]) => new Function("d", "a", `return (${source})(d, a)`)(window.codeatlas.debug().stories(), a), [fn.toString(), arg]);
async function open() {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  page.on("console", (m) => m.type() === "error" && !m.text().startsWith("Failed to load resource") && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => window.codeatlas?.debug().frame(), null, { timeout: 60000 });
  await settle(page, 1000);
  await page.evaluate(() => window.codeatlas.debug().stories().open());
  await settle(page);
  return page;
}
/** Words over the map that cover each other: the stage's cards, chips and counters, and the map's own name pins. */
const overlaps = (page) =>
  page.evaluate(() => {
    const seen = (e) => { const s = getComputedStyle(e); return s.display !== "none" && s.visibility !== "hidden" && Number(s.opacity) > 0.5; };
    const box = (e, kind) => { const r = (e.querySelector(e.classList.contains("is-answered") ? ".story-qa-a" : ".story-qa-q") ?? e).getBoundingClientRect(); return { kind, text: e.textContent.slice(0, 40), l: r.left, t: r.top, r: r.right, b: r.bottom }; };
    const words = [...document.querySelectorAll(".story-stage-words > .is-on")].filter(seen).map((e) => box(e, "word"));
    const pins = [...document.querySelectorAll(".pin")].filter(seen).map((e) => box(e, "pin"));
    const hits = [];
    const all = [...words, ...pins];
    words.forEach((a, i) => all.forEach((b, j) => {
      if (j <= i) return;
      const w = Math.min(a.r, b.r) - Math.max(a.l, b.l), h = Math.min(a.b, b.b) - Math.max(a.t, b.t);
      if (w > 3 && h > 3) hits.push(`${a.text} / ${b.text}`);
    }));
    return hits;
  });
const shot = (page, name) => page.screenshot({ path: resolve(out, `${name}.png`) });
/** One story, in a page of its own. */
async function walk(s) {
  const page = await open();
  await page.locator(".story-card:not(.guide-card)").nth(s).click();
  await settle(page, 900);
  const opened = await dock(page, (d) => ({ scenic: d.debug().scenic, scenes: d.debug().stage.scenes.map((x) => ({ title: x.title, seconds: x.seconds, legs: x.legs.length, needs: x.needs.length, steps: x.count })) }));
  check(`story ${s + 1} opens as scenes`, opened.scenic && opened.scenes.length > 0 && opened.scenes.length <= 8, JSON.stringify(opened.scenes.map((x) => `${x.title} ${x.seconds.toFixed(1)}s ${x.needs}q`)));
  if (s === 0) await shot(page, "scenes-1-before-start");
  await page.locator(".stories .play.start").click();
  await settle(page, 2600);
  for (let i = 0; i < opened.scenes.length; i++) {
    const sc = opened.scenes[i];
    // Stand in the middle of the scene and at its end: movement, a question, then answers pinned.
    for (const [tag, share] of [["mid", 0.45], ["end", 1]]) {
      await dock(page, (d, a) => d.seekScene(a.i, a.t), { i, t: sc.seconds * share });
      await settle(page, i === 0 && tag === "mid" ? 2200 : 900);
      const hits = await overlaps(page);
      totals.overlaps += hits.length;
      totals.looks++;
      if (hits.length) console.log(`     ${s + 1}.${i + 1} ${tag} covered: ${hits.join(" | ")}`);
      if (s === 0 || tag === "end") await shot(page, `scenes-s${s + 1}-${i + 1}-${tag}`);
    }
    const words = await page.evaluate(() => ({ cards: document.querySelectorAll(".story-qa.is-on").length, pins: document.querySelectorAll(".story-qa-pin.is-on").length }));
    // How much of the free part of the screen the scene's places span.
    const fill = await page.evaluate(() => {
      const at = window.codeatlas.debug().stories().debug().stage.places;
      const free = document.querySelector(".stories").getBoundingClientRect().top;
      const span = (k) => Math.max(...at.map((p) => p[k])) - Math.min(...at.map((p) => p[k]));
      return { w: span("x") / innerWidth, h: span("y") / free };
    });
    totals.fill.push(fill);
    const wires = await dock(page, (d) => ({ wired: d.debug().stage.wired, legs: d.debug().stage.legs }));
    totals.wired += wires.wired;
    totals.legs += wires.legs;
    check(`story ${s + 1} scene ${i + 1} draws its answers`, sc.needs === 0 || words.pins + words.cards > 0, JSON.stringify(words));
  }
  // Play the last second and a half of the last scene for real: it runs to its end and waits. (Software drawing is slow: a whole scene takes minutes.)
  const lastScene = opened.scenes.length - 1;
  await dock(page, (d, a) => d.seekScene(a.i, a.t), { i: lastScene, t: Math.max(0, opened.scenes[lastScene].seconds - 1.5) });
  await page.locator(".stories-head button", { hasText: "Play" }).click();
  await page.waitForFunction(() => window.codeatlas.debug().stories().debug().stage.ended, null, { timeout: 60000 }).catch(() => {});
  check(`story ${s + 1} plays a scene to its end and waits`, await dock(page, (d) => d.debug().stage.ended && !d.debug().stage.playing));
  await page.locator(".stories-head button").first().click();
  await settle(page, 400);
  await page.close();
}

try {
  const first = await open();
  const ids = await first.evaluate(() => [...document.querySelectorAll(".story-card:not(.guide-card)")].length);
  check("the picker lists stories", ids > 0, `${ids} stories`);
  await shot(first, "scenes-0-picker");
  await first.close();
  // Three at a time: each page draws the whole map in software.
  const waiting = Array.from({ length: ids }, (_, s) => s).filter((s) => only === null || s === only);
  await Promise.all([0, 1, 2].map(async () => {
    for (let s = waiting.shift(); s !== undefined; s = waiting.shift()) await walk(s);
  }));
  const mean = (k) => `${Math.round((100 * totals.fill.reduce((n, f) => n + f[k], 0)) / totals.fill.length)}%`;
  console.log(`words covering words: ${totals.overlaps} in ${totals.looks} looks; places span ${mean("w")} of the width and ${mean("h")} of the height above the dock; ${totals.wired} of ${totals.legs} trips follow a wire`);
  check("words do not cover each other or the map's names", totals.overlaps <= totals.looks * 0.1, `${totals.overlaps} in ${totals.looks} looks`);
  check("trips follow the map's wires", totals.wired >= totals.legs * 0.8, `${totals.wired} of ${totals.legs}`);
  check("no errors in the page", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  await browser.close();
  server.kill();
}
if (failures.length) {
  console.error(`${failures.length} failed`);
  process.exit(1);
}
