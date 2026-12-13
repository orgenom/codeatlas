// Routers: the paths links take through a laid-out scene. A layout strategy
// names one. Pure data, like the rest of layout, so a router can be tested
// without a browser.
//
//   direct    no path is worked out here. The scene draws each link straight
//             between its two ends and keeps it attached while they move.
//             Right for a floating space.
//   conveyor  belts on a factory floor. A belt leaves the downstream face of a
//             station, runs along the floor in straight stretches with square
//             turns, goes around every station in its way, and enters the
//             upstream face of the station it feeds. Belts keep to the aisles
//             where they can and avoid sharing a lane.
import { Registry } from "../registry";
import { FloorGrid, hi, inside, lo, type GridRules, type Port } from "./grid";
import type { Vec3 } from "./types";

export interface RouteBox {
  id: string;
  center: Vec3;
  size: Vec3;
  /** For a floor: how thick its plate is. Default: the layout engine's. */
  plate?: number;
}

export interface RouteScene {
  /** Things that stand on the floor. A belt may not pass through one. */
  stations: RouteBox[];
  /** Open containers: floors that stations stand on. A belt may cross one. */
  floors: RouteBox[];
  /** Numbers that change how a router weighs its choices (`Strategy.routeRules`), over its own. Plain data, so it reaches a worker. */
  rules?: Record<string, number>;
}

export interface RouteRequest {
  key: string;
  /** Ids of a station or a floor. */
  a: string;
  b: string;
  /**
   * Links of one group may be gathered into a shared trunk by a router that
   * does that (belts of one colour). Leave it out to keep the link apart.
   */
  group?: string;
}

/** Paths by request key, each a run of points from `a` to `b`. Null means "draw it direct". */
export type Router = (requests: RouteRequest[], scene: RouteScene) => Map<string, Vec3[]> | null;

export const routers = new Registry<Router>("router");
/**
 * The routers that ship with the viewer, by name. They are plain functions of
 * plain data, so they can also run in a worker (layout/routeWorker.ts). A plugin
 * that registers a router under one of these names replaces it on the page only.
 */
export const builtinRouters = new Map<string, Router>();

routers.register("direct", () => null);

export { Heap } from "./grid";

/** Height of a belt above the floor it runs on. */
const BELT = 0.05;
/** Thickness of a container's floor plate. Matches the layout engine. */
const PLATE = 0.12;

/** Drop repeated points and points in the middle of a straight stretch. */
export function clean(points: Vec3[]): Vec3[] {
  const distinct = points.filter((p, i) => i === 0 || Math.hypot(p[0] - points[i - 1]![0], p[1] - points[i - 1]![1], p[2] - points[i - 1]![2]) > 1e-4);
  return distinct.filter((p, i) => {
    if (i === 0 || i === distinct.length - 1) return true;
    const [a, b] = [distinct[i - 1]!, distinct[i + 1]!];
    const u = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
    const v = [b[0] - p[0], b[1] - p[1], b[2] - p[2]];
    const cross = Math.hypot(u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!);
    const forward = u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]! > 0;
    return !(cross < 1e-6 && forward);
  });
}

/** Up from the top of a, across above everything, down onto b. Used when the floor offers no way. */
function overhead(a: RouteBox, b: RouteBox, scene: RouteScene, lane: number): Vec3[] {
  const x0 = Math.min(a.center[0], b.center[0]);
  const x1 = Math.max(a.center[0], b.center[0]);
  const z0 = Math.min(a.center[2], b.center[2]);
  const z1 = Math.max(a.center[2], b.center[2]);
  let top = Math.max(hi(a, 1), hi(b, 1));
  for (const box of scene.stations) {
    if (hi(box, 0) > x0 && lo(box, 0) < x1 && hi(box, 2) > z0 && lo(box, 2) < z1) top = Math.max(top, hi(box, 1));
  }
  top += 0.45 + 0.5 * lane;
  return clean([
    [a.center[0], hi(a, 1), a.center[2]],
    [a.center[0], top, a.center[2]],
    [b.center[0], top, a.center[2]],
    [b.center[0], top, b.center[2]],
    [b.center[0], hi(b, 1), b.center[2]],
  ]);
}

/** A stable number in [0, 1) from a string. */
export function unit(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}

/** What a turn costs, in cells. High, so belts run straight and turn rarely. */
const TURN = 4;
/** Extra cost of a cell another belt already uses, so belts take lanes side by side. */
const SHARED = 1.6;
/** How much cheaper a cell is where a belt of the same colour already runs the same way: belts gather into trunks. */
const BUNDLE = 0.65;
/** Extra cost of crossing a hall that neither end is in, so belts prefer the aisles. */
const FOREIGN = 0.25;
/** Cost of leaving or entering by a face other than the downstream or upstream one. */
const SIDE_FACE = 3;
const WRONG_FACE = 9;
/** How strongly the search heads straight for the goal. 1 finds the best route, more finds a good one faster. */
const EAGER = 1.8;

const RULES: GridRules = {
  minCell: 0.25,
  cells: 60000,
  clearance: 0.2,
  plate: PLATE,
  turn: TURN,
  shared: SHARED,
  bundle: BUNDLE,
  foreign: FOREIGN,
  level: 0,
  // A step back up the line costs a little more, so belts that must loop back keep to one side.
  heading: [0, 0, 0.15, 0],
  eager: EAGER,
  budget: 25000, // A lost belt is not worth a long wait. It goes overhead instead.
};

const conveyor: Router = (requests, scene) => {
  const out = new Map<string, Vec3[]>();
  const boxes = new Map<string, RouteBox>();
  for (const box of [...scene.floors, ...scene.stations]) boxes.set(box.id, box);
  if (!boxes.size) return out;
  const grid = new FloorGrid(scene, scene.rules ? { ...RULES, ...scene.rules } : RULES);
  const { cell, nx, standing, floorY } = grid;
  const stationIndex = new Set(scene.stations.map((box) => box.id));

  /** The cells just outside each face of a box, with what it costs to use that face. */
  const ports = (box: RouteBox, leaving: boolean): Port[] => {
    const list: Port[] = [];
    const i = grid.ix(box.center[0]);
    const k = grid.iz(box.center[2]);
    const faces: [number, number, number][] = [
      [grid.ix(hi(box, 0) + cell * 0.7), k, 0],
      [i, grid.iz(hi(box, 2) + cell * 0.7), 1],
      [grid.ix(lo(box, 0) - cell * 0.7), k, 2],
      [i, grid.iz(lo(box, 2) - cell * 0.7), 3],
    ];
    for (const [pi, pk, face] of faces) {
      const index = pk * nx + pi;
      if (standing[index]! >= 0 || inside(box, grid.cx(pi), grid.cz(pk))) continue;
      // Work leaves by the downstream face (+x) and arrives by the upstream one (-x).
      const good = leaving ? 0 : 2;
      const cost = face === good ? 0 : face === (good + 2) % 4 ? WRONG_FACE : SIDE_FACE;
      list.push({ index, dir: leaving ? face : (face + 2) % 4, cost });
    }
    return list;
  };

  for (const request of [...requests].sort((p, q) => (p.key < q.key ? -1 : 1))) {
    const a = boxes.get(request.a);
    const b = boxes.get(request.b);
    if (!a || !b) continue;
    const cells = grid.search(ports(a, true), ports(b, false), grid.homeFor(a, b), request.group);
    if (!cells) {
      out.set(request.key, overhead(a, b, scene, unit(request.key)));
      continue;
    }
    grid.claim(cells, request.group);

    // Turn the run of cells into corner points.
    const at = (index: number): Vec3 => [grid.cx(index % nx), floorY[index]! + BELT, grid.cz(Math.floor(index / nx))];
    /** The point on a box's face next to a port cell, so the belt meets the station. */
    const dock = (box: RouteBox, index: number): Vec3 => {
      const p = at(index);
      const y = stationIndex.has(box.id) ? lo(box, 1) + BELT : p[1];
      // Straight in from the port cell, so the last stretch is square even for a very thin station.
      if (p[0] > hi(box, 0) || p[0] < lo(box, 0)) return [Math.min(hi(box, 0), Math.max(lo(box, 0), p[0])), y, p[2]];
      return [p[0], y, Math.min(hi(box, 2), Math.max(lo(box, 2), p[2]))];
    };
    out.set(request.key, clean([dock(a, cells[0]!), ...corners(cells, at), dock(b, cells[cells.length - 1]!)]));
  }
  return out;
};
routers.register("conveyor", conveyor);
builtinRouters.set("conveyor", conveyor);

/** The points of a run of cells that matter: its ends, its corners and every change of floor height. */
export function corners(cells: number[], at: (index: number) => Vec3): Vec3[] {
  const points: Vec3[] = [];
  for (let n = 0; n < cells.length; n++) {
    const here = at(cells[n]!);
    const before = n > 0 ? at(cells[n - 1]!) : null;
    const after = n < cells.length - 1 ? at(cells[n + 1]!) : null;
    const straight =
      before &&
      after &&
      Math.abs(before[1] - here[1]) < 1e-6 &&
      Math.abs(after[1] - here[1]) < 1e-6 &&
      Math.abs(after[0] - here[0] - (here[0] - before[0])) < 1e-6 &&
      Math.abs(after[2] - here[2] - (here[2] - before[2])) < 1e-6;
    if (!straight) points.push(here);
  }
  return points;
}
