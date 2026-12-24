// Measures what the viewer costs per frame and per interaction, so a slow-down
// shows up as a number. Usage: node scripts/perf.mjs <atlas.json> [--budget] [--root id=path ...]
// Runs headless with software rendering, so read the numbers relative to an
// earlier run, not as what a real graphics card would do. PERF_GPU=1 opens the
// installed Chrome in a window instead, on the machine's own graphics card
// (needs `playwright-core` where Node can find it, e.g. via NODE_PATH).
//
// The scene is measured fully exploded, the heaviest view. With --budget the
// run fails (exit 1) on an atlas of 450 entities or more when the first visit
// to any explode level costs more than PERF_BUDGET_MS (default 200; a first
// visit is the expensive one, going back to a level already seen is cached),
// or when the frame costs what a big map must never cost: more than 200 draw
// calls or objects, more than 6 ms of the viewer's own work per frame while
// turning, a slow click, or any frame drawn while nothing changes (with motion off, and with motion on
// and no live data: nothing may loop for ever without live data). The limits
// are in the list near the end of this file.
// For a synthetic atlas of a given size: `npm run bench:atlas -- 460 out.atlas.json`
// (about 500 entities). `npm run bench` measures the same layout and routing in
// Node without a browser, and `npm run bench -- --budget` fails the same way.
import { spawn } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";

const need = createRequire(import.meta.url);
const real = process.env.PERF_GPU === "1";
const { chromium } = (() => { try { return need("playwright"); } catch { return need("playwright-core"); } })();
const argv = process.argv.slice(2);
const budget = argv.includes("--budget") ? Number(process.env.PERF_BUDGET_MS ?? 200) : null;
const [atlas, ...rest] = argv.filter((a) => a !== "--budget");
if (!atlas) throw new Error("usage: node scripts/perf.mjs <atlas.json>");
const repo = resolve(import.meta.dirname, "../..");
const sidecar = resolve(atlas).replace(/(\.atlas)?\.json$/, ".layout.json");
const hadSidecar = existsSync(sidecar);
const port = 8900 + Math.floor(Math.random() * 90);
const server = spawn("uv", ["run", "--quiet", "codeatlas", "view", resolve(atlas), "--no-open", "--port", String(port), ...rest], { cwd: repo, stdio: "inherit" });
await new Promise((r) => setTimeout(r, 2500));
const browser = await chromium.launch(
  real
    ? { channel: "chrome", headless: false, args: ["--disable-frame-rate-limit", "--disable-gpu-vsync"].slice(process.env.PERF_VSYNC === "1" ? 2 : 0) }
    : { args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] },
);
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
page.on("pageerror", (e) => console.error(String(e)));

try {
  await page.goto(`http://127.0.0.1:${port}/${process.env.PERF_HASH ?? ""}`);
  await page.waitForFunction(() => window.codeatlas?.debug().frame(), null, { timeout: 120000 });
  if (process.env.PERF_STRATEGY) await page.evaluate((s) => window.codeatlas.debug().store.set({ strategy: s }), process.env.PERF_STRATEGY);
  await page.waitForTimeout(2500);
  const result = await page.evaluate(async () => {
    const d = window.codeatlas.debug();
    const scene = d.scene;
    const world = d.world;
    let depth = 0;
    for (const node of world.entities.values()) if (node.children.length) depth = Math.max(depth, world.ancestors(node.id).length + 1);
    const cold = [];
    const ready = [];
    // First visit to every explode level, shallowest first: the cost a reader pays on each notch.
    // A big scene's belts are routed in a worker: the page answers at once (cold) and the belts
    // arrive a little later (ready). The budget is on the first, which is what blocks the page.
    for (let level = 0; level <= depth; level++) {
      const t = performance.now();
      d.api.explodeTo(level);
      d.store.flush();
      cold.push(Math.round(performance.now() - t));
      while (d.frame().routesPending) await new Promise((r) => setTimeout(r, 5));
      ready.push(Math.round(performance.now() - t));
    }
    const frames = (ms) =>
      new Promise((done) => {
        let n = 0;
        const start = performance.now();
        const tick = () => (performance.now() - start > ms ? done((n * 1000) / (performance.now() - start)) : (n++, requestAnimationFrame(tick)));
        requestAnimationFrame(tick);
      });
    const out = {};
    const gl = scene.renderer.getContext();
    const card = gl.getExtension("WEBGL_debug_renderer_info");
    out.renderer = card ? gl.getParameter(card.UNMASKED_RENDERER_WEBGL) : "unknown";
    out.entities = world.entities.size;
    out.coldExplodeMs = cold.join(" / ");
    out.worstColdExplodeMs = Math.max(...cold);
    out.beltsReadyMs = ready.join(" / ");
    await new Promise((r) => setTimeout(r, 300));
    const info = scene.renderer.info;
    out.nodes = d.frame().nodes.length;
    out.edges = d.frame().edges.length;
    out.drawCalls = info.render.calls;
    out.objects = scene.stats().objects;
    out.copies = scene.stats().copies;
    out.marks = d.frame().marks.length;
    out.heapMB = Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1e6);
    out.triangles = info.render.triangles;
    out.geometries = info.memory.geometries;
    out.rendersPerSecondIdle = scene.stats ? await (async () => { const a = scene.stats().renders; await new Promise((r) => setTimeout(r, 2000)); return (scene.stats().renders - a) / 2; })() : "n/a";
    out.fpsIdle = Math.round(await frames(2000));
    // With motion on but no live data, nothing may loop for ever (only short one-shot motion is allowed), so once
    // what was opened has settled a still scene draws nothing either. Catches an endless animation coming back.
    for (let waited = 0; waited < 10000 && (scene.parts.unsettled?.size || scene.names.pinsDue); waited += 200) {
      await new Promise((r) => setTimeout(r, 200));
    }
    await new Promise((r) => setTimeout(r, 800));
    if (scene.stats) {
      const a = scene.stats().renders;
      await new Promise((r) => setTimeout(r, 1000));
      out.rendersPerSecondStillMotionOn = scene.stats().renders - a;
    }
    // With looping animations off, a still scene should draw nothing at all.
    d.store.set({ motion: false });
    await new Promise((r) => setTimeout(r, 600));
    if (scene.stats) {
      const a = scene.stats().renders;
      await new Promise((r) => setTimeout(r, 1000));
      out.rendersPerSecondStill = scene.stats().renders - a;
    }
    d.store.set({ motion: true });
    // Turning the camera: frames a second while it moves.
    if (scene.controls?.setView) {
      const target = scene.controls.target.clone();
      const start = scene.camera.position.clone();
      let n = 0;
      const t1 = performance.now();
      while (performance.now() - t1 < 2600) {
        const a = (performance.now() - t1) / 1500;
        scene.controls.setView(start.clone().applyAxisAngle(new start.constructor(0, 1, 0), a), target);
        await new Promise((r) => requestAnimationFrame(r));
        n++;
      }
      out.fpsWhileTurning = Math.round(n / 2.6);
      // The viewer's own work per frame while the camera moves. Unlike frames a second this does
      // not depend on the graphics card, so it means the same here as on a real one.
      out.scriptMsPerFrameTurning = scene.stats().scriptMs;
      scene.controls.setView(start, target);
    }
    // Hovering: sweep the pointer across the canvas.
    const canvas = scene.renderer.domElement;
    const rect = canvas.getBoundingClientRect();
    let t0 = performance.now();
    for (let i = 0; i < 300; i++) {
      canvas.dispatchEvent(new PointerEvent("pointermove", { clientX: rect.left + 300 + (i * 3.3) % 1000, clientY: rect.top + 250 + (i * 1.7) % 450, bubbles: true }));
      await Promise.resolve();
    }
    out.msPerPointerMove = +((performance.now() - t0) / 300).toFixed(3);
    // Exploding: what one step of the slider costs before the next frame.
    t0 = performance.now();
    for (let i = 1; i <= 20; i++) {
      d.api.explodeTo(i % 4);
      d.store.flush();
    }
    out.msPerExplodeStep = +((performance.now() - t0) / 20).toFixed(2);
    out.fpsWhileExploding = Math.round(await frames(1000));
    d.api.explodeTo(depth);
    // Selecting: glass focus.
    const ids = d.frame().nodes.map((n) => n.id);
    t0 = performance.now();
    for (let i = 0; i < 20; i++) {
      d.api.select({ type: "entity", id: ids[i % ids.length] });
      d.store.flush();
    }
    out.msPerSelect = +((performance.now() - t0) / 20).toFixed(2);
    d.api.select(null);
    return out;
  });
  console.table(result);
  if (budget != null && result.entities >= 450) {
    // What must hold on any map, however big: these do not grow with the map when the design holds.
    // Times are given room for a slow shared machine; counts are exact.
    const limits = [
      ["worstColdExplodeMs", result.entities >= 1500 ? Math.max(budget, 600) : budget, "an explode step blocked the page for"],
      ["drawCalls", 200, "draw calls a frame"],
      ["objects", 200, "objects the renderer walks a frame"],
      ["scriptMsPerFrameTurning", 6, "ms of the viewer's own work per frame while turning"],
      ["msPerSelect", result.entities >= 1500 ? 120 : 60, "ms for a click to take effect"],
      ["msPerPointerMove", 2, "ms per pointer move"],
      ["rendersPerSecondStill", 0, "frames a second drawn while nothing changes"],
      ["rendersPerSecondStillMotionOn", 0, "frames a second drawn while nothing changes, with motion on and no live data"],
    ];
    for (const [name, limit, what] of limits) {
      if (typeof result[name] !== "number" || result[name] <= limit) continue;
      console.error(`Over budget: ${what} ${result[name]}, the budget is ${limit}.`);
      process.exitCode = 1;
    }
  }
} finally {
  await browser.close();
  server.kill();
  if (!hadSidecar && existsSync(sidecar)) rmSync(sidecar);
}
