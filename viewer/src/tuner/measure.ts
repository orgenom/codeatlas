// The live numbers under the stage, worked out from the frame's own data and camera, never read back from the
// graphics card. They are estimates, measured the way the round 22 first-glance audit measured them:
//
//   parts on screen   parts whose box is at least partly in the frame
//   names ≥ 12 px     printed names and floating name pins in view whose letters are 12 CSS px or more
//   map share         the share of the frame the map's outline covers (its boxes' bounding area, so a little high)
//   backward links    the share of routed links whose far end stands left of where they start

// The parts of the frame (`codeatlas.debug()` in app.ts) these numbers read, typed loosely: a capture script
// reaches them in another window, so its objects are not this module's classes.
export interface Matrix {
  elements: ArrayLike<number>;
}

export interface FrameCamera {
  fov: number;
  projectionMatrix: Matrix;
  matrixWorldInverse: Matrix;
  updateMatrixWorld(): void;
}

export interface FrameNodeLike {
  id: string;
  name: string;
  look: { shape: string; params: Record<string, unknown> };
  center: [number, number, number];
  size: [number, number, number];
  glass: boolean;
}

export interface FrameLike {
  nodes: FrameNodeLike[];
  enclosures: (FrameNodeLike & { key: string; type: string; depth?: number })[];
  edges: { key: string; a: string; b: string; path: [number, number, number][] | null }[];
  extras: { kind: string; key: string; [k: string]: unknown }[];
}

type V3 = [number, number, number];

export interface Projector {
  width: number;
  height: number;
  /** Screen position in CSS px, or null behind the camera. */
  at(point: V3): { x: number; y: number } | null;
}

export function projector(camera: FrameCamera, width: number, height: number): Projector {
  camera.updateMatrixWorld();
  const v = camera.matrixWorldInverse.elements;
  const p = camera.projectionMatrix.elements;
  const mul = (m: ArrayLike<number>, x: number, y: number, z: number, w: number): [number, number, number, number] => [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]! * w,
    m[1]! * x + m[5]! * y + m[9]! * z + m[13]! * w,
    m[2]! * x + m[6]! * y + m[10]! * z + m[14]! * w,
    m[3]! * x + m[7]! * y + m[11]! * z + m[15]! * w,
  ];
  return {
    width,
    height,
    at([x, y, z]) {
      const eye = mul(v, x, y, z, 1);
      const clip = mul(p, eye[0], eye[1], eye[2], eye[3]);
      if (clip[3] <= 1e-6) return null;
      return { x: ((clip[0] / clip[3]) * 0.5 + 0.5) * width, y: ((-clip[1] / clip[3]) * 0.5 + 0.5) * height };
    },
  };
}

/** Pixels one map unit spans at a point, across the screen: what a part "as seen at Fit" is sized by. */
export function pixelsPerUnit(view: Projector, at: V3): number {
  const a = view.at(at);
  const b = view.at([at[0] + 1, at[1], at[2]]);
  const c = view.at([at[0], at[1], at[2] + 1]);
  if (!a || !b || !c) return 0;
  return Math.max(Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(c.x - a.x, c.y - a.y));
}

function box(view: Projector, center: V3, size: V3): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const dx of [-0.5, 0.5])
    for (const dy of [-0.5, 0.5])
      for (const dz of [-0.5, 0.5]) {
        const s = view.at([center[0] + dx * size[0], center[1] + dy * size[1], center[2] + dz * size[2]]);
        if (!s) return null;
        x0 = Math.min(x0, s.x);
        y0 = Math.min(y0, s.y);
        x1 = Math.max(x1, s.x);
        y1 = Math.max(y1, s.y);
      }
  return { x0, y0, x1, y1 };
}

export interface Glance {
  parts: number;
  names: { readable: number; all: number };
  mapShare: number;
  backward: { count: number; of: number };
}

/** A printed name's letter height on screen. Prints are sized by their line height; a letter is about 32/44 of it. */
function printPx(view: Projector, print: Record<string, unknown>): number | null {
  const at = print.at as V3 | undefined;
  const height = Number(print.height ?? 0);
  if (!at || !height) return null;
  const a = print.turned ? view.at([at[0] - height / 2, at[1], at[2]]) : view.at([at[0], at[1], at[2] - height / 2]);
  const b = print.turned ? view.at([at[0] + height / 2, at[1], at[2]]) : view.at([at[0], at[1], at[2] + height / 2]);
  if (!a || !b) return null;
  return (Math.hypot(a.x - b.x, a.y - b.y) * 32) / 44;
}

const inside = (view: Projector, p: { x: number; y: number } | null) => !!p && p.x >= 0 && p.x <= view.width && p.y >= 0 && p.y <= view.height;

/**
 * The numbers for one view. `pins` are the font sizes of the floating name pins on show (DOM elements over the
 * canvas, read by the caller).
 */
export function glance(frame: FrameLike, view: Projector, pins: number[]): Glance {
  let parts = 0;
  // The map's share: a coarse grid over the frame, marking cells under any part's or area's box.
  const cell = 8;
  const cols = Math.max(1, Math.ceil(view.width / cell));
  const rows = Math.max(1, Math.ceil(view.height / cell));
  const covered = new Uint8Array(cols * rows);
  const mark = (b: { x0: number; y0: number; x1: number; y1: number }) => {
    const gx0 = Math.max(0, Math.floor(b.x0 / cell));
    const gx1 = Math.min(cols - 1, Math.floor(b.x1 / cell));
    const gy0 = Math.max(0, Math.floor(b.y0 / cell));
    const gy1 = Math.min(rows - 1, Math.floor(b.y1 / cell));
    for (let y = gy0; y <= gy1; y++) for (let x = gx0; x <= gx1; x++) covered[y * cols + x] = 1;
  };
  for (const node of frame.nodes) {
    const b = box(view, node.center, node.size);
    if (!b) continue;
    if (b.x1 > 0 && b.x0 < view.width && b.y1 > 0 && b.y0 < view.height) parts++;
    mark(b);
  }
  for (const e of frame.enclosures) {
    const b = box(view, e.center, e.size);
    if (b) mark(b);
  }
  let filled = 0;
  for (const c of covered) filled += c;

  let readable = 0;
  let all = 0;
  for (const extra of frame.extras) {
    if (extra.kind !== "print" || !extra.text) continue;
    // Detail lines and table names are not names.
    if (/:(d|facts|t\d+)$/.test(extra.key)) continue;
    if (!inside(view, view.at(extra.at as V3))) continue;
    const px = printPx(view, extra);
    if (px == null) continue;
    all++;
    if (px >= 12) readable++;
  }
  for (const size of pins) {
    all++;
    if (size >= 12) readable++;
  }

  let count = 0;
  let of = 0;
  for (const edge of frame.edges) {
    const path = edge.path;
    if (!path || path.length < 2) continue;
    of++;
    if (path[path.length - 1]![0] < path[0]![0] - 0.5) count++;
  }
  return { parts, names: { readable, all }, mapShare: filled / covered.length, backward: { count, of } };
}

/** Font sizes of the name pins the frame shows: visible, not crowded out, inside the frame. */
export function pinSizes(doc: Document | null, width: number, height: number): number[] {
  if (!doc) return [];
  const out: number[] = [];
  for (const el of doc.querySelectorAll<HTMLElement>(".pin")) {
    if (el.classList.contains("is-crowded") || el.classList.contains("pin-marker")) continue;
    const style = doc.defaultView?.getComputedStyle(el);
    if (!style || style.display === "none" || style.visibility === "hidden" || Number(style.opacity) < 0.05) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.right < 0 || r.bottom < 0 || r.left > width || r.top > height) continue;
    out.push(parseFloat(style.fontSize) || 0);
  }
  return out;
}
