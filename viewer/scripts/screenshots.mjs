// Opens an atlas with `codeatlas view` and saves screenshots of the main views.
// Usage: node scripts/screenshots.mjs <atlas.json> <out-dir> [--root id=path ...]
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";

// Playwright is not a dependency of the viewer. Install it once to use this script:
//   npm install --no-save playwright && npx playwright install chromium
const { chromium } = createRequire(import.meta.url)("playwright");

const [atlas, outDir = "shots", ...rest] = process.argv.slice(2);
if (!atlas) throw new Error("usage: node scripts/screenshots.mjs <atlas.json> <out-dir>");
const repo = resolve(import.meta.dirname, "../..");
mkdirSync(outDir, { recursive: true });
// The viewer saves preferences to the sidecar. A screenshot run should not leave one behind.
const sidecar = resolve(atlas).replace(/(\.atlas)?\.json$/, ".layout.json");
const hadSidecar = existsSync(sidecar);
const port = 8900 + Math.floor(Math.random() * 90);
const server = spawn("uv", ["run", "--quiet", "codeatlas", "view", resolve(atlas), "--no-open", "--port", String(port), ...rest], { cwd: repo, stdio: "inherit" });
await new Promise((r) => setTimeout(r, 2500));

const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1600, height: 950 }, deviceScaleFactor: Number(process.env.SHOT_SCALE ?? 1) });
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));
const shot = async (name, wait = 1600) => {
  await page.waitForTimeout(wait);
  await page.screenshot({ path: resolve(outDir, `${name}.png`) });
};
const act = (fn, arg) => page.evaluate(fn, arg);

try {
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => window.codeatlas?.debug().frame(), null, { timeout: 20000 });
  await shot("01-overview", 2500);
  await act(() => {
    const d = window.codeatlas.debug();
    const first = [...d.world.entities.values()].find((e) => d.frame().nodes.some((n) => n.id === e.id) && d.world.relationshipsOf(e.id).length > 1);
    d.api.select({ type: "entity", id: first.id });
  });
  await shot("02-glass-focus");
  await act(() => {
    const d = window.codeatlas.debug();
    d.api.select(null);
    d.api.explodeTo(99);
  });
  await shot("03-exploded", 2200);
  await act(() => {
    const d = window.codeatlas.debug();
    d.api.explodeTo(1); d.store.set({ lenses: new Set(d.world.groupKinds().slice(0, 2)) });
  });
  await shot("04-lenses", 2200);
  await act(() => {
    const d = window.codeatlas.debug();
    d.store.set({ lenses: new Set() });
    if (d.world.flows[0]) {
      d.api.startFlow(d.world.flows[0].id);
      d.api.setStep(2);
    }
  });
  await shot("05-flow", 3000);
  await act(() => window.codeatlas.debug().api.stopFlow());
  // One shot per registered layout, named for it (06-circuit, 06-factory); then back to the one the atlas opened in.
  const first = await page.evaluate(() => window.codeatlas.debug().store.state.strategy);
  for (const { name } of await page.evaluate(() => window.codeatlas.debug().layouts())) {
    await act((s) => window.codeatlas.debug().store.set({ strategy: s }), name);
    await shot(`06-${name}`, 2600);
  }
  await act((s) => window.codeatlas.debug().store.set({ strategy: s, theme: "light", labels: "more" }), first);
  await shot("07-light", 2600);
  // From straight above, the line and its belts read like a floor plan.
  await act(() => {
    const d = window.codeatlas.debug();
    d.store.set({ theme: "dark", labels: "few" });
    d.scene.viewFrom = [0, 1, 0.02];
    d.scene.trips.fit(false);
  });
  await shot("09-floor-plan", 2200);
  await page.goto(`http://127.0.0.1:${port}/gallery.html`);
  await shot("08-gallery", 2500);
} finally {
  if (errors.length) console.error("Console errors:\n" + errors.join("\n"));
  await browser.close();
  server.kill();
  if (!hadSidecar) rmSync(sidecar, { force: true });
}
process.exit(errors.length ? 1 : 0);
