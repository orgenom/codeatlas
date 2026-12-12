// Where a routed link passes through the wall of an open container or a
// boundary drawn on the floor. An arc marks each such place with a portal, so
// the crossing itself is the thing you see, not the link's length.
//
// Plain geometry on the floor plan (x and z), so it can be tested without a
// browser. Only walls the link actually passes through count: a belt that runs
// along a wall, or starts and ends inside the same box, crosses nothing.
import type { Vec3 } from "../layout/types";

export interface Wall {
  center: Vec3;
  size: Vec3;
  color: string;
}

export interface FloorCrossing {
  at: Vec3;
  color: string;
}

/** Two crossings closer than this are one doorway (nested boxes sharing a wall line). */
const SAME_DOOR = 0.25;
/** The most portals one link gets, so a long belt across a crowded floor stays calm. */
const MOST = 6;

export function crossings(path: Vec3[], walls: Wall[]): FloorCrossing[] {
  const found: (FloorCrossing & { s: number })[] = [];
  let travelled = 0;
  for (let i = 1; i < path.length; i++) {
    const [p, q] = [path[i - 1]!, path[i]!];
    const length = Math.hypot(q[0] - p[0], q[2] - p[2]);
    if (length < 1e-6) continue;
    for (const wall of walls) {
      const [cx, , cz] = wall.center;
      const [hx, , hz] = [wall.size[0] / 2, 0, wall.size[2] / 2];
      // Each wall line of the box: crossing it within the other side's extent is a crossing.
      for (const [axis, value, lo, hi] of [
        [0, cx - hx, cz - hz, cz + hz],
        [0, cx + hx, cz - hz, cz + hz],
        [2, cz - hz, cx - hx, cx + hx],
        [2, cz + hz, cx - hx, cx + hx],
      ] as const) {
        const other = axis === 0 ? 2 : 0;
        const [a, b] = [p[axis] - value, q[axis] - value];
        if (a * b >= 0) continue; // Both on one side, or running along the wall.
        const t = a / (a - b);
        const w = p[other] + (q[other] - p[other]) * t;
        if (w < lo || w > hi) continue;
        found.push({
          at: [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t],
          color: wall.color,
          s: travelled + t * length,
        });
      }
    }
    travelled += length;
  }
  found.sort((x, y) => x.s - y.s);
  const out: FloorCrossing[] = [];
  let last = -Infinity;
  for (const c of found) {
    if (c.s - last < SAME_DOOR) continue;
    last = c.s;
    out.push({ at: c.at, color: c.color });
  }
  return out.slice(0, MOST);
}
