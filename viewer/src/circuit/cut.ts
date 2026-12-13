// A board cut to fit.
//
// The layout gives a board the smallest rectangle round everything on it, and
// on a map of a few areas of different sizes half of that rectangle is bare
// mask. A real board is cut round what it carries. So once everything on a
// board is placed and its links are routed, the bare corners and bays that
// reach the board's edge are cut away:
//
//   - the board is ruled into squares;
//   - a square is needed when an area, a part or a link is on it or within a
//     margin of it;
//   - a square that is not needed and can be reached from outside the board
//     through other such squares is cut, but only as part of a bay at least
//     three squares across, so the edge is a few long steps and not a fringe;
//   - holes are never cut: a board has one outline.
//
// What is left travels to the board's shape as a list of rectangles packed in
// one string (shape params are scalars), relative to the board's centre.
import type { Vec3 } from "../layout/types";

export const CUT = {
  /** Side of a square, and the most squares along one side: a huge board is ruled coarser. */
  square: 0.5,
  most: 240,
  /** How far the board reaches past an area or part, and past a link. */
  margin: 0.6,
  linkMargin: 0.4,
  /** The least share of the rectangle that must go for cutting to be worth an odd outline. */
  worth: 0.06,
};

export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

interface Boxed {
  center: Vec3;
  size: Vec3;
}

export const packRects = (rects: Rect[]): string => rects.map((r) => [r.x0, r.z0, r.x1, r.z1].map((v) => Math.round(v * 100)).join(",")).join(";");

export function unpackRects(text: string): Rect[] {
  const out: Rect[] = [];
  for (const piece of text.split(";")) {
    const f = piece.split(",").map((v) => Number(v) / 100);
    if (f.length === 4 && f.every(Number.isFinite) && f[2]! > f[0]! && f[3]! > f[1]!) out.push({ x0: f[0]!, z0: f[1]!, x1: f[2]!, z1: f[3]! });
  }
  return out;
}

/**
 * The rectangles a board keeps, relative to its centre, or null when it keeps its whole rectangle.
 * `inner` is everything standing on the board, `paths` the links that run on it, `keep` extra rectangles
 * (in world space) that must stay, such as the corner the board's name is printed in.
 */
export function cutBoard(board: Boxed, inner: Boxed[], paths: Vec3[][], keep: Rect[] = []): Rect[] | null {
  const [w, , d] = board.size;
  const [cx, , cz] = board.center;
  const g = Math.max(CUT.square, Math.max(w, d) / CUT.most);
  const nx = Math.max(1, Math.round(w / g));
  const nz = Math.max(1, Math.round(d / g));
  if (nx < 6 || nz < 6) return null;
  const [gx, gz] = [w / nx, d / nz];
  const [x0, z0] = [cx - w / 2, cz - d / 2];
  const needed = new Uint8Array(nx * nz);
  const mark = (ax: number, az: number, bx: number, bz: number) => {
    const i0 = Math.max(0, Math.floor((ax - x0) / gx + 1e-6));
    const i1 = Math.min(nx - 1, Math.ceil((bx - x0) / gx - 1e-6) - 1);
    const j0 = Math.max(0, Math.floor((az - z0) / gz + 1e-6));
    const j1 = Math.min(nz - 1, Math.ceil((bz - z0) / gz - 1e-6) - 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) needed[j * nx + i] = 1;
  };
  for (const box of inner) mark(box.center[0] - box.size[0] / 2 - CUT.margin, box.center[2] - box.size[2] / 2 - CUT.margin, box.center[0] + box.size[0] / 2 + CUT.margin, box.center[2] + box.size[2] / 2 + CUT.margin);
  for (const path of paths) {
    for (let k = 0; k + 1 < path.length; k++) {
      const [a, b] = [path[k]!, path[k + 1]!];
      mark(Math.min(a[0], b[0]) - CUT.linkMargin, Math.min(a[2], b[2]) - CUT.linkMargin, Math.max(a[0], b[0]) + CUT.linkMargin, Math.max(a[2], b[2]) + CUT.linkMargin);
    }
  }
  for (const r of keep) mark(r.x0, r.z0, r.x1, r.z1);

  // Squares not needed that the outside reaches.
  const open = new Uint8Array(nx * nz);
  const queue: number[] = [];
  const visit = (i: number, j: number) => {
    if (i < 0 || j < 0 || i >= nx || j >= nz) return;
    const at = j * nx + i;
    if (needed[at] || open[at]) return;
    open[at] = 1;
    queue.push(at);
  };
  for (let i = 0; i < nx; i++) {
    visit(i, 0);
    visit(i, nz - 1);
  }
  for (let j = 0; j < nz; j++) {
    visit(0, j);
    visit(nx - 1, j);
  }
  while (queue.length) {
    const at = queue.pop()!;
    const [i, j] = [at % nx, Math.floor(at / nx)];
    visit(i + 1, j);
    visit(i - 1, j);
    visit(i, j + 1);
    visit(i, j - 1);
  }
  // Only bays three squares across are cut: a square goes when some three by three block of open squares holds it.
  // Outside the board counts as open, so a bay may be a strip along the edge.
  const isOpen = (i: number, j: number) => i < 0 || j < 0 || i >= nx || j >= nz || open[j * nx + i] === 1;
  const core = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      let all = true;
      for (let dj = -1; dj <= 1 && all; dj++) for (let di = -1; di <= 1; di++) if (!isOpen(i + di, j + dj)) { all = false; break; }
      if (all) core[j * nx + i] = 1;
    }
  }
  const gone = new Uint8Array(nx * nz);
  let count = 0;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      if (!open[j * nx + i]) continue;
      let near = false;
      for (let dj = -1; dj <= 1 && !near; dj++) for (let di = -1; di <= 1; di++) {
        const [u, v] = [i + di, j + dj];
        if (u >= 0 && v >= 0 && u < nx && v < nz && core[v * nx + u]) { near = true; break; }
      }
      if (near) {
        gone[j * nx + i] = 1;
        count++;
      }
    }
  }
  if (count < nx * nz * CUT.worth) return null;

  // What is left, as rectangles: runs along x, joined with the same run in the row above.
  const rects: Rect[] = [];
  let above = new Map<string, Rect>();
  for (let j = 0; j < nz; j++) {
    const row = new Map<string, Rect>();
    let i = 0;
    while (i < nx) {
      if (gone[j * nx + i]) {
        i++;
        continue;
      }
      let end = i;
      while (end + 1 < nx && !gone[j * nx + end + 1]) end++;
      const key = `${i}:${end}`;
      const had = above.get(key);
      if (had) {
        had.z1 = -d / 2 + (j + 1) * gz;
        row.set(key, had);
      } else {
        const rect = { x0: -w / 2 + i * gx, z0: -d / 2 + j * gz, x1: -w / 2 + (end + 1) * gx, z1: -d / 2 + (j + 1) * gz };
        rects.push(rect);
        row.set(key, rect);
      }
      i = end + 1;
    }
    above = row;
  }
  return rects;
}

/** The outline of a set of rectangles that tile a region: every stretch of an edge that no other rectangle covers. */
export function outlineOf(rects: Rect[]): { x0: number; z0: number; x1: number; z1: number }[] {
  const out: Rect[] = [];
  const EPS = 1e-4;
  /** Take from [a, b] the parts covered by the given spans. */
  const uncovered = (a: number, b: number, spans: [number, number][]): [number, number][] => {
    let free: [number, number][] = [[a, b]];
    for (const [s, e] of spans) free = free.flatMap(([u, v]): [number, number][] => (e <= u + EPS || s >= v - EPS ? [[u, v]] : [[u, Math.min(v, s)], [Math.max(u, e), v]].filter(([p, q]) => q! - p! > EPS) as [number, number][]));
    return free;
  };
  for (const r of rects) {
    const touching = (z: number, side: "z0" | "z1") => rects.filter((o) => o !== r && Math.abs(o[side] - z) < EPS).map((o): [number, number] => [o.x0, o.x1]);
    for (const [u, v] of uncovered(r.x0, r.x1, touching(r.z0, "z1"))) out.push({ x0: u, z0: r.z0, x1: v, z1: r.z0 });
    for (const [u, v] of uncovered(r.x0, r.x1, touching(r.z1, "z0"))) out.push({ x0: u, z0: r.z1, x1: v, z1: r.z1 });
    const beside = (x: number, side: "x0" | "x1") => rects.filter((o) => o !== r && Math.abs(o[side] - x) < EPS).map((o): [number, number] => [o.z0, o.z1]);
    for (const [u, v] of uncovered(r.z0, r.z1, beside(r.x0, "x1"))) out.push({ x0: r.x0, z0: u, x1: r.x0, z1: v });
    for (const [u, v] of uncovered(r.z0, r.z1, beside(r.x1, "x0"))) out.push({ x0: r.x1, z0: u, x1: r.x1, z1: v });
  }
  return out;
}
