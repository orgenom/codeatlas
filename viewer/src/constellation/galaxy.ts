// The galaxy: where everything sits in the Constellation layout.
//
//   the frame      the lone root (and any lone container under it) is the galaxy itself
//   top areas      star clusters on spiral arms; the busiest at the core, the
//                  areas it talks to most next along the arms
//   inside an area its parts are packed flat, each next one where it touches what
//                  is already placed, as close as it can get to what it links to
//   depth          each cluster is a round lens: parts stand above and below its
//                  middle, most at the centre. The core is rounder (the bulge) and
//                  the disc is warped, so it reads as a galaxy from any angle.
//
// Pure data, like every layout: it takes the same input as the others and
// returns a box per visible thing. Things a person dragged stay where they put them.
import { hash } from "../layout/random";
import type { Affinity, LayoutInput, LayoutNode, Placed, Placement, Vec3 } from "../layout/types";
import { SKY } from "./knobs";

/** What the galaxy's own drawing needs to know about the arms it laid out (read back in `fit`). */
export interface Arms {
  /** The frame the arms belong to, or "" when the tops are roots. */
  frame: string;
  count: number;
  /** Radius of the core cluster, and of the whole disc. */
  core: number;
  radius: number;
  /** Where the core sits, relative to the frame's box centre. */
  center: Vec3;
  /** How far the disc warps at its rim (0 when flat). */
  warp: number;
  wind: number;
}

const arms = new Map<string, Arms>();
/** The arms last laid out round this frame, for the galaxy's own drawing (read in the strategy's `fit`). */
export const armsOf = (frame: string): Arms | undefined => arms.get(frame);

interface Measured {
  node: LayoutNode;
  /** Radius of the circle it needs on the disc. */
  r: number;
  children: Measured[];
  /** Children's places on the disc, relative to this one's centre. */
  disc: Map<string, [number, number]>;
}

const key = (a: string, b: string) => (a < b ? `${a}\n${b}` : `${b}\n${a}`);

function weights(links: readonly Affinity[]): Map<string, number> {
  const w = new Map<string, number>();
  for (const l of links) w.set(key(l.a, l.b), (w.get(key(l.a, l.b)) ?? 0) + l.weight);
  return w;
}

/** Each item's links to the others in `ids`, from the weights by pair. */
function neighbours(ids: string[], w: Map<string, number>): Map<string, Map<string, number>> {
  const adj = new Map(ids.map((id) => [id, new Map<string, number>()]));
  for (const [k, weight] of w) {
    const cut = k.indexOf("\n");
    const [a, b] = [k.slice(0, cut), k.slice(cut + 1)];
    const [na, nb] = [adj.get(a), adj.get(b)];
    if (!na || !nb || a === b) continue;
    na.set(b, (na.get(b) ?? 0) + weight);
    nb.set(a, (nb.get(a) ?? 0) + weight);
  }
  return adj;
}

/**
 * Items in the order to place them: each next one the most linked to those
 * already placed. Kept by running sums over each item's own links, so a
 * container of thousands is ordered in a blink.
 */
export function chainOrder(ids: string[], w: Map<string, number>): string[] {
  if (!ids.length) return [];
  const adj = neighbours(ids, w);
  const total = new Map(ids.map((a) => [a, [...adj.get(a)!.values()].reduce((s, x) => s + x, 0)]));
  const toPlaced = new Map(ids.map((a) => [a, 0]));
  const left = new Set(ids);
  const out: string[] = [];
  const place = (id: string) => {
    out.push(id);
    left.delete(id);
    for (const [b, x] of adj.get(id)!) if (left.has(b)) toPlaced.set(b, toPlaced.get(b)! + x);
  };
  let first = ids[0]!;
  for (const a of ids) if (total.get(a)! > total.get(first)!) first = a;
  place(first);
  while (left.size) {
    let pick = "";
    let best = -1;
    for (const a of left) {
      const score = toPlaced.get(a)! * 1000 + total.get(a)!;
      if (score > best) [best, pick] = [score, a];
    }
    place(pick);
  }
  return out;
}

/**
 * Circles on a plane. Each next one goes where it touches what is already
 * placed, as close as it can to what it links to and to the middle. Over
 * PACK_MOST items, square cells filled from the middle out in link order are used
 * instead: round as a whole, no two boxes overlapping, and quick.
 */
/** Above this many, packing by touch costs too much (it is about n³); cells take over. */
const PACK_MOST = 60;

export function pack(ids: string[], R: Map<string, number>, w: Map<string, number>, gap: number): { at: Map<string, [number, number]>; radius: number } {
  const order = chainOrder(ids, w);
  const adj = neighbours(ids, w);
  const at = new Map<string, [number, number]>();
  if (order.length > PACK_MOST) {
    // Square cells filled from the middle out, nearest first: round as a whole, and no two boxes overlap.
    const cell = Math.max(...order.map((i) => R.get(i)!)) * 2 + gap;
    const side = Math.ceil(Math.sqrt(order.length * 1.35)) | 1;
    const half = (side - 1) / 2;
    const cells: [number, number][] = [];
    for (let a = 0; a < side; a++) for (let b = 0; b < side; b++) cells.push([a - half, b - half]);
    cells.sort((p, q) => Math.hypot(...p) - Math.hypot(...q) || p[0] - q[0] || p[1] - q[1]);
    order.forEach((i, k) => at.set(i, [cells[k]![0] * cell, cells[k]![1] * cell]));
  } else {
    const placed: string[] = [];
    for (const i of order) {
      const r = R.get(i)!;
      if (!placed.length) {
        at.set(i, [0, 0]);
        placed.push(i);
        continue;
      }
      let best: [number, number] | null = null;
      let score = Infinity;
      const turn = hash(i) / 4294967296;
      // Places touching what it links to most, or what was placed last: enough to find a good spot, few enough to stay quick.
      const linked = [...adj.get(i)!].filter(([q]) => at.has(q)).sort((p, q) => q[1] - p[1]).slice(0, 8).map(([q]) => q);
      const anchors = new Set([...linked, ...placed.slice(-12)]);
      for (const j of anchors) {
        const [x0, z0] = at.get(j)!;
        const d = R.get(j)! + r + gap;
        for (let k = 0; k < 16; k++) {
          const a = (k / 16) * Math.PI * 2 + turn * 0.3;
          const x = x0 + Math.cos(a) * d;
          const z = z0 + Math.sin(a) * d;
          let free = true;
          for (const q of placed) {
            const [qx, qz] = at.get(q)!;
            // Apart on x or on z, not only round each other: their boxes must not overlap either.
            const m = R.get(q)! + r + gap * 0.98;
            if (Math.abs(qx - x) < m && Math.abs(qz - z) < m) {
              free = false;
              break;
            }
          }
          if (!free) continue;
          let s = 0.35 * Math.hypot(x, z);
          for (const [q, ww] of adj.get(i)!) {
            const there = at.get(q);
            if (there) s += ww * Math.hypot(there[0] - x, there[1] - z);
          }
          if (s < score) [score, best] = [s, [x, z]];
        }
      }
      if (!best) {
        let far = 0;
        for (const q of placed) far = Math.max(far, Math.hypot(...at.get(q)!) + R.get(q)!);
        best = [far + r + gap, 0];
      }
      at.set(i, best);
      placed.push(i);
    }
  }
  // Centre on the box round them and measure the circle that holds them.
  let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const i of order) {
    const [x, z] = at.get(i)!;
    const r = R.get(i)!;
    [x0, x1, z0, z1] = [Math.min(x0, x - r), Math.max(x1, x + r), Math.min(z0, z - r), Math.max(z1, z + r)];
  }
  const [cx, cz] = [(x0 + x1) / 2, (z0 + z1) / 2];
  let radius = 0;
  for (const i of order) {
    const p = at.get(i)!;
    p[0] -= cx;
    p[1] -= cz;
    radius = Math.max(radius, Math.hypot(p[0], p[1]) + R.get(i)!);
  }
  return { at, radius };
}

/** The tops on spiral arms: the most linked at the core, each next one on the next arm, out along it until it is clear. */
function spiral(order: string[], R: Map<string, number>, gap: number): { at: Map<string, [number, number]>; count: number; core: number } {
  const count = order.length <= 4 ? 2 : order.length <= 9 ? 3 : 4;
  const at = new Map<string, [number, number]>([[order[0]!, [0, 0]]]);
  const core = Math.max(1, R.get(order[0]!)!);
  const placed = [order[0]!];
  order.slice(1).forEach((id, k) => {
    const arm = k % count;
    const r = R.get(id)!;
    let rho = R.get(order[0]!)! + r + gap * 3;
    for (let tries = 0; tries < 4000 && !at.has(id); tries++) {
      const phi = (arm / count) * Math.PI * 2 + SKY.wind * Math.log(1 + rho / core);
      const [x, z] = [Math.cos(phi) * rho, Math.sin(phi) * rho];
      if (placed.every((q) => Math.max(Math.abs(at.get(q)![0] - x), Math.abs(at.get(q)![1] - z)) > R.get(q)! + r + gap * 2)) at.set(id, [x, z]);
      else rho += 0.25;
    }
    if (!at.has(id)) at.set(id, [rho, 0]);
    placed.push(id);
  });
  return { at, count, core };
}

export function galaxy(input: LayoutInput): Placement {
  const gap = SKY.gap;
  const near = (container: string) => weights(input.affinities.get(container) ?? []);

  const measure = (node: LayoutNode): Measured => {
    if (!node.expanded || !node.children.length) return { node, r: Math.hypot(node.size[0], node.size[2]) / 2, children: [], disc: new Map() };
    const children = node.children.map(measure);
    const R = new Map(children.map((c) => [c.node.id, c.r]));
    const packed = pack(children.map((c) => c.node.id), R, near(node.id), gap);
    const r = Math.max(packed.radius + gap * 1.2 + Math.max(0, node.padding - 0.5) , node.hold ? Math.hypot(node.size[0], node.size[2]) / 2 : 0);
    return { node, r, children, disc: packed.at };
  };

  // The frame: a lone root, and any lone open container under it, is the galaxy itself.
  const roots = input.roots.map(measure);
  const frames: Measured[] = [];
  let tops = roots;
  while (tops.length === 1 && tops[0]!.children.length) {
    frames.push(tops[0]!);
    tops = tops[0]!.children;
  }
  const frameId = frames.length ? frames[frames.length - 1]!.node.id : "";

  // The tops: a spiral when there are enough to wind, else packed like any area.
  const R = new Map(tops.map((t) => [t.node.id, t.r]));
  let topAt: Map<string, [number, number]>;
  let armInfo: { count: number; core: number } = { count: 0, core: 1 };
  const coreId = tops.length ? chainOrder(tops.map((t) => t.node.id), near(frameId))[0]! : "";
  if (tops.length > 2) {
    const s = spiral(chainOrder(tops.map((t) => t.node.id), near(frameId)), R, gap);
    topAt = s.at;
    armInfo = s;
  } else topAt = pack(tops.map((t) => t.node.id), R, near(frameId), gap).at;

  // Heights: each area is a round lens, the core a rounder one.
  const deep = SKY.depth !== "flat";
  const lift = (container: Measured, round: number): Map<string, number> => {
    const out = new Map<string, number>();
    for (const child of container.children) {
      const [x, z] = container.disc.get(child.node.id)!;
      const own = child.children.length ? child.r : 0;
      const room = Math.sqrt(Math.max(0, (container.r - own) ** 2 - x * x - z * z));
      const u = (hash(`${child.node.id}y`) / 4294967296) * 2 - 1;
      out.set(child.node.id, deep ? room * round * Math.sign(u) * Math.sqrt(Math.abs(u)) : 0.12 + 0.18 * (hash(child.node.id) / 4294967296 - 0.5));
    }
    return out;
  };

  // The warp: arms rise on one side of the disc and dip on the other, more toward the rim.
  let rim = 1;
  for (const t of tops) rim = Math.max(rim, Math.hypot(...topAt.get(t.node.id)!) + t.r);
  const amp = SKY.depth === "bulge" ? rim * SKY.warp : 0;
  const warp = (x: number, z: number) => (amp ? amp * Math.sin(Math.atan2(z, x) + 0.6) * Math.pow(Math.hypot(x, z) / rim, 1.6) : 0);

  // Place top down, in world space, then box each open thing round what it holds.
  const world = new Map<string, Vec3>();
  const parentOf = new Map<string, string | null>();
  const put = (m: Measured, at: Vec3, parent: string | null, round: number, step: number) => {
    const pin = input.pinned.get(m.node.id);
    const parentAt = parent ? world.get(parent)! : ([0, 0, 0] as Vec3);
    const here: Vec3 = pin ? [parentAt[0] + pin[0], parentAt[1] + pin[1], parentAt[2] + pin[2]] : at;
    world.set(m.node.id, here);
    parentOf.set(m.node.id, parent);
    if (!m.children.length) return;
    const ys = lift(m, round);
    for (const child of m.children) {
      const [x, z] = m.disc.get(child.node.id)!;
      // Nesting floats up: an area opened inside another stands a step above it.
      const up = SKY.depth === "layers" && child.children.length ? 1.1 : 0;
      put(child, [here[0] + x, here[1] + ys.get(child.node.id)! + up, here[2] + z], m.node.id, round, step + 1);
    }
  };
  frames.forEach((f, i) => {
    world.set(f.node.id, [0, 0, 0]);
    parentOf.set(f.node.id, i ? frames[i - 1]!.node.id : null);
  });
  for (const t of tops) {
    const [x, z] = topAt.get(t.node.id)!;
    const round = SKY.depth === "bulge" && t.node.id === coreId ? SKY.coreRound : SKY.round;
    put(t, [x, warp(x, z), z], frameId || null, round, 1);
  }

  // Boxes, bottom up: a leaf is its own size; an open thing is the circle it was given across, and as tall as what it holds.
  const placement: Placement = new Map();
  const box = new Map<string, { center: Vec3; size: Vec3 }>();
  const boxOf = (m: Measured): { center: Vec3; size: Vec3 } => {
    const at = world.get(m.node.id)!;
    if (!m.children.length) {
      const b = { center: at, size: m.node.size };
      box.set(m.node.id, b);
      return b;
    }
    let [y0, y1] = [Infinity, -Infinity];
    for (const child of m.children) {
      const b = boxOf(child);
      y0 = Math.min(y0, b.center[1] - b.size[1] / 2);
      y1 = Math.max(y1, b.center[1] + b.size[1] / 2);
    }
    const pad = Math.min(0.6, Math.max(0.2, m.node.padding));
    const b = { center: [at[0], (y0 + y1) / 2, at[2]] as Vec3, size: [m.r * 2, y1 - y0 + pad * 2, m.r * 2] as Vec3 };
    box.set(m.node.id, b);
    return b;
  };
  for (const t of tops) boxOf(t);
  // The frames wrap everything: the box round the tops.
  for (let i = frames.length - 1; i >= 0; i--) {
    const inner = i === frames.length - 1 ? tops : [frames[i + 1]!];
    let [x0, y0, z0, x1, y1, z1] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const c of inner) {
      const b = box.get(c.node.id)!;
      x0 = Math.min(x0, b.center[0] - b.size[0] / 2);
      x1 = Math.max(x1, b.center[0] + b.size[0] / 2);
      y0 = Math.min(y0, b.center[1] - b.size[1] / 2);
      y1 = Math.max(y1, b.center[1] + b.size[1] / 2);
      z0 = Math.min(z0, b.center[2] - b.size[2] / 2);
      z1 = Math.max(z1, b.center[2] + b.size[2] / 2);
    }
    const pad = 0.6;
    if (!inner.length) [x0, y0, z0, x1, y1, z1] = [-1, -1, -1, 1, 1, 1];
    box.set(frames[i]!.node.id, { center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], size: [x1 - x0 + pad * 2, y1 - y0 + pad * 2, z1 - z0 + pad * 2] });
  }
  // A pinned thing stands exactly where it was pinned from its parent's middle, which is only known
  // now that the parent is boxed: it moves there, and everything inside it moves with it.
  const shift = (m: Measured, d: Vec3) => {
    const b = box.get(m.node.id)!;
    box.set(m.node.id, { center: [b.center[0] + d[0], b.center[1] + d[1], b.center[2] + d[2]], size: b.size });
    m.children.forEach((c) => shift(c, d));
  };
  const write = (m: Measured) => {
    const parent = parentOf.get(m.node.id) ?? null;
    const p = parent ? box.get(parent)!.center : ([0, 0, 0] as Vec3);
    const pin = input.pinned.get(m.node.id);
    if (pin) {
      const now = box.get(m.node.id)!.center;
      shift(m, [p[0] + pin[0] - now[0], p[1] + pin[1] - now[1], p[2] + pin[2] - now[2]]);
    }
    const b = box.get(m.node.id)!;
    const placed: Placed = { id: m.node.id, parent, expanded: m.children.length > 0, center: b.center, size: b.size, local: [b.center[0] - p[0], b.center[1] - p[1], b.center[2] - p[2]] };
    placement.set(m.node.id, placed);
    m.children.forEach(write);
  };
  // Roots that are not frames (several roots) are written as tops.
  if (frames.length) write(frames[0]!);
  else tops.forEach(write);

  if (armInfo.count) {
    const frameBox = frameId ? box.get(frameId)!.center : ([0, 0, 0] as Vec3);
    arms.set(frameId, { frame: frameId, count: armInfo.count, core: armInfo.core, radius: rim, center: [-frameBox[0], -frameBox[1], -frameBox[2]], warp: amp, wind: SKY.wind });
  }
  return placement;
}
