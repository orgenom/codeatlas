// An end-to-end check in a real browser: serves the tiny atlas with
// `codeatlas view`, then exercises the things unit tests cannot reach.
// Usage: node scripts/smoke.mjs   (needs Playwright, see screenshots.mjs)
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)("playwright"));
} catch {
  console.error("The smoke check needs Playwright and its Chromium, installed once per machine:\n  npm install -g playwright\n  npx playwright install chromium\n(scripts/check.py points NODE_PATH at the global packages; or set NODE_PATH yourself.)");
  process.exit(1);
}
// `uv run` starts codeatlas, which starts Python. On Windows, killing uv leaves those running,
// holding the port and the console, so a piped run never ends: stop the whole tree there.
const stop = (child) => {
  if (process.platform === "win32" && child.pid) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else child.kill();
};
const repo = resolve(import.meta.dirname, "../..");
const atlas = resolve(repo, "examples/tiny/tiny.atlas.json");
const sidecar = resolve(repo, "examples/tiny/tiny.layout.json");
rmSync(sidecar, { force: true });
const port = 8800 + Math.floor(Math.random() * 90);
const server = spawn(
  "uv",
  ["run", "--quiet", "codeatlas", "view", atlas, "--no-open", "--port", String(port), "--root", `tinytodo=${resolve(repo, "examples/tiny/project")}`, "--editor", "definitely-not-an-editor {path}:{line}"],
  { cwd: repo, stdio: "inherit" },
);
await new Promise((r) => setTimeout(r, 2500));

const failures = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failures.push(name);
};

const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
// Two checks below expect the server to refuse a request, which the browser logs.
page.on("console", (m) => m.type() === "error" && !m.text().startsWith("Failed to load resource") && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));
const url = `http://127.0.0.1:${port}/`;
const ready = () => page.waitForFunction(() => window.codeatlas?.debug().frame(), null, { timeout: 20000 });
const settle = (ms = 500) => page.waitForTimeout(ms);

try {
  // A link that names a layout shows it for that visit and writes nothing beside the atlas.
  const layoutNow = () => page.evaluate(() => window.codeatlas.debug().store.state.strategy);
  await page.goto(url);
  await ready();
  const own = await layoutNow();
  const lent = own === "factory" ? "circuit" : "factory";
  await page.goto(`${url}?layout=${lent}`);
  await ready();
  await settle(1500);
  check("a ?layout= link opens in that layout and writes no file", (await layoutNow()) === lent && !existsSync(sidecar), JSON.stringify({ lent, now: await layoutNow(), file: existsSync(sidecar) }));
  await page.goto(url);
  await ready();
  check("the next plain visit opens as before", (await layoutNow()) === own, await layoutNow());
  const counts = await page.evaluate(() => {
    const f = window.codeatlas.debug().frame();
    return { nodes: f.nodes.length, edges: f.edges.length, enclosures: f.enclosures.length };
  });
  check("the atlas renders", counts.nodes > 5 && counts.edges > 3, JSON.stringify(counts));

  // Where reading starts: the people the atlas draws answer for their stories and flows (story/people.ts),
  // and no start is scattered over the map. An atlas that draws no people gets a walker at each start instead.
  const starts = await page.evaluate(() => {
    const d = window.codeatlas.debug();
    const people = [...d.world.entities.values()].filter((e) => e.raw.kind === "actor").map((e) => e.id);
    const walkers = d.frame().extras.filter((e) => e.kind === "figure" && e.ref.type === "start").map((e) => e.ref.id);
    return { people, walkers, shown: d.frame().nodes.filter((n) => people.includes(n.id)).length };
  });
  await settle(600);
  check("reading starts from the people on the map, or from a walker where there are none", starts.people.length ? starts.shown > 0 && starts.walkers.length === 0 : starts.walkers.length > 0, JSON.stringify(starts));

  // Child atlas: opening mailer.py fetches and merges mailer.atlas.json.
  const before = await page.evaluate(() => window.codeatlas.debug().world.entities.size);
  await page.evaluate(() => window.codeatlas.debug().api.toggleOpen("todo/server/mailer"));
  await settle();
  const child = await page.evaluate(() => {
    const d = window.codeatlas.debug();
    return { size: d.world.entities.size, shown: d.frame().nodes.filter((n) => n.id.startsWith("todo/server/mailer::")).length };
  });
  check("a child atlas loads and shows under its entity", child.size > before && child.shown > 0, JSON.stringify(child));

  // Glass focus.
  await page.evaluate(() => window.codeatlas.debug().api.select({ type: "entity", id: "todo/server/service" }));
  await settle();
  const glass = await page.evaluate(() => {
    const f = window.codeatlas.debug().frame();
    return { glass: f.nodes.filter((n) => n.glass).length, solid: f.nodes.filter((n) => !n.glass).length };
  });
  check("selecting turns everything unrelated to glass", glass.glass > 0 && glass.solid > 1, JSON.stringify(glass));
  check("the detail panel shows notes", (await page.locator(".panel .notes, .panel .lead-why").count()) > 0);
  const inferred = await page.evaluate(() => {
    const d = window.codeatlas.debug();
    const entity = [...d.world.entities.values()].find((e) => (e.raw.notes ?? []).some((n) => !(n.evidence ?? []).length));
    if (entity) d.api.reveal(entity.id);
    return entity?.id ?? null;
  });
  await settle();
  check("a note without evidence is marked inferred", inferred !== null && (await page.locator(".panel .note.inferred .mark, .panel .lead-why.inferred").count()) > 0, String(inferred));
  await page.evaluate(() => window.codeatlas.debug().api.select({ type: "entity", id: "todo/server/service" }));
  await settle();

  // Evidence opens in the editor through the server, which refuses unknown editors cleanly.
  // Sources sit folded under each note; open the first that has a file. The pointer goes over the panel
  // first, as a reader's does: the tiny atlas's live sim ticks, and live data rebuilds the panel unless the
  // pointer is over it (refreshPanel in ui/panel.ts), so a click that starts off the panel can lose its button.
  await page.locator(".panel").hover({ position: { x: 40, y: 40 } });
  await page.evaluate(() => {
    const d = [...document.querySelectorAll(".panel details.sources")].find((x) => x.querySelector(".ref button"));
    if (d) d.open = true;
  });
  const open = page.locator(".panel details.sources[open] .ref button").first();
  if (await open.count()) {
    await open.click();
    await settle(600);
    check("open-in-editor reports a missing editor instead of failing silently", (await page.locator(".toast").innerText()).includes("not found"));
  }

  // Search.
  await page.keyboard.press("Escape");
  await page.keyboard.press("/");
  await page.locator(".bar .find").fill("sqlite");
  await page.keyboard.press("Enter");
  await settle();
  const selected = await page.evaluate(() => window.codeatlas.debug().store.state.selection);
  check("search finds and reveals an entity", selected?.id?.includes("sqlite") ?? false, JSON.stringify(selected));
  check("arriving clears a plain-word filter", (await page.evaluate(() => window.codeatlas.debug().store.state.filter)) === "");

  // Flow playback.
  await page.evaluate(() => {
    const d = window.codeatlas.debug();
    d.api.startFlow(d.world.flows[0].id);
  });
  await settle();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await settle();
  const flow = await page.evaluate(() => {
    const d = window.codeatlas.debug();
    return { step: d.store.state.flow.step, lit: d.frame().nodes.filter((n) => n.lit).length + d.frame().enclosures.filter((n) => n.lit).length };
  });
  check("arrow keys step through a flow and light the step", flow.step === 2 && flow.lit === 1, JSON.stringify(flow));
  check("one caption line is on screen", (await page.locator(".stories .story-caption").innerText()).length > 0);

  // The address bar restores the view.
  const hash = await page.evaluate(() => location.hash);
  await page.goto(url + hash);
  await page.reload();
  await ready();
  const restored = await page.evaluate(() => window.codeatlas.debug().store.state.flow);
  check("a shared link restores the flow and step", restored?.step === 2, hash);
  await page.evaluate(() => window.codeatlas.debug().api.stopFlow());

  // While a story travels to the next place, a card over the map says why (story/reason.ts).
  await page.evaluate(() => window.codeatlas.debug().api.startFlow("add-todo"));
  await settle();
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
  await settle(300);
  const why = await page.locator(".story-why").evaluate((el) => ({ text: el.textContent, on: el.classList.contains("is-on") }));
  check("a step's why shows over the map as the story goes there", why.on && why.text.includes("Only the store talks to the database."), JSON.stringify(why));
  check("the dock says the why above the caption", (await page.locator(".stories .story-why-line").innerText()).includes("Only the store"));
  await page.evaluate(() => window.codeatlas.debug().api.stopFlow());

  // At a decision, playback stops and a card over the map asks which way; picking one plays on down it (story/fork.ts).
  const fork = await page.evaluate(() => {
    const d = window.codeatlas.debug().stories();
    // Asking which way is how a story walked stop by stop meets a decision; told as scenes it draws the other way as a road.
    d.tell("stops");
    d.open("todo/week-of-todos");
    const at = d.reading().chapters.findIndex((c) => c.kind === "choice");
    d.chapter(at - 1);
    d.play();
    return at;
  });
  // Play carries on the chapter picked while paused (its five stops and an ask on the way), then stops at the decision.
  await page.waitForFunction(() => window.codeatlas.debug().stories().reading()?.fork?.waiting === true, null, { timeout: 60000 }).catch(() => {});
  check("playback stops at a decision and asks on the map", await page.locator(".story-fork").isVisible(), String(fork));
  await page.locator(".story-fork-way").nth(1).click();
  const picked = await page.evaluate(() => window.codeatlas.debug().stories().reading());
  check("picking a way plays on down it", picked.playing && picked.chapter > fork, JSON.stringify({ chapter: picked.chapter, playing: picked.playing }));
  await page.evaluate(() => window.codeatlas.debug().stories().close());

  // A story is told as a few animated scenes by default (story/scenes.ts, story/stage.ts): one per beat, each waits for Next.
  const scenes = await page.evaluate(() => {
    const d = window.codeatlas.debug().stories();
    d.tell("scenes");
    d.open("todo/week-of-todos");
    const before = d.reading();
    d.play();
    return { told: before.told, count: before.chapters.length, chapter: before.chapter, playing: d.reading().playing, started: d.reading().chapter };
  });
  check("a story opens as a handful of scenes and plays the first", scenes.told === "scenes" && scenes.count >= 2 && scenes.count <= 8 && scenes.chapter === -1 && scenes.playing && scenes.started === 0, JSON.stringify(scenes));
  await page.waitForFunction(() => window.codeatlas.debug().stories().debug().stage.ended, null, { timeout: 60000 }).catch(() => {});
  const ended = await page.evaluate(() => ({ ...window.codeatlas.debug().stories().debug().stage, scenes: undefined, pins: document.querySelectorAll(".story-qa-pin.is-on").length, flow: window.codeatlas.debug().store.state.flow }));
  check("a scene plays to its end, leaves what each part gave on the map, and waits for Next", ended.ended && !ended.playing && ended.index === 0 && ended.pins > 0 && ended.flow === null, JSON.stringify(ended));
  await page.keyboard.press("ArrowRight");
  await settle(300);
  const second = await page.evaluate(() => window.codeatlas.debug().stories().reading());
  check("Next plays the next scene", second.chapter === 1 && second.playing, JSON.stringify({ chapter: second.chapter, playing: second.playing }));
  await page.locator(".stories .tell").click();
  const walked = await page.evaluate(() => window.codeatlas.debug().stories().reading());
  check("Step through walks the same story stop by stop", walked.told === "stops" && walked.chapters.length > scenes.count, JSON.stringify({ told: walked.told, chapters: walked.chapters.length }));
  await page.evaluate(() => { const d = window.codeatlas.debug().stories(); d.tell("scenes"); d.close(); });

  // Dragging saves to the sidecar file, and the layout honours it after a reload.
  await page.goto(url);
  await ready();
  await settle(1200);
  const point = await page.evaluate(() => {
    const d = window.codeatlas.debug();
    const node = d.frame().nodes.find((n) => n.id === "todo/client");
    const p = new d.scene.camera.position.constructor(...node.center).project(d.scene.camera);
    return { x: ((p.x + 1) / 2) * innerWidth, y: ((1 - p.y) / 2) * innerHeight };
  });
  await page.keyboard.down("Shift");
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x - 90, point.y - 60, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await settle(1200);
  const saved = existsSync(sidecar) ? JSON.parse(readFileSync(sidecar, "utf8")) : null;
  const pin = saved?.positions?.factory?.["todo/client"];
  check("shift-drag writes the sidecar file", Array.isArray(pin), JSON.stringify(saved?.positions ?? null));
  await page.reload();
  await ready();
  const local = await page.evaluate(() => window.codeatlas.debug().frame().layout.get("todo/client").local);
  check("the dragged position survives a reload", Array.isArray(pin) && Math.abs(local[0] - pin[0]) < 0.01, JSON.stringify(local));

  // The factory layout: links are belts, in straight stretches with square turns, around the stations.
  const belts = await page.evaluate(() => {
    const f = window.codeatlas.debug().frame();
    const square = (path) => path.every((p, i) => i === 0 || [0, 1, 2].filter((k) => Math.abs(p[k] - path[i - 1][k]) > 1e-6).length <= 2);
    const flat = (path) => path.every((p, i) => i === 0 || Math.abs(p[0] - path[i - 1][0]) < 1e-6 || Math.abs(p[2] - path[i - 1][2]) < 1e-6);
    const through = (path) =>
      f.nodes.some((n) =>
        path.slice(1, -1).some((p) => [0, 2].every((k) => Math.abs(p[k] - n.center[k]) < n.size[k] / 2 - 0.01) && Math.abs(p[1] - n.center[1]) < n.size[1] / 2),
      );
    return {
      routing: f.routing,
      routed: f.edges.filter((e) => e.path).length,
      edges: f.edges.length,
      bent: f.edges.filter((e) => e.path && !(square(e.path) && flat(e.path))).length,
      through: f.edges.filter((e) => e.path && through(e.path)).length,
    };
  });
  check("the factory layout routes every link as a belt", belts.routing === "conveyor" && belts.routed === belts.edges && belts.bent === 0, JSON.stringify(belts));
  check("no belt turns inside a station", belts.through === 0, JSON.stringify(belts));

  // Camera (the map camera, the default): right-drag turns around the middle of the view, drag
  // grabs the board, the wheel zooms, keys travel over the board. A short glide, then nothing drifts.
  const pose = () =>
    page.evaluate(() => {
      const c = window.codeatlas.debug().scene.camera;
      return { p: c.position.toArray(), q: c.quaternion.toArray() };
    });
  const differs = (a, b) => a.some((v, i) => Math.abs(v - b[i]) > 1e-4);
  /**
   * Waits until `fn` (run in the page with `arg`) is true, at most `limit` ms, and says whether it came true.
   * The checks after a click or a key wait on what that input should bring, not on a fixed time: a slow
   * runner (one CI smoke step took 833 s against the usual 41) outran every fixed wait in a row.
   */
  const until = (fn, arg, limit = 10000) => page.waitForFunction(fn, arg, { timeout: limit, polling: 50 }).then(() => true, () => false);
  /** Waits for the one `.card` to show (with `text`, if given) or to go, at most 10 s. */
  const cardIs = (state, text) => page.locator(".card", text ? { hasText: text } : {}).waitFor({ state, timeout: 10000 }).catch(() => {});
  /** Waits until the camera has not moved for 200 ms, at most `limit` ms. */
  const still = async (limit = 5000) => {
    let last = await pose();
    for (let waited = 0; waited < limit; waited += 200) {
      await settle(200);
      const next = await pose();
      if (!differs(last.p, next.p) && !differs(last.q, next.q)) return;
      last = next;
    }
  };
  const under = (x, y) => page.evaluate(([x, y]) => window.codeatlas.debug().scene.pointUnder(x, y)?.toArray() ?? null, [x, y]);
  const near = (a, b, d) => a && b && Math.hypot(a[0] - b[0], a[2] - b[2]) < d;
  const box = await page.locator("canvas").first().boundingBox();
  const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  check("the map camera is the default", (await page.evaluate(() => window.codeatlas.debug().store.state.camera)) === "map");
  let was = await pose();
  const middleSpot = await page.evaluate(() => window.codeatlas.debug().scene.pose().target);
  await page.mouse.move(mid.x, mid.y);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(mid.x + 80, mid.y + 30, { steps: 5 });
  await page.mouse.up({ button: "right" });
  await settle(900); // the turn glides a little after the hand lets go
  let now = await pose();
  const turnedSpot = await page.evaluate(() => window.codeatlas.debug().scene.pose().target);
  check("right-drag turns the camera around the middle", differs(was.q, now.q) && differs(was.p, now.p) && near(middleSpot, turnedSpot, 1), JSON.stringify(now));
  was = now;
  const grabbed = await under(mid.x, mid.y);
  await page.mouse.move(mid.x, mid.y);
  await page.mouse.down();
  await page.mouse.move(mid.x + 160, mid.y + 90, { steps: 5 });
  const held = await under(mid.x + 160, mid.y + 90);
  await page.mouse.up();
  await settle(400);
  now = await pose();
  check("drag grabs the board: the spot stays under the pointer, and nothing turns", near(grabbed, held, 0.05) && differs(was.p, now.p) && !differs(was.q, now.q), JSON.stringify([grabbed, held]));
  was = now;
  await page.mouse.wheel(0, -400);
  await settle(500);
  now = await pose();
  check("the wheel zooms", differs(was.p, now.p) && !differs(was.q, now.q));
  // The zoom eases out over frames, and each frame's step is capped, so on a slow machine it can still be
  // moving after a fixed wait: wait for the camera to stand still, or W would see the zoom change its height.
  await still();
  was = await pose();
  await page.keyboard.down("w");
  await settle(300);
  await page.keyboard.up("w");
  await settle(100);
  now = await pose();
  check("W travels over the board at the same height", differs(was.p, now.p) && Math.abs(was.p[1] - now.p[1]) < 1e-3, JSON.stringify({ was: was.p, now: now.p }));
  await settle(800);
  // D travels and does nothing else; Enter opens and closes the details.
  const panelOpen = () => page.evaluate(() => window.codeatlas.debug().store.state.panel);
  await page.evaluate(() => { const d = window.codeatlas.debug(); d.store.set({ selection: { type: "entity", id: "todo/server" }, panel: false }); d.store.flush(); document.activeElement?.blur(); });
  await still();
  was = await pose();
  await page.keyboard.down("d");
  await settle(300);
  await page.keyboard.up("d");
  await still();
  now = await pose();
  check("D travels and leaves the details alone", differs(was.p, now.p) && !(await panelOpen()), JSON.stringify({ was: was.p, now: now.p, panel: await panelOpen() }));
  await page.keyboard.press("Enter");
  const opened1 = await panelOpen();
  await page.keyboard.press("Enter");
  check("Enter opens the details and closes them", opened1 && !(await panelOpen()));
  await page.evaluate(() => window.codeatlas.debug().store.set({ selection: null, panel: false }));
  await settle(800);
  const rest = await pose();
  await settle(400);
  check("the camera stops after a short glide", !differs(rest.p, (await pose()).p));
  for (let i = 0; i < 30; i++) await page.mouse.wheel(0, -300);
  await settle(1200);
  const floor = await page.evaluate(() => window.codeatlas.debug().scene.floorHeight());
  check("zooming in never goes under the board", (await pose()).p[1] > floor, JSON.stringify({ y: (await pose()).p[1], floor }));
  await page.keyboard.press("Home");
  await settle(1200);
  const heading = await page.evaluate(() => window.codeatlas.debug().scene.heading());
  check("Home turns back to straight on", Math.abs(heading) < 1, String(heading));
  await page.evaluate(() => window.codeatlas.debug().api.fit());
  await settle(1500);
  await page.evaluate(() => window.codeatlas.debug().store.set({ camera: "free" }));
  await settle(200);
  was = await pose();
  const empty = { x: 1100, y: 120 };
  await page.mouse.move(empty.x, empty.y);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(empty.x + 80, empty.y + 30, { steps: 5 });
  await page.mouse.up({ button: "right" });
  await settle(200);
  now = await pose();
  check("the free camera's right-drag turns it where it stands", differs(was.q, now.q) && !differs(was.p, now.p), JSON.stringify(now));
  await page.evaluate(() => window.codeatlas.debug().store.set({ camera: "orbit" }));
  await settle(200);
  was = await pose();
  await page.mouse.move(800, 500);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(880, 520, { steps: 5 });
  await page.mouse.up({ button: "right" });
  await settle(200);
  now = await pose();
  check("the orbit camera swings around what it points at", differs(was.q, now.q) && differs(was.p, now.p));
  await page.evaluate(() => window.codeatlas.debug().store.set({ camera: "map" }));

  // A still scene is not redrawn. Motion is switched off so no looping animation asks for frames, and
  // Live is hidden: with the simulator connected it is on by itself, and each tick is new data to draw.
  const showBefore = await page.evaluate(() => [...window.codeatlas.debug().store.state.show]);
  await page.evaluate(() => window.codeatlas.debug().store.set({ motion: false, show: new Set() }));
  await page.mouse.move(5, 5);
  await settle(800);
  const drawn = await page.evaluate(async () => {
    const scene = window.codeatlas.debug().scene;
    const before = scene.stats().renders;
    await new Promise((r) => setTimeout(r, 1000));
    return scene.stats().renders - before;
  });
  check("nothing is drawn while nothing changes", drawn === 0, `${drawn} frames in a second`);
  await page.evaluate((show) => window.codeatlas.debug().store.set({ motion: true, show: new Set(show) }), showBefore);

  // Switching to each registered layout keeps everything on screen.
  for (const { name: strategy, mode } of await page.evaluate(() => window.codeatlas.debug().layouts())) {
    await page.evaluate((s) => window.codeatlas.debug().store.set({ strategy: s }), strategy);
    await settle(900);
    check(`the ${strategy} layout renders`, (await page.evaluate(() => window.codeatlas.debug().frame().mode)) === mode);
  }

  // An invalid atlas gives a readable problem list, not a blank page.
  await page.goto(`${url}?x`);
  await ready();
  await page.evaluate(async () => {
    const response = await fetch("/atlas/../invalid/E100-misspelt-field.atlas.json");
    return response.status;
  }).then((status) => check("the server refuses paths outside the atlas folder", status === 404, String(status)));
  // -- everything drawn is data ---------------------------------------------------------
  await page.evaluate(() => {
    const d = window.codeatlas.debug();
    d.api.stopFlow();
    d.store.set({ strategy: "factory", motion: false, selection: null, filter: "", trace: null, info: true });
    d.api.fit();
  });
  await settle(1500);
  const inert = await page.evaluate(() => window.codeatlas.debug().scene.audit());
  check("nothing drawn stands for nothing", inert.length === 0, JSON.stringify(inert));
  // Sweep the pointer over the picture and note the first place each kind of thing answers, stopping once
  // every kind in `want` has one. A full sweep is about 30,000 picks, a minute on a 2-core CI runner.
  const sweep = (want = []) => page.evaluate((want) => {
    const scene = window.codeatlas.debug().scene;
    const rect = document.querySelector(".scene canvas").getBoundingClientRect();
    const out = {};
    for (let y = rect.top + 60; y < rect.bottom - 20; y += 6) {
      for (let x = rect.left + 20; x < rect.right - 20; x += 6) {
        const ref = scene.pick({ clientX: x, clientY: y });
        if (!ref) continue;
        const kind = `${ref.type}${ref.part ? "." + ref.part : ""}`;
        // A person's click offers their stories, so stand in for "a station" with something else.
        if (kind === "entity.body" && window.codeatlas.debug().world.entities.get(ref.id)?.raw.kind === "actor") continue;
        // Keep a place that is not under a panel, so the mouse can reach it.
        if (!out[kind] && document.elementFromPoint(x, y)?.tagName === "CANVAS") {
          out[kind] = { x, y, ref };
          if (want.length && want.every((k) => out[k])) return out;
        }
      }
    }
    return out;
  }, want);
  // Small marks only draw when the camera is near enough to read them, so come closer first.
  await page.mouse.move(700, 450);
  for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -120);
  await still(); // the zoom eases in
  await settle(600); // and the marks fade up after it
  const kindsWanted = ["entity.body", "edge", "entity.floor", "entity.pip", "edge.crate", "edge.port"];
  let found = await sweep(kindsWanted);
  const kinds = Object.keys(found);
  check("stations, belts, floors, notes, crates and ports all answer to the pointer", kindsWanted.every((k) => kinds.includes(k)), kinds.join(" "));

  await page.mouse.move(found["entity.body"].x, found["entity.body"].y);
  await settle(300);
  check("hovering alone brings up no card", await page.locator(".card").isHidden());
  await page.mouse.click(found["entity.body"].x, found["entity.body"].y);
  await page.locator(".card dl dt").first().waitFor({ timeout: 10000 }).catch(() => {});
  check("the card after a click says what the shape's channels stand for", (await page.locator(".card dl dt").count()) > 0, await page.locator(".card").innerText().catch(() => ""));
  // Esc steps back one layer at a time (opening-up pick 9B): the card, then the selection.
  await page.keyboard.press("Escape");
  await cardIs("hidden");
  await page.keyboard.press("Escape");
  await until(() => window.codeatlas.debug().store.state.selection === null);
  // Selecting opened the panel, which can move the picture: look again before aiming at a pip.
  await still();
  found = { ...found, ...(await sweep(["entity.pip"])) };
  await page.mouse.click(found["entity.pip"].x, found["entity.pip"].y);
  await cardIs("visible", /source/i);
  const pipCard = await page.locator(".card").innerText().catch(() => "");
  check("clicking a note's pip shows the note with its sources", pipCard.length > 20 && /source/i.test(pipCard), pipCard.replace(/\n/g, " / ").slice(0, 120));

  // Opening up a part (round 14): the neighbours go to glass and Esc steps back a layer at a time. (The card's
  // key and tabs are unit-tested for both layouts.)
  const opened = await page.evaluate((id) => {
    const d = window.codeatlas.debug();
    d.api.xray(id);
    d.store.flush();
    const f = d.frame();
    return { focus: f.focus, glass: f.nodes.filter((n) => n.id !== id && !n.glass).length };
  }, found["entity.pip"].ref.id);
  check("an opened part leaves its neighbours as glass", opened.focus === "xray" && opened.glass === 0, JSON.stringify(opened));
  await still();
  await page.keyboard.press("Escape"); // the note's card
  await cardIs("hidden");
  const stillOpen = await page.evaluate(() => window.codeatlas.debug().store.state.xray);
  await page.keyboard.press("Escape"); // the opened part
  await until(() => window.codeatlas.debug().store.state.xray === null);
  const after = await page.evaluate(() => window.codeatlas.debug().store.state.xray);
  check("Esc puts away the card first, then the opened part", stillOpen !== null && after === null, JSON.stringify({ stillOpen, after }));

  // Opening a part can move the camera: let it ease back, then look again before aiming at a crate.
  // A crate is a small mark that fades up near the camera, so a busy runner can see it before it is clickable:
  // look again and aim again, up to three times.
  for (let attempt = 0; attempt < 3; attempt++) {
    await still();
    found = { ...found, ...(await sweep(["edge.crate"])) };
    await page.mouse.click(found["edge.crate"].x, found["edge.crate"].y);
    if (await until(() => window.codeatlas.debug().store.state.flow !== null, undefined, 4000)) break;
  }
  const played = await page.evaluate(() => window.codeatlas.debug().store.state.flow);
  check("clicking a crate plays its flow from that step", played?.id === found["edge.crate"].ref.flow && played.step === found["edge.crate"].ref.index, JSON.stringify(played));
  check("the flow marker stands for the step", (await page.evaluate(() => window.codeatlas.debug().scene.audit().length)) === 0);
  // Playing a flow moves the camera, so look again for where things are.
  await page.evaluate(() => { const d = window.codeatlas.debug(); d.api.stopFlow(); d.store.set({ selection: null }); d.api.fit(); });
  await settle(1500);
  found = await sweep(["entity.body"]);

  await page.mouse.click(found["entity.body"].x, found["entity.body"].y, { button: "right" });
  await settle(300);
  const items = await page.locator(".menu .menu-item").allInnerTexts();
  check("a right click offers what can be done with the thing", items.some((i) => i.startsWith("Trace")), items.join(" | "));
  // The two traces fold under one Trace row, which opens them in place.
  await page.locator(".menu .menu-item", { hasText: "Trace" }).first().click();
  await page.locator(".menu .menu-item", { hasText: "Trace what this feeds" }).click();
  await settle();
  const traced = await page.evaluate(() => ({ focus: window.codeatlas.debug().frame().focus, trace: window.codeatlas.debug().store.state.trace }));
  check("a trace follows the links from it", traced.focus === "trace" && traced.trace?.id === found["entity.body"].ref.id, JSON.stringify(traced));

  await page.evaluate(() => window.codeatlas.debug().store.set({ trace: null, selection: null }));
  await settle(600);
  await page.locator(".bar .find").fill("kind:module");
  await page.keyboard.press("Escape");
  await settle(600);
  const filtered = await page.evaluate(() => { const f = window.codeatlas.debug().frame(); return { focus: f.focus, matched: f.matched, glass: f.nodes.filter((n) => n.glass).length }; });
  check("the filter bar keeps matches solid and counts them", filtered.focus === "filter" && filtered.matched > 0 && filtered.glass > 0, JSON.stringify(filtered));
  await page.evaluate(() => window.codeatlas.debug().api.back());
  await settle(600);
  check("Back returns to the view before", (await page.evaluate(() => window.codeatlas.debug().store.state.filter)) === "");

  await page.evaluate(() => window.codeatlas.debug().store.set({ colorBy: "kind" }));
  await settle(600);
  await page.locator('[data-tray="look"]').dispatchEvent("click");
  await settle(300);
  check("the bar says which layout draws the map", /Layout/.test((await page.locator('.bar [data-tray="layout"]').textContent().catch(() => "")) ?? ""));
  check("the Colour tray opens from the bar", await page.locator('.tray[data-kind="look"]').isVisible());
  const entry = page.locator(".legend-entry").first();
  // The tray may sit under the Stories dock, so press the entry without the pointer.
  const value = (await entry.locator("span").first().textContent()).trim();
  await entry.dispatchEvent("click");
  await page.evaluate(() => document.activeElement?.blur());
  await settle(600);
  check("a legend entry is a filter", (await page.evaluate(() => window.codeatlas.debug().store.state.filter)) === `kind=${value}`, value);
  await page.evaluate(() => window.codeatlas.debug().store.set({ colorBy: "atlas", filter: "", info: false, motion: true }));
  await settle();

  // -- the Show tray: what is drawn -----------------------------------------------------
  await page.locator('[data-tray="show"]').dispatchEvent("click");
  await settle(300);
  check("the Show tray opens from the bar", await page.locator('.tray[data-kind="show"]').isVisible());
  const edgesNow = () => page.evaluate(() => { const f = window.codeatlas.debug().frame(); return { edges: f.edges.length, kinds: [...f.inventory.edgeKinds.keys()], nodes: f.nodes.length }; });
  const shown = await edgesNow();
  const linkChip = page.locator('.tray[data-kind="show"] .chip', { hasText: shown.kinds[0] }).first();
  await linkChip.dispatchEvent("click");
  await settle(500);
  const without = await page.evaluate(() => { const f = window.codeatlas.debug().frame(); return { edges: f.edges.map((e) => e.key.split("|").pop()), bar: document.querySelector('[data-tray="show"]')?.textContent }; });
  check("a link kind switched off leaves the scene", !without.edges.includes(shown.kinds[0]) && /1 off/.test(without.bar ?? ""), JSON.stringify({ shown, without }));
  await page.locator('.tray[data-kind="show"] [data-view="structure"]').dispatchEvent("click");
  await settle(500);
  check("the Structure view draws no links", (await edgesNow()).edges === 0);
  await page.locator('.tray[data-kind="show"] [data-view="default"]').dispatchEvent("click");
  await settle(500);
  check("the Default view brings everything back", (await edgesNow()).edges === shown.edges);
  const only = page.locator('.tray[data-kind="show"] .chip-pair button[aria-label^="Only "]').first();
  if (await only.count()) {
    await only.dispatchEvent("click");
    await settle(800);
    const iso = await page.evaluate(() => { const d = window.codeatlas.debug(); const id = d.store.state.isolate; return { id, outside: d.frame().nodes.filter((n) => n.id !== id && !d.world.ancestors(n.id).includes(id)).length }; });
    check("showing only one part leaves the others out", iso.id && iso.outside === 0, JSON.stringify(iso));
    await page.evaluate(() => window.codeatlas.debug().store.set({ isolate: null }));
  }
  await page.keyboard.press("Escape");
  await settle();

  // -- explode ---------------------------------------------------------------------------
  const levelsOf = () => page.evaluate(() => { const d = window.codeatlas.debug(); const f = d.frame(); return { shown: f.visible.size, all: d.world.entities.size, loose: f.edges.filter((e) => !e.path || e.path.length < 2).length, edges: f.edges.length }; });
  await page.evaluate(() => window.codeatlas.debug().api.explodeTo(0));
  await settle(800);
  const closed = await levelsOf();
  await page.evaluate(() => window.codeatlas.debug().api.explodeTo(99));
  await settle(1200);
  const apart = await levelsOf();
  check("Explode opens the system into all its parts", closed.shown < apart.shown && apart.shown === apart.all, JSON.stringify({ closed, apart }));
  check("every link stays attached and routed when exploded", apart.edges > 0 && apart.loose === 0, JSON.stringify(apart));
  await page.locator(".scene canvas").focus().catch(() => {});
  await page.keyboard.press("[");
  await settle(800);
  check("[ closes one level", (await levelsOf()).shown < apart.shown);

  // An embedded map has no bar, so the depth control stands in a corner of the frame instead.
  {
    const embed = await browser.newPage({ viewport: { width: 900, height: 600 } });
    embed.on("pageerror", (e) => errors.push(String(e)));
    await embed.goto(`${url}?embed=1`);
    await embed.waitForFunction(() => window.codeatlas?.debug().frame(), null, { timeout: 20000 });
    await embed.evaluate(() => window.codeatlas.debug().api.explodeTo(0));
    await embed.waitForTimeout(800);
    const shown = () => embed.evaluate(() => window.codeatlas.debug().frame().visible.size);
    const before = await shown();
    const control = embed.locator(".embed-depth");
    check("an embedded map shows the depth control and no bar", (await control.isVisible()) && (await embed.locator(".bar").isHidden()));
    const deeper = control.locator('[aria-label="One level more"], .segmented.depth > button:not(.is-on)').last();
    await deeper.click();
    await embed.waitForTimeout(800);
    check("the embedded depth control opens the map", (await shown()) > before, JSON.stringify({ before, after: await shown() }));
    const switcher = embed.locator(".embed-layout");
    const other = switcher.locator("button:not(.is-on)").first();
    const target = await embed.evaluate(() => window.codeatlas.debug().layouts().map((l) => l.name).find((n) => n !== window.codeatlas.debug().store.state.strategy));
    check("an embedded map shows the layout switch", (await switcher.isVisible()) && (await switcher.locator("button").count()) >= 2);
    await other.click();
    await embed.waitForTimeout(800);
    const now = await embed.evaluate(() => ({ strategy: window.codeatlas.debug().store.state.strategy, on: document.querySelector(".embed-layout .is-on")?.textContent }));
    check("the embedded layout switch changes the layout", now.strategy === target && !!now.on, JSON.stringify({ target, now }));
    await embed.setViewportSize({ width: 380, height: 420 });
    await embed.waitForTimeout(300);
    // Under 600 px the depth control and the layout switch fold behind one View button (EMBED.corner "menu").
    const view = embed.locator(".embed-view-button");
    check("in a narrow frame one View button stands for the depth control and the layout switch", (await view.isVisible()) && (await control.isHidden()) && (await switcher.isHidden()));
    await view.click();
    await embed.waitForTimeout(300);
    const boxes = { depth: await control.boundingBox(), layout: await switcher.boundingBox() };
    check("View opens both, the depth control as − and + (EMBED.depth \"stepper\")", !!boxes.depth && !!boxes.layout && (await control.locator('[aria-label="One level more"]').count()) === 1, JSON.stringify(boxes));
    await embed.keyboard.press("Escape");
    await embed.waitForTimeout(200);
    check("Esc folds the View menu", await control.isHidden());
    // EMBED.touch "two": one finger is the page's, two move the map (scene/cameras.ts touchGestures).
    const gestures = await embed.evaluate(() => [...document.documentElement.classList].filter((c) => c.startsWith("embed-touch-")));
    check("an embed leaves one finger to the page", gestures.includes("embed-touch-two"), JSON.stringify(gestures));
    await embed.close();
  }

  // `stories=page`: the page around the frame lists the stories, starts one and follows its chapters (story/host.ts).
  {
    const host = await browser.newPage({ viewport: { width: 1000, height: 640 } });
    host.on("pageerror", (e) => errors.push(String(e)));
    await host.setContent(`<iframe id="map" style="width:960px;height:560px;border:0" src="${url}?embed=1&stories=page"></iframe>`);
    await host.evaluate(() => {
      window.got = [];
      addEventListener("message", (e) => e.data?.source === "codeatlas" && window.got.push(e.data));
    });
    await host.waitForFunction(() => window.got.some((m) => m.type === "stories"), null, { timeout: 30000 });
    const listed = await host.evaluate(() => window.got.find((m) => m.type === "stories").stories.map((s) => s.id));
    check("an embed with stories=page lists its stories to the page", listed.includes("todo/week-of-todos"), JSON.stringify(listed));
    const send = (message) => host.evaluate((m) => document.getElementById("map").contentWindow.postMessage({ target: "codeatlas", ...m }, "*"), message);
    // The page picks how a story is told; the checks below are of a story walked stop by stop.
    await send({ type: "tell", how: "stops" });
    await send({ type: "open", story: "todo/week-of-todos", chapter: 1 });
    await host.waitForTimeout(1500);
    const reading = await host.evaluate(() => window.got.filter((m) => m.type === "story").at(-1));
    check("the page opens a story at a chapter and hears where it is", reading?.story?.id === "todo/week-of-todos" && reading.chapter === 1 && reading.chapters.length > 1 && !!reading.caption, JSON.stringify(reading));
    const told = await host.evaluate(() => window.got.filter((m) => m.type === "view").at(-1));
    check("the frame tells the page its levels and layouts", !!told && told.levels.length > 1 && told.layouts.length >= 2 && !!told.layout, JSON.stringify(told));
    const dockShown = await host.frameLocator("#map").locator(".stories").isVisible();
    check("the frame leaves the story dock to the page", !dockShown);
    await send({ type: "play" });
    await host.waitForTimeout(500);
    check("play reaches the map", (await host.evaluate(() => window.got.filter((m) => m.type === "story").at(-1)?.playing)) === true);
    // At a decision the frame asks on the map itself and tells the page the ways, so the page can say so.
    const choiceAt = reading.chapters.findIndex((c) => c.kind === "choice");
    await send({ type: "chapter", chapter: choiceAt - 1 });
    await send({ type: "play" });
    // As on the desktop: the picked chapter plays out first, then playback stops at the decision.
    await host.waitForFunction(() => window.got.filter((m) => m.type === "story").at(-1)?.fork?.waiting === true, null, { timeout: 60000 }).catch(() => {});
    const asked = await host.evaluate(() => window.got.filter((m) => m.type === "story").at(-1)?.fork);
    check("an embed asks which way on the map and tells the page", asked?.ways?.length === 2 && (await host.frameLocator("#map").locator(".story-fork").isVisible()), JSON.stringify(asked));
    await send({ type: "close" });
    await host.waitForTimeout(500);
    check("closing tells the page", (await host.evaluate(() => window.got.filter((m) => m.type === "story").at(-1)?.story)) === null);
    await host.close();
  }
  await page.keyboard.press("?");
  await settle(300);
  check("? lists the controls", (await page.locator(".keys dt").count()) > 10);
  await page.keyboard.press("?");

  // The answer card: who looks after it, how to reach them, links, and the run-it card.
  await page.evaluate(() => window.codeatlas.debug().api.select({ type: "entity", id: "todo/server/mailer" }));
  await settle(500);
  const card = await page.evaluate(() => {
    const sections = [...document.querySelectorAll(".panel .panel-section h3, .panel section h3")].map((x) => x.textContent);
    return { sections, owner: document.querySelector(".team-section .owner-name")?.textContent, contact: document.querySelector(".team-section .owner-from")?.textContent, links: document.querySelectorAll(".team-links a").length };
  });
  check("the panel names the owning team and how to reach it", card.owner === "Notifications" && /ask #todo-notify/.test(card.contact ?? ""), JSON.stringify(card));
  check("the team comes first, right after the header", card.sections[0] === "Who looks after it", JSON.stringify(card.sections));
  check("links open from the panel", card.links >= 1);
  await page.screenshot({ path: resolve(repo, "viewer/shots/team-card.png") }).catch(() => {});
  await page.locator(".team-section .owner-name").first().click();
  await settle(300);
  check("clicking the team filters to what it owns", (await page.evaluate(() => window.codeatlas.debug().store.state.filter)) === "owner=Notifications");
  await page.evaluate(() => window.codeatlas.debug().store.set({ filter: "" }));
  await page.evaluate(() => window.codeatlas.debug().api.select({ type: "entity", id: "todo/server" }));
  await settle(500);
  // Run it sits under the Work on it tab: the most-wanted command large, the rest folded under it.
  await page.locator(".panel-tabs button", { hasText: "Work on it" }).click();
  await settle(200);
  check("a repository shows its run-it card", (await page.locator(".run-it .command.big code").count()) === 1 && (await page.locator(".run-it .command code").count()) === 3);

  // -- team knowledge: questions, homes, decisions, roles, guides ----------------------
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.codeatlas.debug().store.set({ selection: null, filter: "" }));
  await settle(300);
  const find = page.locator(".bar input.find");
  await find.click();
  await find.fill("Where does a new icon go?");
  await settle(400);
  const answerText = await page.locator(".tray .answer").first().textContent().catch(() => "");
  check("a question typed into Find is answered with a place, a name and who to ask", /app\/static\/icons\//.test(answerText ?? "") && /icon_\{name\}\.svg/.test(answerText ?? "") && /Core/.test(answerText ?? ""), answerText ?? "");
  check("a question does not filter the scene", (await page.evaluate(() => window.codeatlas.debug().store.state.filter)) === "");
  await page.screenshot({ path: resolve(repo, "viewer/shots/team-ask.png") }).catch(() => {});
  // A longer answer comes in lists, and a line goes to the part it names.
  await find.fill("What breaks if I change the store?");
  await settle(400);
  const line = page.locator(".tray .answer-line").first();
  const lines = await page.locator(".tray .answer-section h4").allTextContents();
  await line.click().catch(() => {});
  await settle(500);
  const went = await page.evaluate(() => window.codeatlas.debug().store.state.selection?.id);
  check("what breaks is answered in lists whose lines go to their part", lines.includes("Look at first") && Boolean(went), JSON.stringify({ lines, went }));
  await page.keyboard.press("Escape");
  await find.click();
  await find.fill("Where does a new icon go?");
  await settle(400);
  await find.press("Enter");
  await settle(700);
  const home = await page.evaluate(() => ({
    selected: window.codeatlas.debug().store.state.selection,
    sections: [...document.querySelectorAll(".panel h3")].map((e) => e.textContent),
  }));
  check("Enter goes to where it goes, with the answer in the panel", home.selected?.id === "todo/server/icons" && home.sections.includes("Where things go"), JSON.stringify(home));
  await page.screenshot({ path: resolve(repo, "viewer/shots/team-home.png") }).catch(() => {});

  await page.evaluate(() => {
    const { store } = window.codeatlas.debug();
    store.set({ show: new Set([...store.state.show, "homes", "decisions"]), selection: null, open: new Set([...store.state.open, "todo", "todo/server", "todo/db"]) });
  });
  await settle(800);
  const extras = await page.evaluate(() => window.codeatlas.debug().frame().extras.map((e) => `${e.ref.type}.${e.ref.part ?? ""}`));
  check("homes and decisions are drawn as slots and flags that answer for themselves", extras.includes("home.slot") && extras.includes("decision.flag"), [...new Set(extras)].join(" "));
  await page.screenshot({ path: resolve(repo, "viewer/shots/team-layers.png") }).catch(() => {});

  await page.locator('.bar [data-tray="role"]').click();
  await settle(300);
  const roles = await page.locator(".tray .role").count();
  check("the viewpoint tray offers the seven viewpoints and Just looking", roles >= 8, String(roles));
  await settle(1500);
  await still();
  const beforeStart = await pose();
  await page.locator(".tray .role", { hasText: "Start here" }).first().click();
  await settle(700);
  await still();
  const afterStart = await pose();
  check("Start here leaves the camera where it is", !differs(beforeStart.p, afterStart.p) && !differs(beforeStart.q, afterStart.q), JSON.stringify([beforeStart.p, afterStart.p]));
  if (!(await page.locator(".tray .role").first().isVisible())) await page.locator('.bar [data-tray="role"]').click();
  await page.locator(".tray .role", { hasText: "Design" }).first().click();
  await settle(700);
  const role = await page.evaluate(() => {
    const s = window.codeatlas.debug().store.state;
    return { role: s.role, homes: s.show.has("homes"), hash: location.hash };
  });
  check("picking a viewpoint sets its view and goes in the link", role.role === "designer" && role.homes && /role=designer/.test(role.hash), JSON.stringify(role));
  await page.locator('.bar [data-tray="role"]').click();
  await settle(300);
  const asks = await page.locator(".tray .role-questions .chip").allTextContents();
  check("a viewpoint brings the questions it asks first, filled in from this atlas", asks.includes("Where does icon go?"), asks.join(" | "));
  await page.screenshot({ path: resolve(repo, "viewer/shots/team-roles.png") }).catch(() => {});
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.codeatlas.debug().store.set({ role: null }));

  // The Stories button toggles the dock: press it until the list of stories and guides shows.
  for (let i = 0; i < 2 && !(await page.locator(".guide-card").first().isVisible()); i++) {
    await page.locator(".bar button", { hasText: "Stories" }).click();
    await settle(400);
  }
  await page.locator(".guide-card", { hasText: "Add an icon" }).click();
  await settle(600);
  await page.locator(".stories-foot").waitFor({ timeout: 3000 }).catch(() => {});
  const foot = await page.evaluate(() => document.querySelector(".stories")?.textContent ?? "");
  check("a recipe opens in the Stories dock as steps to take", /Add an icon/.test(foot), foot.slice(0, 160));
  await page.screenshot({ path: resolve(repo, "viewer/shots/team-recipe.png") }).catch(() => {});

  // Esc puts away what is on top, one per press (ui/escape.ts): a tray over the dock first, then Stories itself.
  await page.evaluate(() => document.activeElement?.blur());
  await page.locator('.bar [data-tray="help"]').dispatchEvent("click");
  await settle(300);
  const stacked = await page.evaluate(() => window.codeatlas.debug().escapes());
  await page.keyboard.press("Escape");
  await settle(300);
  const afterTray = { tray: await page.locator(".tray").isVisible(), stories: await page.locator(".stories").isVisible() };
  await page.keyboard.press("Escape");
  await settle(300);
  const afterDock = { stories: await page.locator(".stories").isVisible(), flow: await page.evaluate(() => window.codeatlas.debug().store.state.flow) };
  check(
    "Esc closes a tray first, then the Stories dock",
    stacked[0] === "tray" && stacked.includes("stories") && !afterTray.tray && afterTray.stories && !afterDock.stories && afterDock.flow === null,
    JSON.stringify({ stacked, afterTray, afterDock }),
  );

  // Esc that closes the details panel takes the Details tab back to the window's edge with it.
  await page.evaluate(() => { const d = window.codeatlas.debug(); d.store.set({ selection: { type: "entity", id: "todo/server" }, panel: true }); d.store.flush(); });
  await settle(400);
  await page.keyboard.press("Escape");
  await settle(400);
  const tabAfterEsc = await page.evaluate(() => {
    const tab = document.querySelector(".details-tab");
    return { panel: !document.querySelector(".panel").hidden, text: tab.textContent, gap: Math.round(innerWidth - tab.getBoundingClientRect().right) };
  });
  check("Esc that closes the panel puts the Details tab back on the edge", !tabAfterEsc.panel && tabAfterEsc.gap === 0 && /Details/.test(tabAfterEsc.text), JSON.stringify(tabAfterEsc));

  // What is being read stays clear of the panels: at Fit the whole map is fitted beside the panel, closer in it slides.
  const kept = async (zoom) => {
    await page.evaluate(() => { const d = window.codeatlas.debug(); d.store.set({ selection: null, panel: false, outline: false }); d.store.flush(); d.scene.fit(false); });
    await settle(500);
    const id = await page.evaluate(() => window.codeatlas.debug().frame().nodes.reduce((a, b) => (b.center[0] > a.center[0] ? b : a)).id);
    if (zoom) {
      await page.evaluate(([id, zoom]) => {
        // Closer, with the part at the right edge of the window.
        const s = window.codeatlas.debug().scene;
        const { position: p, target: t } = s.pose();
        const c = s.boxOf(id).position;
        const at = [c.x - 9 / zoom, 0, c.z];
        s.setPose({ position: p.map((v, i) => at[i] + (v - t[i]) / zoom), target: at });
      }, [id, zoom]);
      await settle(900);
    }
    const before = await page.evaluate(() => window.codeatlas.debug().scene.pose());
    await page.evaluate((id) => { const d = window.codeatlas.debug(); d.store.set({ selection: { type: "entity", id }, panel: true }); d.store.flush(); }, id);
    await settle(1300);
    const seen = await page.evaluate((id) => {
      const part = window.codeatlas.debug().scene.partOnPage(id);
      const panel = document.querySelector(".panel").getBoundingClientRect();
      return { part: [part.left, part.right].map(Math.round), panel: Math.round(panel.left) };
    }, id);
    await page.evaluate(() => { const d = window.codeatlas.debug(); d.store.set({ selection: null, panel: false }); d.store.flush(); });
    await settle(1300);
    const after = await page.evaluate(() => window.codeatlas.debug().scene.pose());
    return { ...seen, back: Math.max(...before.position.map((v, i) => Math.abs(v - after.position[i]))) };
  };
  const atFit = await kept(0);
  check("the details never cover the picked part at Fit, and the map goes back", atFit.part[1] <= atFit.panel && atFit.back < 0.05, JSON.stringify(atFit));
  const closer = await kept(2);
  check("closer in, the map slides the part out from under the details and back", closer.part[1] <= closer.panel && closer.back < 0.05, JSON.stringify(closer));
  await page.evaluate(() => { const d = window.codeatlas.debug(); d.store.set({ outline: true }); d.store.flush(); });
  await settle(300);
  const outlined = await page.evaluate(() => [".crumb", ".outline"].map((q) => document.querySelector(q).getBoundingClientRect()).map((r) => [Math.round(r.top), Math.round(r.bottom)]));
  check("the outline starts under the title and its counts", outlined[1][0] >= outlined[0][1], JSON.stringify(outlined));
  await page.evaluate(() => { const d = window.codeatlas.debug(); d.store.set({ outline: false }); d.store.flush(); });

  // The code moved on since the map was made (made up: the tiny example has no git history of its own).
  const change = JSON.parse(readFileSync(resolve(repo, "viewer/tests/fixtures/changes.json"), "utf8"));
  await page.route("**/api/changes*", (route) =>
    route.fulfill({
      json: route.request().url().includes("of=")
        ? change
        : { offers: [{ spec: "map", title: "Since the map was made", summary: change.answer.then[0] }], fresh: [{ source: "tinytodo", code: "abc1234", state: "behind", words: "2 commits: 3 files in 3 parts changed" }], found: ["tinytodo"] },
    }),
  );
  await page.goto("about:blank");
  await page.goto(url);
  await ready();
  await settle(800);
  const colourBefore = await page.evaluate(() => window.codeatlas.debug().store.state.colorBy);
  check("the viewer says when the code has moved on", /moved on.*2 commits/.test((await page.locator(".fresh-notice").textContent()) ?? ""));
  await page.locator(".fresh-notice button", { hasText: "Show where" }).click();
  await settle(800);
  const listed = await page.evaluate(() => ({
    colour: window.codeatlas.debug().store.state.colorBy,
    legend: window.codeatlas.debug().frame().encoding.legend.entries.map((e) => e.value),
    parts: document.querySelectorAll(".changes .change-part").length,
    notice: Boolean(document.querySelector(".fresh-notice")),
  }));
  check("a change colours the map and is listed beside it", listed.colour === "change" && listed.parts === 3 && !listed.notice && listed.legend.join() === "Changed,Affected", JSON.stringify(listed));
  await page.locator(".changes .change-part .answer-line").first().click();
  await settle(600);
  const reached = await page.evaluate(() => ({ at: window.codeatlas.debug().store.state.selection?.id, said: document.querySelector(".panel")?.textContent.includes("In this change") }));
  check("a line of the change goes to its part, whose details list the files", reached.at === change.parts[0].id && reached.said, JSON.stringify(reached));
  await page.locator(".changes header button").click();
  await settle(400);
  check("closing the change gives the colours back", (await page.evaluate(() => window.codeatlas.debug().store.state.colorBy)) === colourBefore && (await page.locator(".changes").isHidden()));

  // The map changes under someone typing in a tray (live data, routes that arrive late): their words stay.
  await page.locator('[data-tray="changes"]').dispatchEvent("click");
  await page.locator(".changes-ask input").focus();
  await page.keyboard.type("#4");
  await page.evaluate(() => { const { store } = window.codeatlas.debug(); store.set({ filter: "kind:module" }); store.flush(); });
  await page.keyboard.type("3");
  check("what is typed in a tray survives a change of the map", (await page.locator(".changes-ask input").inputValue()) === "#43", await page.locator(".changes-ask input").inputValue());
  await page.locator(".changes-offers button").first().click();
  await settle(600);
  check("the Changes tray shows what it offers and closes", (await page.locator(".changes h3").textContent()) === change.title && (await page.locator(".tray").isHidden()));

  await page.evaluate(() => window.codeatlas.open({ text: '{"atlas_version":"0.1.0","meta":{"title":"x"},"entities":[{"id":"a","kind":"module","nam":"a"}]}', url: null, name: "broken.atlas.json" }));
  await settle();
  check("an invalid atlas shows its problems", (await page.locator(".welcome .problems li").count()) > 0);

  check("no console errors", errors.length === 0, errors.join(" | "));
} finally {
  stop(server);
  rmSync(sidecar, { force: true });
}

// -- a plugin, end to end: the neon example's shape, facet, layer and describers ----------
const neonAtlas = resolve(repo, "examples/plugin/neon.atlas.json");
const neonSidecar = resolve(repo, "examples/plugin/neon.layout.json");
const neonPort = port + 100;
const neonServer = spawn(
  "uv",
  ["run", "--quiet", "codeatlas", "view", neonAtlas, "--no-open", "--port", String(neonPort), "--pack", resolve(repo, "examples/plugin/neon"), "--plugin", resolve(repo, "examples/plugin/spire.plugin.js")],
  { cwd: repo, stdio: "inherit" },
);
await new Promise((r) => setTimeout(r, 2500));
try {
  errors.length = 0;
  await page.goto(`http://127.0.0.1:${neonPort}/`);
  await ready();
  await settle(600);
  const toasts = await page.locator(".toast").allTextContents();
  check("a plugin loads without a complaint", !toasts.some((t) => t.includes("Plugin")) && errors.length === 0, [...toasts, ...errors].join(" | "));
  await page.evaluate(() => window.codeatlas.debug().store.set({ show: new Set(["neon:glow"]), sizeBy: "neon:shaders" }));
  await settle(800);
  const glow = await page.evaluate(() => {
    const d = window.codeatlas.debug();
    return { beams: d.frame().extras.filter((e) => e.ref.type === "neon:beam").map((b) => b.ref.id), height: d.frame().encoding.channels("renderer").map((c) => c.label) };
  });
  check("a plugin's layer draws parts that carry data, and its facet drives height", glow.beams.length > 0 && glow.height.includes("Shaders"), JSON.stringify(glow));
  // Layer switches sit in the Show tray on the bottom bar.
  await page.locator('[data-tray="show"]').dispatchEvent("click");
  await settle(300);
  const switches = await page.evaluate(() => [...document.querySelectorAll('.tray[data-kind="show"] [aria-pressed]')].filter((el) => el.textContent?.trim() === "Glow").length);
  check("a plugin's layer gets a Show switch", switches > 0);
  check("no console errors with a plugin", errors.length === 0, errors.join(" | "));
} finally {
  await browser.close();
  stop(neonServer);
  rmSync(neonSidecar, { force: true });
}
console.log(failures.length ? `\n${failures.length} failed` : "\nAll checks passed");
process.exit(failures.length ? 1 : 0);
