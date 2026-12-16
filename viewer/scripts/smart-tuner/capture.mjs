// Smart tuner capture: draws every option of the planned rows in every situation, once, in a headless browser,
// and writes pictures plus a manifest the static tuner page reads (README.md beside this file).
//
//   node capture.mjs plan.json rows.json out/ --viewer dist/ [--only row.id,row.id] [--jobs 2]
//
// Rows come from the viewer's own row table (rows.json, exported from viewer/src/tuner/rows.ts). A plan picks
// which rows lead and in which situations. Each picture is cached by what drew it (atlas, viewer build,
// situation, every knob value), so a re-run only draws what changed.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
// Playwright is installed globally, as for scripts/smoke.mjs (NODE_PATH points at it).
const { chromium } = createRequire(import.meta.url)("playwright");

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : fallback;
};
const [planPath, rowsPath, outDir] = args;
const viewerDir = resolve(flag("--viewer", "dist"));
const repo = resolve(flag("--repo", resolve(dirname(fileURLToPath(import.meta.url)), "../../..")));
const only = flag("--only", "")?.split(",").filter(Boolean) ?? [];
const jobs = Number(flag("--jobs", "2"));
const plan = JSON.parse(readFileSync(planPath, "utf8"));
const sets = JSON.parse(readFileSync(rowsPath, "utf8"));
const base = dirname(resolve(planPath));
mkdirSync(join(outDir, "img"), { recursive: true });

const sha = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);
const viewerHash = sha(readFileSync(join(viewerDir, "index.html"), "utf8"));
const cachePath = join(outDir, "cache.json");
const cache = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, "utf8")) : {};
const saveCache = () => writeFileSync(cachePath, JSON.stringify(cache));

// -- rows --------------------------------------------------------------------------------------------------------
const setOf = new Map(sets.map((s) => [s.name, s]));
function resolveRow(entry) {
  const [name, field] = entry.id.split(".");
  const set = setOf.get(name);
  if (!set) throw new Error(`no knob set ${name}`);
  const spec = set.rows.find((r) => r.field === field);
  if (!spec) throw new Error(`no row ${entry.id}`);
  let options;
  if (entry.values) options = entry.values.map((v) => ({ value: v, label: String(v) }));
  else if (spec.choices?.length) options = spec.choices;
  else if (spec.kind === "boolean") options = [{ value: false, label: "Off" }, { value: true, label: "On" }];
  else options = [...new Set([set.today[field], set.picked[field]])].map((v) => ({ value: v, label: String(v) }));
  return { ...entry, set: name, field, label: spec.label, hint: spec.hint, apply: set.apply, probe: set.probe, layouts: entry.layouts ?? set.layouts, file: set.file, constName: set.constName, group: set.label, today: set.today[field], picked: set.picked[field], options };
}
const sections = plan.sections.map((s) => ({ ...s, rows: s.rows.map(resolveRow).filter((r) => !only.length || only.includes(r.id)) }));
const looksPicked = setOf.get("look").picked;

// -- servers -----------------------------------------------------------------------------------------------------
const servers = new Map();
let port = 8990;
function serverFor(atlasKey) {
  // One server per atlas, shared by the jobs: remember the promise so two jobs never start two.
  if (!servers.has(atlasKey)) servers.set(atlasKey, startServer(atlasKey));
  return servers.get(atlasKey);
}
async function startServer(atlasKey) {
  const file = resolve(base, plan.atlases[atlasKey]);
  const at = port++;
  const child = spawn("uv", ["run", "--quiet", "codeatlas", "view", file, "--no-open", "--port", String(at), "--no-sim", "--otlp-port", "0", "--viewer-dir", viewerDir], { cwd: repo, stdio: "ignore" });
  const url = `http://127.0.0.1:${at}/`;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(url)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  return { url, child, hash: sha(readFileSync(file, "utf8")) };
}

// -- in the page -------------------------------------------------------------------------------------------------
const settle = (page, ms = 20000) =>
  page.evaluate(async (ms) => {
    // One drawn frame, then poll until nothing is still moving. A frame with the full look costs about 2 s in
    // software drawing, so this waits on as few frames as it can.
    const d = window.codeatlas.debug();
    const frame = () => new Promise((done) => requestAnimationFrame(() => done()));
    const until = performance.now() + ms;
    await frame();
    while (!d.settled() && performance.now() < until) await frame();
  }, ms);

/** Picture, thumbnail, a 64x36 grey sample for differences, and the numbers, all worked out in the page. */
const shoot = (page, png = null) =>
  page.evaluate(async (png) => {
    const d = window.codeatlas.debug();
    const scene = d.scene;
    // Draw once and copy the canvas in the same task (no PNG round trip). Draw calls are counted over this one
    // draw, so the finishing passes do not hide the scene's own count.
    const r = scene.renderer;
    r.info.autoReset = false;
    r.info.reset();
    scene.syncDraws();
    scene.finishing.draw();
    const info = { calls: r.info.render.calls, triangles: r.info.render.triangles };
    r.info.autoReset = true;
    // A screen row hands in a screenshot of the page (map and UI); otherwise the map's canvas is the picture.
    let src = r.domElement;
    if (png) {
      src = new Image();
      src.src = png;
      await src.decode();
    }
    const img = document.createElement("canvas");
    img.width = src.width;
    img.height = src.height;
    img.getContext("2d").drawImage(src, 0, 0);
    const enc = (w, q) => {
      const h = Math.round((img.height * w) / img.width);
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      c.getContext("2d").drawImage(img, 0, 0, w, h);
      return c.toDataURL("image/webp", q);
    };
    const sc = document.createElement("canvas");
    sc.width = 96;
    sc.height = 54;
    const sx = sc.getContext("2d");
    sx.drawImage(img, 0, 0, 96, 54);
    const px = sx.getImageData(0, 0, 96, 54).data;
    const sample = [];
    for (let i = 0; i < px.length; i += 4) sample.push(Math.round(px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11));
    // Numbers: parts on screen, names drawn at 12 px or more, map share of the frame.
    const frame = d.frame();
    const cam = scene.camera;
    cam.updateMatrixWorld();
    const W = window.innerWidth, H = window.innerHeight;
    const v = cam.matrixWorldInverse.elements, p = cam.projectionMatrix.elements;
    const proj = (x, y, z) => {
      const e = [v[0] * x + v[4] * y + v[8] * z + v[12], v[1] * x + v[5] * y + v[9] * z + v[13], v[2] * x + v[6] * y + v[10] * z + v[14], v[3] * x + v[7] * y + v[11] * z + v[15]];
      const c = [p[0] * e[0] + p[4] * e[1] + p[8] * e[2] + p[12] * e[3], p[1] * e[0] + p[5] * e[1] + p[9] * e[2] + p[13] * e[3], 0, p[3] * e[0] + p[7] * e[1] + p[11] * e[2] + p[15] * e[3]];
      return c[3] > 1e-6 ? [((c[0] / c[3]) * 0.5 + 0.5) * W, ((-c[1] / c[3]) * 0.5 + 0.5) * H] : null;
    };
    let onScreen = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of [...(frame?.nodes ?? []), ...(frame?.enclosures ?? [])]) {
      const [cx, cy, cz] = n.center, [sx2, sy2, sz2] = n.size;
      let inside = false;
      for (const dx of [-0.5, 0.5]) for (const dy of [-0.5, 0.5]) for (const dz of [-0.5, 0.5]) {
        const q = proj(cx + dx * sx2, cy + dy * sy2, cz + dz * sz2);
        if (!q) continue;
        x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]);
        if (q[0] >= 0 && q[0] <= W && q[1] >= 0 && q[1] <= H) inside = true;
      }
      if (inside && frame.nodes.includes(n)) onScreen++;
    }
    const share = Number.isFinite(x0) ? (Math.max(0, Math.min(W, x1) - Math.max(0, x0)) * Math.max(0, Math.min(H, y1) - Math.max(0, y0))) / (W * H) : 0;
    const prints = scene.drawnPrints ? [...scene.drawnPrints().values()] : [];
    const pins = [...document.querySelectorAll(".pin, .name-pin, [data-pin]")].filter((el) => el.offsetParent && parseFloat(getComputedStyle(el).fontSize) >= 12).length;
    return {
      full: enc(Math.min(1600, img.width), 0.82),
      thumb: enc(400, 0.72),
      sample,
      numbers: { parts: onScreen, names: prints.filter((px) => px >= 12).length + pins, share: Math.round(share * 100), calls: info.calls ?? null, tris: info.triangles ?? null },
    };
  }, png);

function diffPct(a, b) {
  if (!a || !b) return null;
  let n = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 10) n++;
  return Math.round((n / a.length) * 1000) / 10;
}

/** Set one knob and redraw what it touches; fit rows refit, the rest go back to the situation's camera. */
function apply({ set, field, value, apply, isFit, pose }) {
  const d = window.codeatlas.debug();
  d.knobs(set)[field] = value;
  if (apply === "layout") d.retune(false);
  else if (apply === "build") { d.retune(false); d.scene.restyle(); }
  else if (apply === "look") d.restyle();
  else if (apply === "light") d.retune(true);
  if (isFit) d.scene.fit(false);
  else d.scene.setPose(pose);
}

/** UI states some rows need before their picture: a part selected, a tray open, a viewpoint on. */
async function setUp(steps) {
  const d = window.codeatlas.debug();
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  for (const step of steps.split(",")) {
    const [kind, arg] = step.split(":");
    if (kind === "select") {
      const n = d.frame().nodes.find((n) => n.look?.shape === (arg || "role-agent")) ?? d.frame().nodes[0];
      d.store.set({ selection: { type: "entity", id: n.id } });
      d.store.flush();
    } else if (kind === "tray") {
      const button = document.querySelector(`.bar [data-tray="${arg}"]`);
      const tray = document.querySelector(".tray");
      if (tray && !tray.hidden && tray.dataset.kind === arg) button?.click(); // close, so it fills again
      await wait(50);
      button?.click();
    } else if (kind === "open") {
      for (const el of document.querySelectorAll(arg)) el.open = true;
    } else if (kind === "lens") d.lens(arg);
    await wait(150);
  }
}

// -- capture -----------------------------------------------------------------------------------------------------
const results = {}; // `${row}|${situation}` -> cells
const written = (dataUrl, key, kind) => {
  const name = `img/${key}-${kind}.webp`;
  writeFileSync(join(outDir, name), Buffer.from(dataUrl.split(",")[1], "base64"));
  return name;
};

async function runSituation(browser, sit) {
  const rows = sections.flatMap((s) => s.rows).filter((r) => (r.sits ? r.sits.includes(sit.id) : sit.only ? r.extra?.includes(sit.id) : !sit.uiOnly) && (!sit.rowFocus || r.focus) && (!r.layouts || r.layouts.includes(sit.layout)));
  if (!rows.length) return;
  const server = await serverFor(sit.atlas);
  const [w, h] = sit.viewport ?? plan.viewport;
  const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log(`  [${sit.id}] page error: ${e.message}`));
  const pickedKnobs = (row) => JSON.stringify(Object.fromEntries(sets.map((s) => [s.name, s.picked])));
  const open = async (tune) => {
    const q = new URLSearchParams({ layout: sit.layout });
    // The situation's own knob values (heroes on, stand-ins kept up close...), then the row's.
    const all = { ...(sit.tune ?? {}) };
    for (const [name, fields] of Object.entries(tune ?? {})) all[name] = { ...(all[name] ?? {}), ...fields };
    if (Object.keys(all).length) q.set("tune", JSON.stringify(all));
    await page.goto(`${server.url}?${q}`);
    await page.waitForFunction(() => { try { const d = window.codeatlas?.debug(); return Boolean(d?.world && d.scene); } catch { return false; } }, null, { timeout: 120000 });
    await page.evaluate(({ look, layout, level }) => {
      const d = window.codeatlas.debug();
      d.holdSaves();
      d.scene.setMotion(false);
      if (d.store.state.strategy !== layout) { d.store.set({ strategy: layout }); d.store.flush(); }
      if (level) d.openTo(level);
      Object.assign(d.knobs("look"), look);
      d.restyle();
    }, { look: looksPicked, layout: sit.layout, level: sit.level ?? 0 });
    await settle(page);
    await page.evaluate(() => window.codeatlas.debug().scene.fit(false));
    await settle(page);
    // A close-up: frame the parts drawn with the named shapes (all of them, or the first `count`).
    if (sit.focus) {
      const found = await page.evaluate(({ shapes, ids: wanted, count, room }) => {
        const d = window.codeatlas.debug();
        const ids = d.frame().nodes.filter((n) => (wanted ? wanted.some((w) => n.id === w || n.id.startsWith(w + "/")) : shapes.includes(n.look?.shape))).map((n) => n.id).slice(0, count ?? 99);
        d.scene.frameThings(ids, room ?? 1.4);
        return ids.length;
      }, sit.focus);
      if (!found) console.log(`  [${sit.id}] nothing to frame for ${JSON.stringify(sit.focus)}`);
      await settle(page);
    }
  };
  await open(null);
  const basePose = await page.evaluate(() => window.codeatlas.debug().scene.pose());
  for (const row of rows) {
    // A close-up situation that frames each row's own pieces (the parts that row draws), at the shipped picks.
    let pose = basePose;
    if (sit.rowFocus && row.focus) {
      const shapes = row.focus[sit.layout] ?? [];
      const n = await page.evaluate(({ shapes, room }) => {
        const d = window.codeatlas.debug();
        const ids = d.frame().nodes.filter((n) => shapes.includes(n.look?.shape)).map((n) => n.id);
        // A real close-up of one piece: frameThings keeps a radius of at least 4, which on a small board is the whole board.
        const sc = d.scene, rec = ids.length && sc.nodes.get(ids[0]);
        if (rec) {
          const [x, y, z] = Array.isArray(rec.size) ? rec.size : [rec.size.x, rec.size.y, rec.size.z];
          const radius = Math.max(0.35, Math.hypot(x, y, z) / 2);
          const p = sc.camera.position, t = sc.controls.target;
          let dir = [p.x - t.x, p.y - t.y, p.z - t.z];
          const len = Math.hypot(...dir) || 1;
          dir = dir.map((v) => v / len);
          const dist = (radius / Math.sin((sc.camera.fov * Math.PI) / 360)) * room;
          const c = rec.target;
          sc.setPose({ target: [c.x, c.y, c.z], position: [c.x + dir[0] * dist, c.y + dir[1] * dist, c.z + dir[2] * dist] });
        }
        return ids.length;
      }, { shapes, room: sit.room ?? 1.6 });
      if (!n) { console.log(`  [${sit.id}] ${row.id}: no ${shapes.join("/")} drawn here, skipped`); continue; }
      await settle(page);
      pose = await page.evaluate(() => window.codeatlas.debug().scene.pose());
    }
    const cells = [];
    let dirty = false;
    let baseSample = null;
    // The shipped pick is drawn first: options whose frame fingerprint matches it reuse its picture.
    const order = [...row.options.keys()].sort((a, b) => Number(JSON.stringify(row.options[b].value) === JSON.stringify(row.picked)) - Number(JSON.stringify(row.options[a].value) === JSON.stringify(row.picked)));
    const byIndex = [];
    let pickedSig = null;
    if (row.setup) await page.evaluate(setUp, row.setup);
    for (const at of order) {
      const opt = row.options[at];
      const key = sha([server.hash, viewerHash, sit.id, w, h, row.id, JSON.stringify(opt.value), pickedKnobs(), row.setup ?? "", row.clip ?? "", JSON.stringify(sit.tune ?? null), JSON.stringify(sit.focus ?? null), sit.rowFocus ? "tight" + (sit.room ?? 1.6) + JSON.stringify(row.focus ?? null) : ""].join("|"));
      const isPicked = JSON.stringify(opt.value) === JSON.stringify(row.picked);
      let cell = cache[key];
      if (cell && !existsSync(join(outDir, cell.thumb))) cell = null;
      if (!cell && !isPicked && pickedSig && row.apply === "layout" && row.probe === "frame" && !row.reload && !row.screen && !row.noProbe) {
        const sig = await page.evaluate(({ set, field, value, picked }) => {
          const d = window.codeatlas.debug();
          return JSON.stringify(d.probe(() => { d.knobs(set)[field] = value; }, () => { d.knobs(set)[field] = picked; }));
        }, { set: row.set, field: row.field, value: opt.value, picked: row.picked });
        if (sha(sig) === pickedSig.probe) {
          cell = { ...pickedSig.cell, probed: true, ms: 0 };
          cache[key] = cell;
          console.log(`  ${sit.id} ${row.id}=${JSON.stringify(opt.value)} same frame as the pick, not drawn`);
        }
      }
      if (!cell) {
        const t0 = Date.now();
        const reload = row.reload === true;
        if (reload) {
          await open({ [row.set]: { [row.field]: opt.value } });
        } else {
          await page.evaluate(apply, { set: row.set, field: row.field, value: opt.value, apply: row.apply, isFit: row.set === "fit", pose });
          await settle(page);
          if (row.set !== "fit") await page.evaluate((pose) => window.codeatlas.debug().scene.setPose(pose), pose);
        }
        let png = null;
        if (row.screen) {
          if (row.setup) await page.evaluate(setUp, row.setup);
          await page.waitForTimeout(400);
          const box = row.clip ? await page.locator(row.clip).first().boundingBox().catch(() => null) : null;
          const pad = 8;
          const clip = box ? { x: Math.max(0, box.x - pad), y: Math.max(0, box.y - pad), width: Math.min(w, box.width + 2 * pad), height: Math.min(h, box.height + 2 * pad) } : undefined;
          png = `data:image/png;base64,${(await page.screenshot({ clip })).toString("base64")}`;
        }
        const shot = await shoot(page, png);
        const sig = await page.evaluate(() => JSON.stringify(window.codeatlas.debug().signature()));
        cell = { full: written(shot.full, key, "full"), thumb: written(shot.thumb, key, "thumb"), sample: shot.sample, numbers: shot.numbers, sig: sha(sig ?? ""), ms: Date.now() - t0 };
        cache[key] = cell;
        saveCache();
        dirty = true;
        console.log(`  ${sit.id} ${row.id}=${JSON.stringify(opt.value)} ${cell.ms} ms`);
      }
      if (isPicked && row.apply === "layout" && row.probe === "frame" && !row.reload && !row.screen && !row.noProbe) {
        const probe = await page.evaluate(({ set, field, picked }) => {
          const d = window.codeatlas.debug();
          return JSON.stringify(d.probe(() => { d.knobs(set)[field] = picked; }, () => { d.knobs(set)[field] = picked; }));
        }, { set: row.set, field: row.field, picked: row.picked });
        pickedSig = { probe: sha(probe), cell };
      }
      byIndex[at] = { value: opt.value, ...cell };
    }
    cells.push(...byIndex);
    // Back to the picks so the next row starts where the map ships.
    if (row.setup || (dirty && row.reload === true)) await open(null);
    else if (dirty) {
      await page.evaluate(apply, { set: row.set, field: row.field, value: row.picked, apply: row.apply, isFit: row.set === "fit", pose });
      await settle(page);
    }
    const pickedCell = cells.find((c) => JSON.stringify(c.value) === JSON.stringify(row.picked)) ?? cells[0];
    baseSample = pickedCell.sample;
    for (const c of cells) c.diff = diffPct(c.sample, baseSample);
    // Options that draw the same picture are one column: later ones point at the first.
    for (let i = 0; i < cells.length; i++) {
      for (let j = 0; j < i; j++) if (!cells[j].sameAs && diffPct(cells[i].sample, cells[j].sample) === 0) { cells[i].sameAs = j; break; }
    }
    results[`${row.id}|${sit.id}`] = cells.map(({ sample, ...rest }) => rest);
  }
  await context.close();
}

// One browser per job: each has its own software GPU process, so jobs really draw side by side.
const launch = () => chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const started = Date.now();
const queue = [...plan.situations].sort((a, b) => Number(Boolean(a.only)) - Number(Boolean(b.only)));
await Promise.all(
  Array.from({ length: jobs }, async () => {
    const browser = await launch();
    while (queue.length) {
      const sit = queue.shift();
      console.log(`situation ${sit.id}`);
      try {
        await runSituation(browser, sit);
      } catch (e) {
        console.log(`  [${sit.id}] failed: ${e.message}`);
      }
    }
    await browser.close();
  }),
);
for (const s of servers.values()) (await s).child.kill();

// -- manifest ----------------------------------------------------------------------------------------------------
const manifest = {
  title: plan.title,
  made: new Date().toISOString(),
  viewer: viewerHash,
  seconds: Math.round((Date.now() - started) / 1000),
  situations: plan.situations.map(({ id, label, layout, atlas, viewport, only, focus, uiOnly, level, tune, rowFocus, room }) => ({ id, label, layout, atlas, viewport: viewport ?? plan.viewport, only: Boolean(only || uiOnly), closeUp: Boolean(focus || rowFocus), focus: focus ?? null, level: level ?? 0, tune: tune ?? null, rowFocus: Boolean(rowFocus), room: room ?? null })),
  sections: sections.map((s) => ({
    id: s.id,
    label: s.label,
    about: s.about,
    rows: s.rows.map((r) => {
      const cells = Object.fromEntries(plan.situations.map((sit) => [sit.id, results[`${r.id}|${sit.id}`]]).filter(([, v]) => v));
      // Impact: the largest share of the picture any option changes, in any situation.
      const impact = Math.max(0, ...Object.values(cells).flatMap((cs) => cs.map((c) => c.diff ?? 0)));
      const same = Object.entries(cells).filter(([, cs]) => cs.every((c) => (c.diff ?? 0) === 0)).map(([id]) => id);
      return { id: r.id, set: r.set, field: r.field, setup: r.setup ?? null, focus: r.focus ?? null, apply: r.apply ?? null, label: r.label, hint: r.hint, why: r.why ?? null, group: r.group, file: r.file, constName: r.constName, today: r.today, picked: r.picked, options: r.options, cells, impact, same };
    }),
  })),
};
writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest));
console.log(`done in ${manifest.seconds} s`);
