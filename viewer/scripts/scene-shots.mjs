// Screenshots of stories told as scenes, and a check that every scene of every story plays.
// Usage: node scripts/scene-shots.mjs [atlas] [out-folder]
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const { chromium } = createRequire(import.meta.url)("playwright");
const repo = resolve(import.meta.dirname, "../..");
const atlas = resolve(process.argv[2] ?? resolve(repo, "examples/otel-demo/otel-demo.atlas.json"));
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
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on("console", (m) => m.type() === "error" && !m.text().startsWith("Failed to load resource") && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));
const settle = (ms = 700) => page.waitForTimeout(ms);
const shot = (name) => page.screenshot({ path: resolve(out, `${name}.png`) });
const dock = (fn, arg) => page.evaluate(([source, a]) => new Function("d", "a", `return (${source})(d, a)`)(window.codeatlas.debug().stories(), a), [fn.toString(), arg]);
try {
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => window.codeatlas?.debug().frame(), null, { timeout: 30000 });
  await settle(1500);
  await page.evaluate(() => window.codeatlas.debug().stories().open());
  await settle();
  const ids = await page.evaluate(() => [...document.querySelectorAll(".story-card:not(.guide-card)")].length);
  check("the picker lists stories", ids > 0, `${ids} stories`);
  await shot("scenes-0-picker");
  for (let s = 0; s < ids; s++) {
    await page.locator(".story-card:not(.guide-card)").nth(s).click();
    await settle(900);
    const opened = await dock((d) => ({ scenic: d.debug().scenic, scenes: d.debug().stage.scenes.map((x) => ({ title: x.title, seconds: x.seconds, legs: x.legs.length, needs: x.needs.length, steps: x.count })) }));
    check(`story ${s + 1} opens as scenes`, opened.scenic && opened.scenes.length > 0 && opened.scenes.length <= 8, JSON.stringify(opened.scenes.map((x) => `${x.title} ${x.seconds.toFixed(1)}s ${x.needs}q`)));
    if (s === 0) await shot("scenes-1-before-start");
    await page.locator(".stories .play.start").click();
    await settle(2600);
    for (let i = 0; i < opened.scenes.length; i++) {
      const sc = opened.scenes[i];
      // Stand in the middle of the scene and at its end: movement, a question, then answers pinned.
      for (const [tag, share] of [["mid", 0.45], ["end", 1]]) {
        await dock((d, a) => d.seekScene(a.i, a.t), { i, t: sc.seconds * share });
        await settle(i === 0 && tag === "mid" ? 2200 : 900);
        if (s === 0 || tag === "end") await shot(`scenes-s${s + 1}-${i + 1}-${tag}`);
      }
      const words = await page.evaluate(() => ({ cards: document.querySelectorAll(".story-qa.is-on").length, pins: document.querySelectorAll(".story-qa-pin.is-on").length }));
      check(`story ${s + 1} scene ${i + 1} draws its answers`, sc.needs === 0 || words.pins + words.cards > 0, JSON.stringify(words));
    }
    // Play the last scene for real, from its start to its end.
    await dock((d, a) => d.chapter(a), opened.scenes.length - 1);
    await page.waitForFunction(() => window.codeatlas.debug().stories().debug().stage.ended, null, { timeout: 90000 }).catch(() => {});
    check(`story ${s + 1} plays a scene to its end and waits`, await dock((d) => d.debug().stage.ended && !d.debug().stage.playing));
    await page.locator(".stories-head button").first().click();
    await settle(400);
  }
  check("no errors in the page", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  await browser.close();
  server.kill();
}
if (failures.length) {
  console.error(`${failures.length} failed`);
  process.exit(1);
}
