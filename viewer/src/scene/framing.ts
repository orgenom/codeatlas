/**
 * Where the camera goes to frame a box: the maths behind Fit, kept free of
 * Three.js so it can be tested and reused (the tuner page runs this file).
 *
 * The old Fit put a sphere round the scene and backed off until the sphere
 * fitted the height of the screen. A flat board is far smaller than its
 * sphere, so it filled about a quarter of the screen and sat low, and the
 * camera kept the layout's slanted viewing direction, so a long board ran
 * diagonally. Here the eight corners of the box are projected exactly, the
 * camera backs off until they fit the part of the screen nothing covers, and
 * the box is centred in that part.
 */

import { knobs } from "../knobs";

export type V3 = [number, number, number];

/** How Fit chooses its viewing direction and how tight it frames. */
export interface FitStyle {
  /**
   * Which way the camera faces, seen from above:
   *   layout  the layout's own direction (its `viewFrom`)
   *   square  straight on, so the edges of a board run across the screen
   *   long    straight on from the side that puts the box's long side across the screen
   */
  turn: "layout" | "square" | "long";
  /** Degrees above the floor, or null for the layout's own. 90 looks straight down. */
  tilt: number | null;
  /** Share of the free part of the screen left empty round the scene, on each side. */
  margin: number;
  /** Leave the screen edges that panels and bars cover out of the frame. */
  avoidCovers: boolean;
  /** Which page elements Fit keeps clear of: `bars` (top/bottom) or `all` (also corners and open tray). */
  covers?: "bars" | "all";
}

/** Pixels of the view covered on each side by bars and panels. */
export interface Covers {
  top: number;
  right: number;
  bottom: number;
  left: number;
  /**
   * Boxes standing in a corner (the mini-map), in pixels from the view's top left. Fit keeps the map clear
   * of one only when the map would otherwise run under it, so a wide strip of a board is not shrunk for a
   * corner it never reaches (scene/SceneView.ts `fitView`).
   */
  corners?: CornerBox[];
}

export interface CornerBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** Gone again in a moment (an open tray): Fit keeps clear of it, but no part is moved out of its way. */
  passing?: boolean;
}

type Side = "top" | "right" | "bottom" | "left";
interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/** The edge a box standing in a corner of `host` should count on: whichever takes less of the screen away. */
export function cornerSide(r: Rect, host: Rect): Side {
  const left = r.left + r.width / 2 < host.left + host.width / 2;
  const top = r.top + r.height / 2 < host.top + host.height / 2;
  const across = (left ? r.right - host.left : host.right - r.left) / host.width;
  const down = (top ? r.bottom - host.top : host.bottom - r.top) / host.height;
  return across <= down ? (left ? "left" : "right") : top ? "top" : "bottom";
}

/** Covers with a corner box counted on its cheaper edge, for a view `width` by `height`. */
export function withCorner(covers: Covers, corner: { left: number; top: number; right: number; bottom: number }, width: number, height: number): Covers {
  const host = { left: 0, top: 0, right: width, bottom: height, width, height };
  const side = cornerSide({ ...corner, width: corner.right - corner.left, height: corner.bottom - corner.top }, host);
  const out = { ...covers };
  if (side === "top") out.top = Math.max(out.top, corner.bottom);
  else if (side === "bottom") out.bottom = Math.max(out.bottom, height - corner.top);
  else if (side === "right") out.right = Math.max(out.right, width - corner.left);
  else out.left = Math.max(out.left, corner.right);
  return out;
}

/**
 * Whether the outline of some points on the screen (their convex hull: a box seen in perspective) runs under a
 * rectangle. Separating axes: they miss each other when some side of either shape has all of the other beyond it.
 */
export function hullHitsRect(points: { x: number; y: number }[], rect: { left: number; top: number; right: number; bottom: number }): boolean {
  if (!points.length) return false;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  if (Math.max(...xs) <= rect.left || Math.min(...xs) >= rect.right || Math.max(...ys) <= rect.top || Math.min(...ys) >= rect.bottom) return false;
  // The hull, so its sides can be tested (Andrew's monotone chain).
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: { x: number; y: number }[]) => {
    const out: { x: number; y: number }[] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2]!, out[out.length - 1]!, p) <= 0) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  const hull = [...half(sorted), ...half([...sorted].reverse())];
  const corners = [
    { x: rect.left, y: rect.top },
    { x: rect.right, y: rect.top },
    { x: rect.right, y: rect.bottom },
    { x: rect.left, y: rect.bottom },
  ];
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]!;
    const b = hull[(i + 1) % hull.length]!;
    // Counter-clockwise in these coordinates means the outside of side a→b is where cross < 0.
    if (corners.every((c) => cross(a, b, c) < 0)) return false;
  }
  return true;
}

export const NO_COVERS: Covers = { top: 0, right: 0, bottom: 0, left: 0 };

export const FIT_TILTS = { today: 50, steep: 65 };
/**
 * Fit's knobs (round 22), a tuner row each; the scene reads them on every Fit. `tilt` is degrees above
 * the floor: 50 is today's and stays the pick until the owner has seen `FIT_TILTS.steep` (65), which
 * fills more of a desktop screen and shrinks the far edge less. `covers`: which page elements Fit keeps
 * the map clear of: the `bars` (today: title, bottom bar, panels) or `all` (also the mini-map, an
 * embed's corner controls and an open tray). The board is never turned to fit the screen: a map that
 * turns per screen is not remembered.
 */
export const FIT_TODAY = { turn: "long" as FitStyle["turn"], tilt: 50, margin: 0.07, avoidCovers: true, covers: "bars" as "bars" | "all" };
export const FIT_PICKED: typeof FIT_TODAY = { turn: "layout", tilt: FIT_TILTS.today, margin: 0.03, avoidCovers: true, covers: "all" };
/** The knobs Fit reads: the picks, until a tuner changes them in place. */
export const FIT: typeof FIT_TODAY = { ...FIT_PICKED };
export const DEFAULT_FIT: FitStyle = FIT;
knobs.register("fit", FIT as unknown as Record<string, unknown>);

/** Steepest tilt the camera rigs accept (they stop just short of straight down). */
const STEEPEST = 88.8;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const along = (a: V3, b: V3, k: number): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];

/**
 * The unit vector from what is looked at towards the camera, for a style and a
 * box. `viewFrom` is the layout's own direction.
 */
export function fitDirection(style: FitStyle, viewFrom: V3, lo: V3, hi: V3): V3 {
  const len = Math.hypot(...viewFrom) || 1;
  const own = viewFrom.map((v) => v / len) as V3;
  const ownTilt = (Math.asin(Math.max(-1, Math.min(1, own[1]))) * 180) / Math.PI;
  const ownYaw = Math.atan2(own[0], own[2]);
  const yaw = style.turn === "layout" ? ownYaw : style.turn === "square" ? 0 : hi[2] - lo[2] > (hi[0] - lo[0]) * 1.05 ? Math.PI / 2 : 0;
  const tilt = (Math.min(STEEPEST, Math.max(5, style.tilt ?? ownTilt)) * Math.PI) / 180;
  return [Math.sin(yaw) * Math.cos(tilt), Math.sin(tilt), Math.cos(yaw) * Math.cos(tilt)];
}

export interface FrameRequest {
  lo: V3;
  hi: V3;
  /** From what is looked at towards the camera, unit length. */
  direction: V3;
  /** Vertical field of view in degrees. */
  fov: number;
  width: number;
  height: number;
  covers: Covers;
  margin: number;
  /**
   * The points to fit, when the things framed do not fill their box: a handful of parts strung across a map leave
   * the corners of the box empty, and fitting those would keep the camera back for nothing. The box without them.
   */
  points?: V3[];
}

/**
 * Camera position and target that put the box in the middle of the free part
 * of the screen, as large as the margin allows. A few rounds of "back off
 * until it fits, then slide it to the middle" settle it; perspective makes
 * the two depend on each other a little.
 */
export function frameBox(req: FrameRequest): { position: V3; target: V3; distance: number } {
  const { lo, hi, direction: d } = req;
  const corners: V3[] = req.points?.length ? req.points : [];
  if (!corners.length) for (const x of [lo[0], hi[0]]) for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) corners.push([x, y, z]);
  // The camera's right and up, as Three.js builds them for a camera looking along -d with +y up.
  let right: V3 = [d[2], 0, -d[0]];
  const rl = Math.hypot(...right);
  right = rl < 1e-6 ? [1, 0, 0] : (right.map((v) => v / rl) as V3);
  const up: V3 = [d[1] * right[2] - d[2] * right[1], d[2] * right[0] - d[0] * right[2], d[0] * right[1] - d[1] * right[0]];
  const tanY = Math.tan((req.fov * Math.PI) / 360);
  const tanX = tanY * (req.width / Math.max(1, req.height));

  // The free part of the screen in normalised device coordinates, less the margin.
  const W = Math.max(1, req.width);
  const H = Math.max(1, req.height);
  const c = req.covers;
  // Never let covers take more than 70% of either side: a tiny window still shows the map.
  const sx = Math.min(1, (0.7 * W) / Math.max(1, c.left + c.right));
  const sy = Math.min(1, (0.7 * H) / Math.max(1, c.top + c.bottom));
  let x0 = -1 + (2 * c.left * sx) / W;
  let x1 = 1 - (2 * c.right * sx) / W;
  let y0 = -1 + (2 * c.bottom * sy) / H;
  let y1 = 1 - (2 * c.top * sy) / H;
  const mx = (x1 - x0) * req.margin;
  const my = (y1 - y0) * req.margin;
  [x0, x1, y0, y1] = [x0 + mx, x1 - mx, y0 + my, y1 - my];
  const want: [number, number] = [(x0 + x1) / 2, (y0 + y1) / 2];

  let target: V3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const radius = Math.max(1, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2);

  /** Projected extent at a distance, or null when a corner is behind or too close to the camera. */
  const extent = (distance: number): [number, number, number, number] | null => {
    const eye = along(target, d, distance);
    let [a, b, e, f] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const p of corners) {
      const rel = sub(p, eye);
      const depth = -dot(rel, d);
      if (depth < radius * 0.05) return null;
      const x = dot(rel, right) / (depth * tanX);
      const y = dot(rel, up) / (depth * tanY);
      [a, b, e, f] = [Math.min(a, x), Math.max(b, x), Math.min(e, y), Math.max(f, y)];
    }
    return [a, b, e, f];
  };
  const fits = (distance: number) => {
    const box = extent(distance);
    return box !== null && box[1] - box[0] <= x1 - x0 && box[3] - box[2] <= y1 - y0;
  };
  const closest = () => {
    let [near, far] = [radius * 0.05, radius * 4];
    while (!fits(far)) far *= 2;
    for (let i = 0; i < 40; i++) {
      const mid = (near + far) / 2;
      if (fits(mid)) far = mid;
      else near = mid;
    }
    return far;
  };

  let distance = closest();
  for (let round = 0; round < 6; round++) {
    const box = extent(distance)!;
    const [cx, cy] = [(box[0] + box[1]) / 2, (box[2] + box[3]) / 2];
    // Slide the camera and target together in the screen plane; at the target's depth one unit of the screen is distance * tan.
    target = along(along(target, right, (cx - want[0]) * distance * tanX), up, (cy - want[1]) * distance * tanY);
    distance = closest();
  }
  return { position: along(target, d, distance), target, distance };
}

/**
 * The direction, turned as `req.direction` is, whose tilt between `from` and `to` degrees shows the floor largest
 * once the things are framed. Things strung across the width of the screen gain height when seen more steeply;
 * ones held back by the height push the camera away instead, and keep the lower tilt.
 */
export function fullest(req: FrameRequest, from: number, to: number): V3 {
  const yaw = Math.atan2(req.direction[0], req.direction[2]);
  let best = req.direction;
  let most = 0;
  for (let tilt = from; tilt <= Math.min(to, STEEPEST); tilt += 2) {
    const a = (tilt * Math.PI) / 180;
    const direction: V3 = [Math.sin(yaw) * Math.cos(a), Math.sin(a), Math.cos(yaw) * Math.cos(a)];
    const view = frameBox({ ...req, direction });
    // How large a patch of floor shows in the middle of the view: smaller from further away, flatter from lower down.
    const area = Math.sin(a) / (view.distance * view.distance);
    // A steeper view has to earn its turn: 1% more, or the map would tip over for nothing.
    if (area > most * 1.01) {
      most = area;
      best = direction;
    }
  }
  return best;
}

// -- going from one view to another -------------------------------------------------

/** A camera view: where it is and what it looks at. */
export interface View {
  position: V3;
  target: V3;
}

/** A trip between two views: how long it takes and where the camera is at a share of it (0 to 1). */
export interface Flight {
  seconds: number;
  at(k: number): View;
}

const lerp3 = (a: V3, b: V3, k: number): V3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const length3 = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const smooth = (k: number) => k * k * (3 - 2 * k);

/** Seconds of the old straight trip, and of a trip with no distance to cover. */
export const STRAIGHT_SECONDS = 0.8;

/** The old trip: a straight line in 0.8 s, whatever the distance. */
export function straightFlight(from: View, to: View): Flight {
  return {
    seconds: STRAIGHT_SECONDS,
    at: (k) => {
      const s = smooth(Math.min(1, Math.max(0, k)));
      return { position: lerp3(from.position, to.position, s), target: lerp3(from.target, to.target, s) };
    },
  };
}

/**
 * Up, across and down (camera study, pick 8B). The spot looked at runs along
 * the straight line between the two, and the width of the view follows van
 * Wijk and Nuij's path (the one d3.interpolateZoom uses), which climbs until
 * both ends are in sight when they are far apart and keeps the perceived speed
 * even. The viewing direction turns from the old one to the new one on the way.
 * The trip takes 0.5 to 1.6 s, longer the further it goes.
 */
export function arcFlight(from: View, to: View, fov: number, rho = Math.SQRT2): Flight {
  const W = 2 * Math.tan((fov * Math.PI) / 360);
  const d0 = Math.max(1e-6, length3(sub(from.position, from.target)));
  const d1 = Math.max(1e-6, length3(sub(to.position, to.target)));
  const dir0 = sub(from.position, from.target).map((v) => v / d0) as V3;
  const dir1 = sub(to.position, to.target).map((v) => v / d1) as V3;
  const w0 = d0 * W;
  const w1 = d1 * W;
  const rho2 = rho * rho;
  const rho4 = rho2 * rho2;
  const span = length3(sub(to.target, from.target));
  let S: number;
  let path: (s: number) => [u: number, w: number];
  if (span < 1e-6) {
    S = Math.log(w1 / w0) / rho;
    const sign = S;
    path = (t) => [t, w0 * Math.exp(rho * t * sign)];
    S = Math.abs(S);
  } else {
    const b0 = (w1 * w1 - w0 * w0 + rho4 * span * span) / (2 * w0 * rho2 * span);
    const b1 = (w1 * w1 - w0 * w0 - rho4 * span * span) / (2 * w1 * rho2 * span);
    const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0);
    const r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
    const total = (r1 - r0) / rho;
    S = total;
    path = (t) => {
      const s = t * total;
      return [(w0 / (rho2 * span)) * (Math.cosh(r0) * Math.tanh(rho * s + r0) - Math.sinh(r0)), (w0 * Math.cosh(r0)) / Math.cosh(rho * s + r0)];
    };
  }
  // Turn the viewing direction along the shorter arc between the two.
  const cos = Math.max(-1, Math.min(1, dot(dir0, dir1)));
  const angle = Math.acos(cos);
  const turn = (k: number): V3 => {
    if (angle < 1e-4) return dir1;
    const a = Math.sin((1 - k) * angle) / Math.sin(angle);
    const b = Math.sin(k * angle) / Math.sin(angle);
    const v: V3 = [dir0[0] * a + dir1[0] * b, dir0[1] * a + dir1[1] * b, dir0[2] * a + dir1[2] * b];
    const n = length3(v) || 1;
    return [v[0] / n, v[1] / n, v[2] / n];
  };
  return {
    seconds: Math.min(1.6, Math.max(0.5, 0.45 + S * 0.32)),
    at: (k) => {
      k = Math.min(1, Math.max(0, k));
      if (k >= 1) return { position: [...to.position], target: [...to.target] };
      const eased = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
      const [u, w] = path(eased);
      const target = lerp3(from.target, to.target, u);
      return { position: along(target, turn(smooth(k)), w / W), target };
    },
  };
}
