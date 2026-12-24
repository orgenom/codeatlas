// Uses the viewer the way a person does, with a real pointer and real keys, on every surface
// it has, and says where it stutters. perf.mjs answers "what does a frame cost"; this answers
// "what did I feel": the gap between frames while something moves, and how long the page
// stood still after a press.
//
// Usage: node scripts/lag.mjs <atlas.json> [--budget] [--only text] [--profile] [--out file.json]
//                             [--viewer-dir dir] [--browser-dir dir] [-- codeatlas view options]
//        node scripts/lag.mjs --url http://127.0.0.1:PORT/ [...]
//
//   --url         use a `codeatlas view` that is already running, with whatever feeds it (a real
//                 OpenTelemetry stream, say). Nothing is sent to it: every request that would
//                 change something there (saved positions, the editor, the traffic controls) is
//                 answered in the page instead.

//   --budget      exit 1 when anything is rated "bad".
//   --only text   run only the scenarios whose id holds this text (comma separated).
//   --profile     record where the time went for each measurement (needs a build that is not
//                 minified to be readable: `npx vite build --minify false --outDir <dir>`,
//                 then --viewer-dir <dir>). Profiling itself slows the page a little, so
//                 read times from a run without it.
//   --browser-dir dir   keep the browser's own folder there between runs. A browser that is new
//                 compiles each drawing program the first time something needs it, and the
//                 page waits; one that has been here before has them on disk. Without this
//                 every run is a first visit. With it, the second run on is a returning reader.
//   LAG_GPU=1     the installed Chrome in a window, on this machine's own graphics card and
//                 at the screen's own refresh rate (needs playwright-core on NODE_PATH).
//                 Without it: headless with software drawing, where the page's own work reads
//                 true and anything the graphics card does reads slow.
//
// What is checked lives in lag/scenarios.mjs, one entry per surface. Add a surface there.
// The ratings are in `rate` below.
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, resolve } from "node:path";
import { scenarios } from "./lag/scenarios.mjs";

const need = createRequire(import.meta.url);
const real = process.env.LAG_GPU === "1";
const { chromium } = (() => { try { return need("playwright"); } catch { return need("playwright-core"); } })();

const argv = process.argv.slice(2);
const cut = argv.indexOf("--");
const own = cut < 0 ? argv : argv.slice(0, cut);
const passOn = cut < 0 ? [] : argv.slice(cut + 1);
const flag = (name) => own.includes(name);
const value = (name) => (own.includes(name) ? own[own.indexOf(name) + 1] : null);
const atlas = own.find((a, i) => !a.startsWith("--") && !["--only", "--out", "--viewer-dir", "--url", "--browser-dir"].includes(own[i - 1]));
const attach = value("--url");
if (!atlas && !attach) throw new Error("usage: node scripts/lag.mjs <atlas.json> [--budget] [--only text] [--profile] [--out file.json]");
const only = value("--only")?.split(",") ?? null;
const repo = resolve(import.meta.dirname, "../..");

// The viewer saves dragged positions beside the atlas. A run must leave that file as it found it.
const sidecar = atlas ? resolve(atlas).replace(/(\.atlas)?\.json$/, ".layout.json") : null;
const keep = sidecar && !attach && existsSync(sidecar) ? `${sidecar}.lag-keep` : null;
if (keep) copyFileSync(sidecar, keep);

const stop = (child) => {
  if (process.platform === "win32" && child.pid) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else child.kill();
};
const port = 8700 + Math.floor(Math.random() * 90);
const server = attach ? null : spawn(
  "uv",
  [
    "run", "--no-sync", "--quiet", "codeatlas", "view", resolve(atlas), "--no-open", "--port", String(port),
    // Nothing a click does here may reach outside the page: no editor is started, no receiver port is taken.
    "--editor", "codeatlas-lag-no-editor {path}:{line}",
    ...(passOn.includes("--otlp-port") ? [] : ["--otlp-port", "0"]),
    ...(value("--viewer-dir") ? ["--viewer-dir", resolve(value("--viewer-dir"))] : []),
    ...passOn,
  ],
  { cwd: repo, stdio: "inherit" },
);
if (server) await new Promise((r) => setTimeout(r, 3000));

const launch = real
  ? {
      channel: "chrome",
      headless: false,
      // A window behind another one is slowed down by the browser, which would read as lag.
      args: ["--start-maximized", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-features=CalculateNativeWinOcclusion"],
    }
  : { args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] };
const size = real ? { viewport: null } : { viewport: { width: 1600, height: 950 } };
const browserDir = value("--browser-dir");
const browser = browserDir ? null : await chromium.launch(launch);
const context = browser ? await browser.newContext(size) : await chromium.launchPersistentContext(resolve(browserDir), { ...launch, ...size });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 300)));
page.on("filechooser", () => {}); // Taken here, so no file window opens on the desktop.
page.on("download", (d) => void d.cancel().catch(() => {}));
context.on("page", (p) => p !== page && void p.close().catch(() => {}));
// Attached to someone's running map: look, never write.
if (attach) await page.route("**/*", (route) => (route.request().method() === "GET" ? route.continue() : route.fulfill({ status: 200, contentType: "application/json", body: "{}" })));
await page.addInitScript(readFileSync(resolve(import.meta.dirname, "lag/recorder.js"), "utf8"));

/** How one measurement is rated. `base` is the screen's frame time in ms. */
function rate(r, base) {
  if (r.error) return "error";
  if (r.kind === "move") {
    // Something is moving under the hand: any frame that comes late is seen.
    if (r.droppedPct <= 1 && r.worst <= base * 2.5) return "ok";
    if (r.droppedPct <= 8 && r.worst <= Math.max(50, base * 3.5)) return "slow";
    return "bad";
  }
  // A press: how long the page stood still before it answered.
  const wait = Math.max(r.worst, r.input);
  if (wait <= 50) return "ok";
  if (wait <= 100) return "slow";
  return "bad";
}

const results = [];
const skipped = [];
const session = flag("--profile") ? await context.newCDPSession(page) : null;
if (session) {
  await session.send("Profiler.enable");
  await session.send("Profiler.setSamplingInterval", { interval: 250 });
}

/**
 * What filled the longest wait of a measurement, from a CPU profile: the viewer's own functions by
 * the time spent in them and under them, and the browser calls (drawing, uploads, layout) by their own.
 * The profile's clock is not the page's: the measurement began where the recorder's marker ends in it.
 * A move also gets `across`: the same sums over the whole of it, since frames late all the way through
 * are not explained by the one longest wait.
 */
function hot(profile, row) {
  const dt = profile.timeDeltas ?? [];
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  let began = profile.startTime;
  let clock = profile.startTime;
  profile.samples.forEach((id, i) => {
    clock += dt[i] ?? 0;
    if (byId.get(id).callFrame.functionName === "lagMarker") began = clock;
  });
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const name = (c) => `${c.functionName || "(anonymous)"}${c.url ? ` ${c.url.split("/").pop().replace(/-[\w-]{8}\.js$/, "")}:${c.lineNumber + 1}` : ""}`;
  const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).filter(([, us]) => us >= 1000).map(([k, us]) => `${Math.round(us / 1000)}ms ${k}`);
  /** Where the time between two moments of the profile went. */
  const sum = (from, to) => {
    const under = new Map();
    const self = new Map();
    let busy = 0;
    let idle = 0;
    let at = profile.startTime;
    profile.samples.forEach((id, i) => {
      at += dt[i] ?? 0;
      if (at < from || at > to) return;
      const us = dt[i] ?? 0;
      const f = byId.get(id).callFrame;
      if (["(idle)", "(program)", "(root)"].includes(f.functionName)) return void (idle += us);
      busy += us;
      self.set(name(f), (self.get(name(f)) ?? 0) + us);
      const seen = new Set();
      for (let n = id; n != null; n = parent.get(n)) {
        const c = byId.get(n).callFrame;
        if (!c.url || c.functionName === "") continue;
        const k = name(c);
        if (seen.has(k)) continue;
        seen.add(k);
        under.set(k, (under.get(k) ?? 0) + us);
      }
    });
    return { busyMs: Math.round(busy / 1000), idleMs: Math.round(idle / 1000), under: top(under, 16), self: top(self, 10) };
  };
  const wait = row.waits?.[0];
  // With no late frame there is nothing to explain: the whole measurement is summed instead.
  const from = wait ? began + wait.after * 1000 : -Infinity;
  const worst = sum(from, wait ? from + wait.ms * 1000 : Infinity);
  // A move that is late all the way through is not explained by its one longest wait: the whole of it is summed too.
  const across = wait && row.kind === "move" ? { across: sum(began, Infinity) } : {};
  return { markMs: Math.round((began - profile.startTime) / 1000), spanMs: Math.round((clock - profile.startTime) / 1000), waitMs: wait?.ms ?? 0, ...worst, ...across };
}

const ctx = {
  page,
  real,
  tag: "",
  base: 16.7,
  size: { width: 1600, height: 950 },
  skipped,
  /** Run something in the page with the viewer's test handle: fn(debug, arg). */
  d: (fn, arg) => page.evaluate(([f, a]) => new Function("a", `return (${f})(window.codeatlas.debug(), a)`)(a), [fn.toString(), arg]),
  wait: (ms) => page.waitForTimeout(ms),
  /** Wait until frames have come on time for `settle` ms and the viewer has nothing queued. */
  calm: (settle = 400, cap = 15000) =>
    page.evaluate(
      ({ settle, cap }) =>
        new Promise((done) => {
          const t0 = performance.now();
          const check = () => {
            const b = window.__lag.busy();
            if ((b.calm >= settle && !b.pending) || performance.now() - t0 > cap) done();
            else setTimeout(check, 40);
          };
          check();
        }),
      { settle, cap },
    ),
  /**
   * Measure one thing. kind "move" is something that goes on while the hand moves (frames are
   * counted while fn runs); kind "press" is one press and what follows it (watched until calm).
   */
  async measure(surface, action, kind, fn, { settle = 350, cap = 20000 } = {}) {
    if (session) {
      await session.send("Profiler.start");
      // The profiler takes a moment to begin sampling: without this the first frames of a press are missing.
      await page.waitForTimeout(150);
    }
    await page.evaluate((marked) => (marked && window.__lag.lagMarker(), window.__lag.start()), Boolean(session));
    let error = null;
    try {
      await fn();
    } catch (e) {
      error = String(e).split("\n")[0].slice(0, 160);
    }
    if (kind === "press") await ctx.calm(settle, cap);
    const r = await page.evaluate(() => window.__lag.stop());
    const row = { surface, action, kind, at: ctx.tag, ...r, error };
    if (session) {
      const { profile } = await session.send("Profiler.stop");
      Object.assign(row, hot(profile, row));
    }
    row.rating = rate(row, ctx.base);
    results.push(row);
    const mark = { ok: "ok  ", slow: "SLOW", bad: "BAD ", error: "ERR " }[row.rating];
    const said = kind === "move" ? `${row.fps} fps, worst frame ${row.worst} ms, ${row.droppedPct}% late` : `stood still ${Math.round(Math.max(row.worst, row.input))} ms${row.droppedPct > 1 ? `, then ${row.droppedPct}% of frames late` : ""}`;
    console.log(`${mark} ${ctx.tag ? `[${ctx.tag}] ` : ""}${surface}: ${action}  (${said})${error ? `  ${error}` : ""}`);
    if (kind === "move") await ctx.calm(250, 8000);
    return row;
  },
  /** Move the real pointer along a path for `ms`, about as often as a mouse reports. at(k) gives the point for k in 0..1. */
  async glide(at, ms) {
    const t0 = Date.now();
    for (;;) {
      const k = Math.min(1, (Date.now() - t0) / ms);
      const p = at(k);
      await page.mouse.move(p.x, p.y);
      if (k >= 1) break;
      await new Promise((r) => setTimeout(r, 5));
    }
  },
  line: (a, b) => (k) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }),
  /** Put the view back to how the run began: state, camera, and every tray, card and dock shut. */
  async reset() {
    await page.keyboard.press("Escape").catch(() => {});
    await page.evaluate(() => {
      const d = window.codeatlas.debug();
      const base = window.__lagBase;
      for (const sel of [".bar [data-tray][aria-expanded='true']", ".stories:not([hidden]) button[aria-label='Close']", ".live-tray:not([hidden]) .close", ".live-bar .live-fold", ".matrix:not([hidden]) header button"]) document.querySelector(sel)?.click();
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      const s = d.store.state;
      if (s.flow) d.api.stopFlow();
      const patch = {};
      for (const k of Object.keys(base.state)) {
        const want = base.state[k];
        const have = s[k];
        if (want instanceof Set) {
          if (!(have instanceof Set) || have.size !== want.size || [...want].some((x) => !have.has(x))) patch[k] = new Set(want);
        } else if (JSON.stringify(want) !== JSON.stringify(have)) patch[k] = want === null ? null : structuredClone(want);
      }
      d.store.set(patch);
      d.store.flush();
      d.scene.controls.setView(d.scene.camera.position.clone().fromArray(base.pose.position), d.scene.controls.target.clone().fromArray(base.pose.target));
      d.scene.trips.cameraMove = null;
      d.scene.invalidate();
    });
    await page.mouse.move(ctx.size.width / 2, 8);
    await ctx.calm(250, 30000);
  },
  /** Remember the view as it is now as the one `reset` goes back to. */
  rebase: (tag = "") => {
    ctx.tag = tag;
    return page.evaluate(() => {
      const d = window.codeatlas.debug();
      const state = {};
      for (const [k, v] of Object.entries(d.store.state)) state[k] = v instanceof Set ? new Set(v) : v === null ? null : structuredClone(v);
      window.__lagBase = { state, pose: d.scene.trips.pose() };
    });
  },
  /**
   * Where things are on screen right now, by asking the viewer what is drawn at points of a grid:
   * one clear point per kind of thing (entity, edge, mark...), and for entities a few of them.
   */
  spots: () =>
    page.evaluate(() => {
      const d = window.codeatlas.debug();
      const canvas = d.scene.renderer.domElement;
      const box = canvas.getBoundingClientRect();
      const found = {};
      const cols = 36;
      const rows = 20;
      for (let j = 1; j < rows; j++)
        for (let i = 1; i < cols; i++) {
          const x = box.left + (box.width * i) / cols;
          const y = box.top + (box.height * j) / rows;
          const top = document.elementFromPoint(x, y);
          if (top !== canvas && !top?.closest(".labels")) continue;
          const pick = d.scene.pointing.pick({ clientX: x, clientY: y });
          const type = pick ? (pick.type === "entity" && pick.part && pick.part !== "body" ? `entity:${pick.part}` : pick.type) : "empty";
          (found[type] ??= []).push({ x: Math.round(x), y: Math.round(y), id: pick?.id ?? pick?.key ?? null });
        }
      // Middle-most first, so presses land where a person would look.
      const cx = box.left + box.width / 2;
      const cy = box.top + box.height / 2;
      for (const list of Object.values(found)) list.sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy));
      return found;
    }),
  /**
   * Press every control a surface holds, one at a time, measuring each and putting the view back
   * after it. `open` brings the surface up (it is called again whenever the surface has gone).
   */
  async sweep(surface, selector, open, { limit = 80 } = {}) {
    const list = () =>
      page.evaluate((selector) => {
        const seen = [];
        for (const root of document.querySelectorAll(selector))
          for (const el of root.querySelectorAll("button, input, select, summary, a[href], [role=tab], [role=slider], [role=menuitem], [onclick]")) {
            const box = el.getBoundingClientRect();
            if (!box.width || !box.height || el.disabled || el.closest("[hidden]")) continue;
            const label = (el.getAttribute("aria-label") || el.textContent?.trim() || el.getAttribute("title") || el.getAttribute("placeholder") || el.tagName).replace(/\s+/g, " ").slice(0, 48);
            seen.push({ label, tag: el.tagName, type: el.getAttribute("type") ?? "" });
          }
        return seen;
      }, selector);
    await open();
    await ctx.wait(150);
    const first = await list();
    const counts = new Map();
    let done = 0;
    for (const item of first) {
      const nth = counts.get(item.label) ?? 0;
      counts.set(item.label, nth + 1);
      // Things that reach outside the page (the clipboard, a download, a file window) are left alone.
      if (/copy|download|save file|open (a )?file|\.json|sidecar|forget|reset the layout/i.test(item.label)) {
        skipped.push(`${surface}: ${item.label} (reaches outside the page)`);
        continue;
      }
      if (done++ >= limit) {
        skipped.push(`${surface}: ${first.length - limit} more controls past the first ${limit}`);
        break;
      }
      await open();
      const handle = await page.evaluateHandle(
        ({ selector, label, nth }) => {
          let n = 0;
          for (const root of document.querySelectorAll(selector))
            for (const el of root.querySelectorAll("button, input, select, summary, a[href], [role=tab], [role=slider], [role=menuitem], [onclick]")) {
              const box = el.getBoundingClientRect();
              if (!box.width || !box.height || el.disabled || el.closest("[hidden]")) continue;
              const l = (el.getAttribute("aria-label") || el.textContent?.trim() || el.getAttribute("title") || el.getAttribute("placeholder") || el.tagName).replace(/\s+/g, " ").slice(0, 48);
              if (l === label && n++ === nth) return el;
            }
          return null;
        },
        { selector, label: item.label, nth },
      );
      const el = handle.asElement();
      if (!el) {
        skipped.push(`${surface}: ${item.label} (gone when its turn came)`);
        continue;
      }
      await el.scrollIntoViewIfNeeded().catch(() => {});
      const box = await el.boundingBox();
      if (!box) continue;
      const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const name = `${item.label}${nth ? ` #${nth + 1}` : ""}`;
      if (item.tag === "SELECT") {
        const next = await el.evaluate((s) => s.options[(s.selectedIndex + 1) % s.options.length]?.value);
        await ctx.measure(surface, `choose in "${name}"`, "press", () => el.selectOption(next));
      } else if (item.tag === "INPUT" && item.type === "range") {
        await ctx.measure(surface, `drag slider "${name}"`, "move", async () => {
          await page.mouse.move(box.x + box.width * 0.2, mid.y);
          await page.mouse.down();
          await ctx.glide(ctx.line({ x: box.x + box.width * 0.2, y: mid.y }, { x: box.x + box.width * 0.85, y: mid.y }), 900);
          await page.mouse.up();
        });
      } else if (item.tag === "INPUT" && !["checkbox", "radio", "button"].includes(item.type)) {
        await ctx.measure(surface, `type in "${name}"`, "press", async () => {
          await page.mouse.click(mid.x, mid.y);
          await page.keyboard.type("a", { delay: 30 });
        });
      } else {
        await ctx.measure(surface, `press "${name}"`, "press", () => page.mouse.click(mid.x, mid.y));
      }
      await ctx.reset();
    }
  },
};

let failed = false;
try {
  await page.goto(attach ?? `http://127.0.0.1:${port}/`);
  if (browserDir) {
    // The kept browser is for its drawing caches only: what the page itself remembers starts empty, as on a first visit.
    await page.evaluate(() => (localStorage.clear(), sessionStorage.clear()));
    await page.reload();
  }
  await page.waitForFunction(() => window.codeatlas?.debug().frame() && (document.querySelector("#loading")?.hidden ?? true), null, { timeout: 180000 });
  await page.waitForTimeout(1500);
  ctx.size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const info = await ctx.d((d) => {
    const gl = d.scene.renderer.getContext();
    const card = gl.getExtension("WEBGL_debug_renderer_info");
    return { card: card ? gl.getParameter(card.UNMASKED_RENDERER_WEBGL) : "unknown", entities: d.world.entities.size, links: d.world.links?.length ?? null, dpr: devicePixelRatio };
  });
  const name = atlas ? basename(atlas) : attach;
  console.log(`${name}: ${info.entities} entities, window ${ctx.size.width}x${ctx.size.height} at ${info.dpr}x, ${info.card}`);

  // The first-visit card is one of the surfaces; what follows it is measured from the plain map.
  for (const sc of scenarios.filter((s) => s.first)) if (!only || only.some((o) => sc.id.includes(o))) await sc.run(ctx);
  await page.getByText("Just show me the map").click({ timeout: 1500 }).catch(() => {});
  await page.waitForTimeout(800);
  await ctx.calm(400, 60000);
  ctx.base = await page.evaluate(() => window.__lag.calibrate());
  console.log(`screen frame time ${ctx.base.toFixed(1)} ms (${Math.round(1000 / ctx.base)} Hz)`);
  info.live = await page.evaluate(() => document.querySelector(".live-bar")?.innerText.replace(/\s+/g, " ").trim() ?? null);
  if (info.live) console.log(`live bar says: ${info.live}`);
  await ctx.rebase("");

  for (const sc of scenarios.filter((s) => !s.first)) {
    if (only && !only.some((o) => sc.id.includes(o))) continue;
    try {
      if (sc.when && !(await sc.when(ctx))) {
        skipped.push(`${sc.id}: not on this map`);
        continue;
      }
      await ctx.reset();
      await sc.run(ctx);
    } catch (e) {
      console.log(`ERR  ${sc.id}: ${String(e).split("\n")[0].slice(0, 200)}`);
      results.push({ surface: sc.id, action: "(scenario failed)", kind: "press", rating: "error", error: String(e).split("\n")[0].slice(0, 200), at: ctx.tag });
    }
  }
  const tally = { ok: 0, slow: 0, bad: 0, error: 0 };
  for (const r of results) tally[r.rating]++;
  console.log(`\n${results.length} measurements: ${tally.ok} ok, ${tally.slow} slow, ${tally.bad} bad, ${tally.error} could not run. ${skipped.length} left out.`);
  if (errors.length) console.log(`page errors:\n  ${[...new Set(errors)].join("\n  ")}`);
  const out = value("--out");
  if (out) writeFileSync(out, JSON.stringify({ atlas: name, ...info, window: ctx.size, frameMs: ctx.base, real, tally, results, skipped, errors: [...new Set(errors)] }, null, 1));
  failed = flag("--budget") && tally.bad > 0;
} finally {
  await (browser ?? context).close().catch(() => {});
  if (server) stop(server);
  if (keep) {
    copyFileSync(keep, sidecar);
    rmSync(keep);
  } else if (sidecar && !attach && existsSync(sidecar)) rmSync(sidecar);
}
process.exit(failed ? 1 : 0);
