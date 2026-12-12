// Screenshots of the Stories dock, and a check that it walks.
// Usage: node scripts/story-shots.mjs [atlas] [out-folder]
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const { chromium } = createRequire(import.meta.url)("playwright");
const repo = resolve(import.meta.dirname, "../..");
const atlas = resolve(process.argv[2] ?? resolve(repo, "examples/tiny/tiny.atlas.json"));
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
try {
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => window.codeatlas?.debug().frame(), null, { timeout: 20000 });
  await settle(1200);
  check("the Stories tab is offered", await page.locator(".stories-tab").isVisible());
  await page.locator(".stories-tab").click();
  await settle();
  await shot("s1-picker");
  const cards = await page.locator(".story-card").count();
  const chips = await page.locator(".flow-chip").count();
  check("the picker lists stories and every flow", chips > 0, `${cards} stories, ${chips} flows`);
  if (cards) {
    await page.locator(".story-card").first().click();
    await settle(1200);
    await shot("s2-overview");
    check("a story opens as a timeline", (await page.locator(".story-board .dot").count()) > 1);
    await page.keyboard.press("ArrowRight");
    await settle(1200);
    await shot("s3-first-step");
    // Step until a flow is on: the first stop may be a moment or a decision.
    for (let i = 0; i < 10 && !(await page.evaluate(() => Boolean(window.codeatlas.debug().store.state.flow))); i++) {
      await page.keyboard.press("ArrowRight");
      await settle(120);
    }
    check("stepping starts a flow in the scene", await page.evaluate(() => Boolean(window.codeatlas.debug().store.state.flow)));
    // Walk on to the first decision.
    for (let i = 0; i < 80; i++) {
      if (await page.locator(".story-branches").count()) break;
      await page.keyboard.press("ArrowRight");
      await settle(60);
    }
    await settle(900);
    await shot("s4-decision");
    if (await page.locator(".story-branches .branch").count()) {
      await page.locator(".story-branches .branch").last().click();
      await settle(900);
      await shot("s5-other-avenue");
      check("a branch can be taken", true);
    }
    for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowRight");
    await settle(900);
    await shot("s6-later");
    const end = await page.evaluate(() => {
      const s = window.codeatlas.debug().store.state;
      return { filter: s.filter, colorBy: s.colorBy };
    });
    check("the scene keeps to the story", /^story\d+>=1$/.test(end.filter), JSON.stringify(end));
    await page.locator(".stories-head button[aria-label='Close']").click();
    await settle();
    const after = await page.evaluate(() => {
      const s = window.codeatlas.debug().store.state;
      return { filter: s.filter, colorBy: s.colorBy, flow: s.flow };
    });
    check("closing gives the scene back", after.filter === "" && !after.flow, JSON.stringify(after));
    await page.locator(".stories-tab").click();
    await settle();
  }
  await page.locator(".flow-chip").first().click();
  await settle(1200);
  await shot("s7-lone-flow");
  check("a lone flow opens on the same board", (await page.locator(".story-board .dot").count()) > 1);
  // Starting a flow from anywhere else lands in the dock.
  const other = await page.evaluate(() => {
    const d = window.codeatlas.debug();
    const id = d.world.flows[d.world.flows.length - 1].id;
    d.api.startFlow(id);
    return d.world.flows[d.world.flows.length - 1].raw.name;
  });
  await settle(900);
  check("a flow started elsewhere opens in the dock", (await page.locator(".stories-title").textContent()) === other);
  check("no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  await browser.close();
  server.kill();
}
if (failures.length) {
  console.error(`${failures.length} failed`);
  process.exit(1);
}
