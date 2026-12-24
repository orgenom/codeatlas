// Keeping what is being read clear of the page's panels: the maths, free of Three.js like framing.ts.
//
// Fit frames the whole map in what the bars and panels leave free. This is for a reader who has moved in: a panel that
// opens over the part they picked slides the map just far enough to bring the part out from under it. The camera
// keeps its direction and its height, so nothing changes size.
import type { Covers, V3, View } from "./framing";

/** Room kept between the part and the edge of what is free, and above it for its name, in pixels. */
export const CLEAR = { edge: 24, name: 34 };

export interface ClearRequest {
  /** The box to keep in sight. */
  lo: V3;
  hi: V3;
  view: View;
  /** Vertical field of view in degrees. */
  fov: number;
  width: number;
  height: number;
  covers: Covers;
  /** The map lies on the floor: slide along it, not up and down. */
  ground: boolean;
}

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const along = (a: V3, b: V3, k: number): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const unit = (a: V3): V3 => {
  const n = Math.hypot(...a) || 1;
  return [a[0] / n, a[1] / n, a[2] / n];
};
const over = (a: Rect, b: Rect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/** What the bars and panels leave free. Never less than 30% of either side, so a tiny window still has a place to show the part. */
export function freeRect({ width: W, height: H, covers: c }: Pick<ClearRequest, "width" | "height" | "covers">): Rect {
  const sx = Math.min(1, (0.7 * W) / Math.max(1, c.left + c.right));
  const sy = Math.min(1, (0.7 * H) / Math.max(1, c.top + c.bottom));
  return { left: c.left * sx, right: W - c.right * sx, top: c.top * sy, bottom: H - c.bottom * sy };
}

/** How far to move [a, b] so it lies in [lo, hi]. Longer than that, it only has to fill it. */
function into(a: number, b: number, lo: number, hi: number): number {
  if (b - a <= hi - lo) return a < lo ? lo - a : b > hi ? hi - b : 0;
  return a > lo ? lo - a : b < hi ? hi - b : 0;
}

/** How far to move `r` across and down so it is free of every edge and corner box. */
function shift(r: Rect, free: Rect, corners: readonly Rect[], edge: number): [number, number] {
  let dx = into(r.left, r.right, free.left + edge, free.right - edge);
  let dy = into(r.top, r.bottom, free.top + edge, free.bottom - edge);
  for (const corner of corners) {
    const at = { left: r.left + dx, right: r.right + dx, top: r.top + dy, bottom: r.bottom + dy };
    if (!over(at, corner)) continue;
    // Out by the nearest side that keeps it in what is free.
    const ways: [number, number][] = [
      [corner.left - edge - at.right, 0],
      [corner.right + edge - at.left, 0],
      [0, corner.top - edge - at.bottom],
      [0, corner.bottom + edge - at.top],
    ];
    const open = ways.filter(([x, y]) => at.left + x >= free.left && at.right + x <= free.right && at.top + y >= free.top && at.bottom + y <= free.bottom);
    const [x, y] = open.sort((a, b) => Math.abs(a[0] + a[1]) - Math.abs(b[0] + b[1]))[0] ?? [0, 0];
    dx += x;
    dy += y;
  }
  return [dx, dy];
}

/** Where a box is on the page, with room above it for its name. Null when some of it is behind the camera. */
export function boxOnPage({ lo, hi, view, fov, width, height }: Omit<ClearRequest, "covers" | "ground">): Rect | null {
  const back = unit(sub(view.position, view.target));
  const right = Math.hypot(back[0], back[2]) < 1e-6 ? ([1, 0, 0] as V3) : unit([back[2], 0, -back[0]]);
  const up: V3 = [back[1] * right[2] - back[2] * right[1], back[2] * right[0] - back[0] * right[2], back[0] * right[1] - back[1] * right[0]];
  const perUnit = height / 2 / Math.tan((fov * Math.PI) / 360);
  const out: Rect = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const x of [lo[0], hi[0]]) for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) {
    const rel = sub([x, y, z], view.position);
    const depth = -dot(rel, back);
    if (depth <= 1e-3) return null;
    const px = width / 2 + (dot(rel, right) / depth) * perUnit;
    const py = height / 2 - (dot(rel, up) / depth) * perUnit;
    out.left = Math.min(out.left, px);
    out.right = Math.max(out.right, px);
    out.top = Math.min(out.top, py);
    out.bottom = Math.max(out.bottom, py);
  }
  out.top -= CLEAR.name;
  return out;
}

/** Whether the box is in sight and free of every bar, panel and corner box. Bigger than what is free, it has to fill it. */
export function isClear(req: ClearRequest): boolean {
  const r = boxOnPage(req);
  if (!r) return false;
  const [dx, dy] = shift(r, freeRect(req), req.covers.corners ?? [], 0);
  return Math.abs(dx) < 1 && Math.abs(dy) < 1;
}

/** Whether any of the box is where the reader can see it. */
export function inSight(req: ClearRequest): boolean {
  const r = boxOnPage(req);
  return r !== null && over(r, freeRect(req));
}

/**
 * The nearest view that has the box clear, looking the same way from the same height. Null when it is clear already,
 * and when it is behind the camera, where sliding would not find it.
 */
export function slideClear(req: ClearRequest): View | null {
  if (isClear(req)) return null;
  const { fov, height, covers } = req;
  const free = freeRect(req);
  let view = req.view;
  const back = unit(sub(view.position, view.target));
  const right = Math.hypot(back[0], back[2]) < 1e-6 ? ([1, 0, 0] as V3) : unit([back[2], 0, -back[0]]);
  const up: V3 = [back[1] * right[2] - back[2] * right[1], back[2] * right[0] - back[0] * right[2], back[0] * right[1] - back[1] * right[0]];
  // Along the floor, unless the camera is so low that the floor hardly moves up the screen.
  const ahead: V3 = req.ground && back[1] > 0.3 ? unit([up[0], 0, up[2]]) : up;
  const perUnit = height / 2 / Math.tan((fov * Math.PI) / 360);
  const centre: V3 = [(req.lo[0] + req.hi[0]) / 2, (req.lo[1] + req.hi[1]) / 2, (req.lo[2] + req.hi[2]) / 2];
  // Moving along the floor changes the distance, so it settles in a few rounds.
  for (let round = 0; round < 8; round++) {
    const r = boxOnPage({ ...req, view });
    if (!r) return null;
    const [dx, dy] = shift(r, free, covers.corners ?? [], CLEAR.edge);
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) break;
    const rel = sub(centre, view.position);
    const depth = Math.max(0.1, -dot(rel, back));
    // Pixels a step of one along `ahead` moves the middle of the box down the page.
    const drop = (perUnit * (dot(ahead, up) + (dot(rel, up) / depth) * dot(ahead, back))) / depth;
    const [x, y] = [(-dx * depth) / perUnit, drop > 1e-6 ? dy / drop : 0];
    const slide = (p: V3) => along(along(p, right, x), ahead, y);
    view = { position: slide(view.position), target: slide(view.target) };
  }
  return view;
}

/** Whether two readings of the page leave the same room, give or take a few pixels: a title that wraps differently is not worth a camera trip. */
export function sameCovers(a: Covers, b: Covers, slack = 12): boolean {
  const near = (x: number, y: number) => Math.abs(x - y) <= slack;
  const [p, q] = [a.corners ?? [], b.corners ?? []];
  return (
    near(a.top, b.top) && near(a.right, b.right) && near(a.bottom, b.bottom) && near(a.left, b.left) &&
    p.length === q.length && p.every((c, i) => near(c.left, q[i]!.left) && near(c.top, q[i]!.top) && near(c.right, q[i]!.right) && near(c.bottom, q[i]!.bottom))
  );
}
