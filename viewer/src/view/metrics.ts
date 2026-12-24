// Headless comprehension proxy metrics (Round 22 Phase I, report 08 §4c).
// Evaluates composed Frames directly in Node without launching a browser.
import type { World } from "../atlas/world";
import { FIT, NO_COVERS, fitDirection, frameBox, type V3 } from "../scene/framing";
import { judgePrint } from "../scene/legible";
import { compose, type Frame } from "./compose";
import { partPx, showsVariant } from "./families";
import { FIRST, headerLine } from "./firstView";
import { initialState } from "./state";
import { defaultOpen } from "./visible";

function segmentsIntersect2D(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number,
): boolean {
  const cross = (ux: number, uz: number, vx: number, vz: number) => ux * vz - uz * vx;
  const abx = bx - ax;
  const abz = bz - az;
  const cdx = dx - cx;
  const cdz = dz - cz;
  const denom = cross(abx, abz, cdx, cdz);
  if (Math.abs(denom) < 1e-7) return false;
  const acx = cx - ax;
  const acz = cz - az;
  const t = cross(acx, acz, cdx, cdz) / denom;
  const u = cross(acx, acz, abx, abz) / denom;
  return t > 0.02 && t < 0.98 && u > 0.02 && u < 0.98;
}

export interface ComprehensionReport {
  strategy: "circuit" | "factory";
  regions: number;
  visibleNodes: number;
  visibleEdges: number;
  forwardShare: number;
  crossingsPerLink: number;
  medianBends: number;
  p90Bends: number;
  /**
   * M13: the shapes drawn at Fit, by name, counting parts at least 8 px on screen there. Every variant, role part
   * and hero that is not stood in for by its family (view/families.ts) adds one, so this can exceed six.
   */
  fitShapes: Map<string, number>;
  distinctDistrictHues: number;
  hasTitle: boolean;
  labelNoiseCount: number;
  aspect: number;
  layoutHash: string;
  grammar: {
    entryLeftShare: number;
    /** Of the people alone. They come from outside every area, so no area can take one to the right. */
    peopleLeftShare: number;
    externalRightShare: number;
    storePlacedShare: number;
  };
  silhouette: Uint8Array;
}

/** 32x20 top-down XZ occupancy bitmap across the composed frame. */
export function frameSilhouette(frame: Frame, cols = 32, rows = 20): Uint8Array {
  const grid = new Uint8Array(cols * rows);
  const boxes = [
    ...frame.nodes.map((n) => ({ c: n.center, s: n.size })),
    ...frame.enclosures.filter((e) => e.look.shape !== "chassis" && e.look.shape !== "yard").map((e) => ({ c: e.center, s: e.size })),
  ];
  if (!boxes.length) return grid;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const b of boxes) {
    minX = Math.min(minX, b.c[0] - b.s[0] / 2);
    maxX = Math.max(maxX, b.c[0] + b.s[0] / 2);
    minZ = Math.min(minZ, b.c[2] - b.s[2] / 2);
    maxZ = Math.max(maxZ, b.c[2] + b.s[2] / 2);
  }
  const spanX = Math.max(1e-4, maxX - minX);
  const spanZ = Math.max(1e-4, maxZ - minZ);
  for (const b of boxes) {
    const x0 = Math.max(0, Math.floor(((b.c[0] - b.s[0] / 2 - minX) / spanX) * (cols - 1)));
    const x1 = Math.min(cols - 1, Math.floor(((b.c[0] + b.s[0] / 2 - minX) / spanX) * (cols - 1)));
    const z0 = Math.max(0, Math.floor(((b.c[2] - b.s[2] / 2 - minZ) / spanZ) * (rows - 1)));
    const z1 = Math.min(rows - 1, Math.floor(((b.c[2] + b.s[2] / 2 - minZ) / spanZ) * (rows - 1)));
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) grid[z * cols + x] = 1;
    }
  }
  return grid;
}

/** Intersection-over-union between two occupancy bitmaps of equal length. */
export function silhouetteIoU(a: Uint8Array, b: Uint8Array): number {
  let inter = 0;
  let union = 0;
  for (let i = 0; i < a.length && i < b.length; i++) {
    const va = a[i]! > 0;
    const vb = b[i]! > 0;
    if (va && vb) inter++;
    if (va || vb) union++;
  }
  return union === 0 ? 1 : inter / union;
}

function makeProjector(pos: V3, target: V3, fov: number, width: number, height: number) {
  const f = [target[0] - pos[0], target[1] - pos[1], target[2] - pos[2]];
  const fl = Math.hypot(f[0]!, f[1]!, f[2]!) || 1;
  const fwd = [f[0]! / fl, f[1]! / fl, f[2]! / fl];
  const rRaw = [-fwd[2]!, 0, fwd[0]!];
  const rl = Math.hypot(rRaw[0]!, rRaw[1]!, rRaw[2]!) || 1;
  const right = [rRaw[0]! / rl, 0, rRaw[2]! / rl];
  const up = [
    right[1]! * fwd[2]! - right[2]! * fwd[1]!,
    right[2]! * fwd[0]! - right[0]! * fwd[2]!,
    right[0]! * fwd[1]! - right[1]! * fwd[0]!,
  ];
  const tanY = Math.tan((fov * Math.PI) / 360);
  const tanX = tanY * (width / Math.max(1, height));
  return (p: [number, number, number]) => {
    const vx = p[0] - pos[0];
    const vy = p[1] - pos[1];
    const vz = p[2] - pos[2];
    const zCam = vx * fwd[0]! + vy * fwd[1]! + vz * fwd[2]!;
    if (zCam <= 0.05) return { x: 0, y: 0, ok: false };
    const xCam = vx * right[0]! + vy * right[1]! + vz * right[2]!;
    const yCam = vx * up[0]! + vy * up[1]! + vz * up[2]!;
    return {
      x: ((xCam / (zCam * tanX) + 1) * 0.5) * width,
      y: ((1 - yCam / (zCam * tanY)) * 0.5) * height,
      ok: true,
    };
  };
}

/** Compose at default Fit open depth and evaluate headless proxy metrics (M1–M19). */
export function evaluateComprehension(
  world: World,
  strategy: "circuit" | "factory",
  options: { viewport?: { width: number; height: number } } = {},
): ComprehensionReport {
  const vw = options.viewport?.width ?? 1920;
  const vh = options.viewport?.height ?? 1080;
  const frame = compose(world, initialState({ open: defaultOpen(world), strategy }), { seed: 7, pinned: new Map() });
  const regions = frame.enclosures.filter((e) => e.look.shape !== "chassis" && e.look.shape !== "yard");

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const item of [...frame.nodes, ...frame.enclosures]) {
    minX = Math.min(minX, item.center[0] - item.size[0] / 2);
    maxX = Math.max(maxX, item.center[0] + item.size[0] / 2);
    minY = Math.min(minY, item.center[1] - item.size[1] / 2);
    maxY = Math.max(maxY, item.center[1] + item.size[1] / 2);
    minZ = Math.min(minZ, item.center[2] - item.size[2] / 2);
    maxZ = Math.max(maxZ, item.center[2] + item.size[2] / 2);
  }
  if (!Number.isFinite(minX)) [minX, minY, minZ, maxX, maxY, maxZ] = [-1, -1, -1, 1, 1, 1];
  const aspect = +((maxX - minX) / Math.max(1e-4, maxZ - minZ)).toFixed(3);


  const NEUTRAL_DISTRICT_TONES = new Set(["#6a7386", "#5d6676", "#1d2026", "#4a4f5a", "#2b4a58", "#4f7b8a"]);
  const distinctDistrictHues = new Set(
    regions
      .filter((e) => e.look.shape === "zone" || e.look.shape === "bay" || e.look.shape === "package")
      .map((e) => (typeof e.look.params.color === "string" ? e.look.params.color.toLowerCase() : ""))
      .filter((c) => c && !NEUTRAL_DISTRICT_TONES.has(c)),
  ).size;

  // M2 forward share + M3 crossings + M5 bends
  const nodePos = new Map(frame.nodes.map((n) => [n.id, n.center]));
  const encPos = new Map(frame.enclosures.map((e) => [e.id, e.center]));
  const centerOf = (id: string) => nodePos.get(id) ?? encPos.get(id);
  let fwdCount = 0;
  let totalDirected = 0;
  const bends: number[] = [];
  const routes: [number, number, number, number][][] = [];
  for (const edge of frame.edges) {
    const pts = edge.path && edge.path.length >= 2 ? edge.path : (() => {
      const a = centerOf(edge.a);
      const b = centerOf(edge.b);
      return a && b ? [a, b] : [];
    })();
    if (pts.length >= 2) {
      totalDirected++;
      if (pts[pts.length - 1]![0] >= pts[0]![0] - 1e-4) fwdCount++;
      bends.push(Math.max(0, pts.length - 2));
      const segs: [number, number, number, number][] = [];
      for (let i = 0; i < pts.length - 1; i++) segs.push([pts[i]![0], pts[i]![2], pts[i + 1]![0], pts[i + 1]![2]]);
      routes.push(segs);
    }
  }
  bends.sort((a, b) => a - b);
  let crossings = 0;
  for (let i = 0; i < routes.length; i++) {
    for (let j = i + 1; j < routes.length; j++) {
      let hit = false;
      for (const s1 of routes[i]!) {
        for (const s2 of routes[j]!) {
          if (segmentsIntersect2D(s1[0], s1[1], s1[2], s1[3], s2[0], s2[1], s2[2], s2[3])) {
            hit = true;
            break;
          }
        }
        if (hit) break;
      }
      if (hit) crossings++;
    }
  }

  // M7 spatial grammar
  const spanX = Math.max(1e-4, maxX - minX);
  const midX = (minX + maxX) / 2;
  let entryTotal = 0;
  let entryLeft = 0;
  let people = 0;
  let peopleLeft = 0;
  let extTotal = 0;
  let extRight = 0;
  let storeTotal = 0;
  let storePlaced = 0;
  for (const n of frame.nodes) {
    const raw = world.entities.get(n.id)?.raw;
    if (!raw) continue;
    const isEntry = raw.kind === "interface" || raw.kind === "actor" || (raw.tags ?? []).includes("entry-point");
    if (isEntry) {
      entryTotal++;
      const left = n.center[0] <= midX + spanX * 0.1;
      if (left) entryLeft++;
      if (raw.kind === "actor") {
        people++;
        if (left) peopleLeft++;
      }
    }
    if (raw.kind === "external_service") {
      extTotal++;
      if (n.center[0] >= midX - spanX * 0.1) extRight++;
    }
    if (raw.kind === "datastore") {
      storeTotal++;
      if (n.look.params.mount === "store" || n.center[2] >= minZ + (maxZ - minZ) * 0.35) storePlaced++;
    }
  }

  // M8 Fit label noise band check via framing + judgePrint
  const lo: V3 = [minX, minY, minZ];
  const hi: V3 = [maxX, maxY, maxZ];
  const fitDir = fitDirection(FIT, frame.viewFrom, lo, hi);
  const fitCam = frameBox({ lo, hi, direction: fitDir, fov: 42, width: vw, height: vh, covers: NO_COVERS, margin: FIT.margin });
  const project = makeProjector(fitCam.position, fitCam.target, 42, vw, vh);

  // M13 what is drawn at Fit: each part as the scene would draw it from the Fit camera (scene/SceneView.ts `variantShows`).
  const fitShapes = new Map<string, number>();
  for (const node of frame.nodes) {
    const d = Math.hypot(node.center[0] - fitCam.position[0], node.center[1] - fitCam.position[1], node.center[2] - fitCam.position[2]);
    const px = partPx(node.size, d, 42, vh);
    if (px < 8) continue;
    const shape = node.far && !showsVariant(d, d, px) ? node.far.shape : node.look.shape;
    fitShapes.set(shape, (fitShapes.get(shape) ?? 0) + 1);
  }
  let labelNoiseCount = 0;
  for (const r of regions) {
    const at: [number, number, number] = [r.center[0], r.center[1] - r.size[1] / 2 + 0.05, r.center[2] - r.size[2] / 2 + 0.2];
    const res = judgePrint({ key: `sign:${r.id}`, at, height: 0.32, names: "title" as const, room: r.size[2] * 0.4 }, project, project, FIRST);
    if (res && res.px > 3 && res.px < 12) labelNoiseCount++;
  }

  // M17 determinism hash
  const sortedPos = [...frame.nodes]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((n) => `${n.id}@${n.center.map((v) => v.toFixed(2)).join(",")}`)
    .join("|");

  const meta = world.docs[0]?.atlas.meta;
  const header = headerLine(meta?.title ?? world.roots[0] ?? "System", meta?.description);

  return {
    strategy,
    regions: regions.length,
    visibleNodes: frame.nodes.length,
    visibleEdges: frame.edges.length,
    forwardShare: totalDirected ? fwdCount / totalDirected : 1,
    crossingsPerLink: totalDirected ? crossings / totalDirected : 0,
    medianBends: bends.length ? bends[Math.floor(bends.length / 2)]! : 0,
    p90Bends: bends.length ? bends[Math.floor(bends.length * 0.9)]! : 0,
    fitShapes,
    distinctDistrictHues,
    hasTitle: header.title.length > 0,
    labelNoiseCount,
    aspect,
    layoutHash: sortedPos,
    grammar: {
      entryLeftShare: entryTotal ? entryLeft / entryTotal : 1,
      peopleLeftShare: people ? peopleLeft / people : 1,
      externalRightShare: extTotal ? extRight / extTotal : 1,
      storePlacedShare: storeTotal ? storePlaced / storeTotal : 1,
    },
    silhouette: frameSilhouette(frame),
  };
}
