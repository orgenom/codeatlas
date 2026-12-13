// The `trace` router: the paths links take across circuit boards.
//
// It searches the same kind of floor grid as the factory's belts (see
// layout/routing.ts) with a board's rules instead of a production line's:
//
//   - A trace may leave a component by any side, and each one takes a place of
//     its own along that side, so links fan out over the pins and do not pile
//     onto one point.
//   - Traces avoid each other strongly. Where several must go the same way
//     they end up in neighbouring cells, which is what a bus is.
//   - Changing level is expensive. Zones are flush with their board, so the
//     only real level change is leaving a board for the chassis: a link between
//     two parts of one repository stays on that repository's board.
//   - Corners are cut at 45 degrees, as traces are drawn.
//
// A path that does change level is later drawn as a cable where it is off the
// boards (circuit/trace.ts). The router only says where it goes.
import { FloorGrid, hi, inside, lo, type GridRules, type Port } from "../layout/grid";
import { builtinRouters, clean, corners, routers, type RouteBox, type Router } from "../layout/routing";
import { PLATE } from "../layout/engine";
import type { Vec3 } from "../layout/types";
import { busRouter } from "./bus";
import { SMALL } from "./small";


/** Height of a trace above the floor it runs on. */
const LIFT = 0.012;
const TURN = 3;
const SHARED = 1.1;
const FOREIGN = 0.3;
/** Cost of a step between floors of clearly different height: on or off a board. */
const LEVEL = 14;
const EAGER = 1.6;
/** How far a corner is cut back, at most. */
const CHAMFER = 0.16;

/** Replace each square corner on a flat stretch with a 45 degree cut. */
export function chamfer(points: Vec3[], cut = CHAMFER): Vec3[] {
  const out: Vec3[] = [points[0]!];
  for (let i = 1; i < points.length - 1; i++) {
    const [a, p, b] = [points[i - 1]!, points[i]!, points[i + 1]!];
    const flat = Math.abs(a[1] - p[1]) < 1e-6 && Math.abs(b[1] - p[1]) < 1e-6;
    const u = [p[0] - a[0], p[2] - a[2]];
    const v = [b[0] - p[0], b[2] - p[2]];
    const [lu, lv] = [Math.hypot(u[0]!, u[1]!), Math.hypot(v[0]!, v[1]!)];
    const square = lu > 1e-6 && lv > 1e-6 && Math.abs(u[0]! * v[0]! + u[1]! * v[1]!) < 1e-6 * lu * lv;
    if (!flat || !square) {
      out.push(p);
      continue;
    }
    const c = Math.min(cut, lu / 2.2, lv / 2.2);
    out.push([p[0] - (u[0]! / lu) * c, p[1], p[2] - (u[1]! / lu) * c]);
    out.push([p[0] + (v[0]! / lv) * c, p[1], p[2] + (v[1]! / lv) * c]);
  }
  out.push(points[points.length - 1]!);
  return out;
}

/** Drop the places where a path goes out and straight back along itself: a bus leaves its trunk by a stub, and a short link can be all stub. */
export function spurless(points: Vec3[]): Vec3[] {
  const out = [...points];
  for (let i = 1; i < out.length - 1; ) {
    const [a, p, b] = [out[i - 1]!, out[i]!, out[i + 1]!];
    const u = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
    const v = [b[0] - p[0], b[1] - p[1], b[2] - p[2]];
    const dot = u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!;
    const back = dot < 0 && Math.abs(dot + Math.hypot(...u) * Math.hypot(...v)) < 1e-6;
    if (back) {
      out.splice(i, 1);
      i = Math.max(1, i - 1);
    } else i++;
  }
  return out;
}

const RULES: GridRules = {
  // Finer than the belts' grid: traces are thin and components sit close.
  minCell: 0.2,
  cells: 90000,
  clearance: 0.15,
  plate: PLATE,
  turn: TURN,
  shared: SHARED,
  // Traces keep a lane each: a bus is drawn as lanes side by side, not as one wire.
  bundle: 0,
  foreign: FOREIGN,
  level: LEVEL,
  heading: [0, 0, 0, 0],
  eager: EAGER,
  budget: 40000,
};

/** A grid cell wider than this cannot follow chips. */
const CELL_MAX = 0.6;

/** Whether the scene is too big to search trace by trace: the grid's cells would be wider than CELL_MAX. */
export function tooBig(scene: { stations: RouteBox[]; floors: RouteBox[] }): boolean {
  let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const list of [scene.floors, scene.stations]) {
    for (const box of list) {
      x0 = Math.min(x0, lo(box, 0));
      x1 = Math.max(x1, hi(box, 0));
      z0 = Math.min(z0, lo(box, 2));
      z1 = Math.max(z1, hi(box, 2));
    }
  }
  return Math.sqrt(((x1 - x0) * (z1 - z0)) / RULES.cells) > CELL_MAX;
}

export const traceRouter: Router = (requests, scene) => {
  const out = new Map<string, Vec3[]>();
  const boxes = new Map<string, RouteBox>();
  for (const box of [...scene.floors, ...scene.stations]) boxes.set(box.id, box);
  if (!boxes.size) return out;
  // On a board so big that a grid cell would be wider than a chip, links run as buses in the channels (circuit/bus.ts).
  if (tooBig(scene)) return busRouter(requests, scene);
  // A small board uses buses too when its knobs say so: links between two zones share a trunk. Corners are cut as on any trace.
  if (SMALL.router === "bus") {
    const paths = busRouter(requests, scene);
    if (paths) for (const [key, path] of paths) paths.set(key, chamfer(clean(spurless(clean(path)))));
    return paths;
  }
  const grid = new FloorGrid(scene, { ...RULES, turn: SMALL.turn, shared: SMALL.shared });
  const { cell, nx, standing, used, floorY } = grid;
  const [ix, iz, cx, cz] = [grid.ix.bind(grid), grid.iz.bind(grid), grid.cx.bind(grid), grid.cz.bind(grid)];
  const isStation = new Set(scene.stations.map((box) => box.id));

  /** The free cells just outside a box, with the way out of it. A component offers every cell along each side. */
  const ports = (box: RouteBox, leaving: boolean): Port[] => {
    const list: Port[] = [];
    const [i0, i1] = [ix(lo(box, 0) + cell * 0.4), ix(hi(box, 0) - cell * 0.4)];
    const [k0, k1] = [iz(lo(box, 2) + cell * 0.4), iz(hi(box, 2) - cell * 0.4)];
    const [ic, kc] = [ix(box.center[0]), iz(box.center[2])];
    let whole = isStation.has(box.id);
    const add = (pi: number, pk: number, face: number, off: number) => {
      const index = pk * nx + pi;
      if (standing[index]! >= 0 || inside(box, cx(pi), cz(pk))) return;
      // A place already taken costs more, so the next link takes the next pin.
      // Work passes left to right: leaving by the east and arriving by the west is the cheap way.
      const against = SMALL.facing * (leaving ? [0, 0.5, 1, 0.5][face]! : [1, 0.5, 0, 0.5][face]!);
      list.push({ index, dir: leaving ? face : (face + 2) % 4, cost: off * 0.12 + Math.min(3, used[index]!) * 9 + against });
    };
    const east = ix(hi(box, 0) + cell * 0.7);
    const west = ix(lo(box, 0) - cell * 0.7);
    const south = iz(hi(box, 2) + cell * 0.7);
    const north = iz(lo(box, 2) - cell * 0.7);
    // Only cells squarely beside a side count, so no two sides share a corner pin.
    const beside = (at: number, axis: number) => at > lo(box, axis) + 0.08 && at < hi(box, axis) - 0.08;
    for (let k = whole ? k0 : kc; k <= (whole ? k1 : kc); k++) {
      if (whole && !beside(cz(k), 2)) continue;
      add(east, k, 0, Math.abs(k - kc));
      add(west, k, 2, Math.abs(k - kc));
    }
    for (let i = whole ? i0 : ic; i <= (whole ? i1 : ic); i++) {
      if (whole && !beside(cx(i), 0)) continue;
      add(i, south, 1, Math.abs(i - ic));
      add(i, north, 3, Math.abs(i - ic));
    }
    // A component too small to have a cell squarely beside it still gets one place per side.
    if (!list.length && whole) {
      whole = false;
      add(east, kc, 0, 0);
      add(west, kc, 2, 0);
      add(ic, south, 1, 0);
      add(ic, north, 3, 0);
    }
    return list;
  };

  const span = (request: { a: string; b: string }) => {
    const [a, b] = [boxes.get(request.a), boxes.get(request.b)];
    return a && b ? Math.abs(a.center[0] - b.center[0]) + Math.abs(a.center[2] - b.center[2]) : 0;
  };
  const byKey = (p: { key: string }, q: { key: string }) => (p.key < q.key ? -1 : 1);
  // Short links first: they get the straight way, and long ones go round them.
  const ordered = [...requests].sort(SMALL.shortFirst ? (p, q) => span(p) - span(q) || byKey(p, q) : byKey);
  for (const request of ordered) {
    const a = boxes.get(request.a);
    const b = boxes.get(request.b);
    if (!a || !b) continue;
    const cells = grid.search(ports(a, true), ports(b, false), grid.homeFor(a, b));
    if (!cells) {
      // No way found on the grid: a straight jumper wire over the top.
      const top = Math.max(hi(a, 1), hi(b, 1)) + 0.6;
      out.set(request.key, clean([
        [a.center[0], hi(a, 1), a.center[2]],
        [a.center[0], top, a.center[2]],
        [b.center[0], top, b.center[2]],
        [b.center[0], hi(b, 1), b.center[2]],
      ]));
      continue;
    }
    grid.claim(cells);
    const at = (index: number): Vec3 => [cx(index % nx), floorY[index]! + LIFT, cz(Math.floor(index / nx))];
    /** The point on a box's side next to a port cell: the pin the trace lands on. */
    const dock = (box: RouteBox, index: number): Vec3 => {
      const p = at(index);
      if (p[0] > hi(box, 0) || p[0] < lo(box, 0)) return [Math.min(hi(box, 0), Math.max(lo(box, 0), p[0])), p[1], p[2]];
      return [p[0], p[1], Math.min(hi(box, 2), Math.max(lo(box, 2), p[2]))];
    };
    out.set(request.key, chamfer(clean([dock(a, cells[0]!), ...corners(cells, at), dock(b, cells[cells.length - 1]!)])));
  }
  return out;
};

routers.register("trace", traceRouter);
builtinRouters.set("trace", traceRouter);
