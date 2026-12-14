// Node benchmark for the CPU side of a frame: layout, routing and the rest of
// compose, at each explode level, for each layout. No browser, no GPU.
//   npm run bench                 (sizes 500 and 1500, every ground layout)
//   npm run bench -- 1500 factory (one size, one layout)
//   npm run bench -- --budget     (exit 1 if a step at 500 entities takes over BUDGET_MS)
import { readFileSync } from "node:fs";
import { loadAtlas } from "../src/atlas/load";
import { World } from "../src/atlas/world";
import "../src/layout/strategies";
import { routers } from "../src/layout/routing";
import { strategies } from "../src/layout/types";
import { gridStats } from "../src/layout/grid";
import { shapes } from "../src/shapes";
import { themes } from "../src/style/themes";
import { compose, type LayoutCache } from "../src/view/compose";
import { initialState } from "../src/view/state";
import { levels, openToLevel } from "../src/view/visible";
import { Vocab } from "../src/vocab/vocab";
import { synthAtlas } from "./synth";

/** Runs of each walk; each step keeps its best. */
const ROUNDS = Number(process.env.ROUNDS ?? 3);
/** Most a cold explode step may take at 500 entities, in milliseconds. */
export const BUDGET_MS = 200;

const args = process.argv.slice(2);
const budget = args.includes("--budget");
const sizes = args.filter((a) => /^\d+$/.test(a)).map(Number);
const only = args.filter((a) => /^[a-z]+$/.test(a));
const layouts = only.length ? only : strategies.entries().filter(([, s]) => s.mode === "ground").map(([name]) => name);

// Count time spent inside the router, separately from the rest of compose.
let routeMs = 0;
for (const [name, router] of routers.entries()) {
  routers.register(name, (requests, scene) => {
    const t = performance.now();
    try {
      return router(requests, scene);
    } finally {
      routeMs += performance.now() - t;
    }
  });
}

function worldOf(modules: number): World {
  // ATLAS=path measures a real atlas instead of a synthetic one.
  const loaded = loadAtlas(process.env.ATLAS ? JSON.parse(readFileSync(process.env.ATLAS, "utf8")) : synthAtlas(modules));
  if (!loaded.atlas) throw new Error(JSON.stringify(loaded.problems.slice(0, 3)));
  const world = new World({ vocab: Vocab.core(), theme: themes.getOr("dark", "dark"), hasBuilder: (n) => shapes.has(n) });
  world.addDoc(loaded.atlas);
  return world;
}

/** How the routes read: total length, corners per route, and how many went overhead. */
function quality(paths: (number[][] | null)[]) {
  let length = 0;
  let corners = 0;
  let overhead = 0;
  let routed = 0;
  for (const path of paths) {
    if (!path) continue;
    routed++;
    let up = false;
    for (let i = 1; i < path.length; i++) {
      const [a, b] = [path[i - 1]!, path[i]!];
      length += Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!);
      if (b[1]! - a[1]! > 0.3) up = true;
    }
    // Corners on the floor: changes of heading in x and z, ignoring steps up and down.
    let heading = "";
    for (let i = 1; i < path.length; i++) {
      const [dx, dz] = [path[i]![0]! - path[i - 1]![0]!, path[i]![2]! - path[i - 1]![2]!];
      if (Math.abs(dx) + Math.abs(dz) < 1e-6) continue;
      const h = Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? "+x" : "-x") : dz > 0 ? "+z" : "-z";
      if (heading && h !== heading) corners++;
      heading = h;
    }
    if (up) overhead++;
  }
  return { len: Math.round(length), corners: +(corners / Math.max(1, routed)).toFixed(2), overhead };
}

let failed = false;
for (const modules of sizes.length ? sizes : budget ? [460] : [460, 1400]) {
  const world = worldOf(modules);
  const depth = levels(world);
  console.log(`\n${world.entities.size} entities, ${world.relationships.length} links, ${depth} levels`);
  for (const strategy of layouts) {
    const row: Record<string, string | number> = { layout: strategy };
    const best: number[] = [];
    // Each level cold (first visit), then the walk back down and up again, as the slider does.
    // The whole walk runs a few times from an empty cache and each step keeps its best time,
    // because a shared machine adds noise of its own and a budget should not trip on it.
    const walk = [...Array.from({ length: depth + 1 }, (_, l) => l), ...Array.from({ length: depth + 1 }, (_, l) => depth - l)];
    for (let round = 0; round < ROUNDS; round++) {
      const cache: LayoutCache = { version: 0 };
      for (const [n, level] of walk.entries()) {
        const state = initialState({ strategy, open: openToLevel(world, level) });
        routeMs = 0;
        Object.assign(gridStats, { searches: 0, looked: 0, unreachable: 0, widened: 0, exhausted: 0 });
        const t = performance.now();
        const frame = compose(world, state, { seed: 1, pinned: new Map(), cache });
        const ms = performance.now() - t;
        if (round === 0 || ms < best[n]!) best[n] = ms;
        if (n <= depth) {
          if (ms <= best[n]!) row[`L${level}`] = `${ms.toFixed(0)} (${routeMs.toFixed(0)}r) ${frame.edges.length}e`;
          if (round === 0 && level === depth) Object.assign(row, quality(frame.edges.map((e) => e.path)));
          if (round === 0 && process.env.STATS) console.log(strategy, level, JSON.stringify(gridStats));
        } else row[`back L${level}`] = +best[n]!.toFixed(0);
      }
    }
    const worst = Math.max(...best.slice(0, depth + 1));
    row.worst = +worst.toFixed(0);
    console.table([row]);
    if (budget && worst > BUDGET_MS && world.entities.size >= 450) {
      console.error(`over budget: ${strategy} worst step ${worst.toFixed(0)} ms > ${BUDGET_MS} ms`);
      failed = true;
    }
  }
}
if (failed) process.exit(1);
