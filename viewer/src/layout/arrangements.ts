// Arrangements: how the children of one container sit. Each returns a centre
// per item. The ones the atlas can name are `grid`, `ring`, `row`, `layers`
// and `free`. Strategies map those names to the functions here.
import { arrangements, sub, type Arrangement, type Item, type Vec3 } from "./types";

/** Radius of the sphere that fully contains an item's box. */
const radius = (item: Item) => Math.hypot(...item.size) / 2;

/**
 * A cloud: items float around the centre. Things with an affinity are pulled
 * together, and everything pushes apart until no two boxes touch.
 *
 * It is solved once, not simulated on screen. It starts from an even spread on
 * a sphere, shuffled by the seed, and relaxes for a fixed number of rounds, so
 * the same atlas and seed always give the same picture.
 */
export const cloud: Arrangement = (items, ctx) => {
  const n = items.length;
  if (n === 0) return [];
  if (n === 1) return [[0, 0, 0]];
  const order = items.map((_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(ctx.random() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  // Start on a Fibonacci sphere sized to roughly hold everything.
  const spread = Math.cbrt(items.reduce((sum, item) => sum + (radius(item) + ctx.gap) ** 3, 0));
  const golden = Math.PI * (3 - Math.sqrt(5));
  const p: Vec3[] = new Array(n);
  order.forEach((item, k) => {
    const y = 1 - (2 * (k + 0.5)) / n;
    const ring = Math.sqrt(1 - y * y);
    p[item] = [Math.cos(golden * k) * ring * spread, y * spread, Math.sin(golden * k) * ring * spread];
  });

  const index = new Map(items.map((item, i) => [item.id, i]));
  const links = ctx.links
    .map((l) => ({ i: index.get(l.a), j: index.get(l.b), w: Math.min(3, l.weight) }))
    .filter((l): l is { i: number; j: number; w: number } => l.i != null && l.j != null && l.i !== l.j);

  // Boxes are separated along the axis where they overlap least, which packs
  // long or flat things far more tightly than treating everything as a sphere.
  const separate = (): boolean => {
    let moved = false;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let axis = -1;
        let least = Infinity;
        for (let k = 0; k < 3; k++) {
          const overlap = (items[i]!.size[k]! + items[j]!.size[k]!) / 2 + ctx.gap - Math.abs(p[j]![k]! - p[i]![k]!);
          if (overlap <= 0) {
            axis = -1;
            break;
          }
          if (overlap < least) {
            least = overlap;
            axis = k;
          }
        }
        if (axis < 0) continue;
        const sign = p[j]![axis]! >= p[i]![axis]! ? 1 : -1;
        const push = least / 2 + 1e-4;
        p[i]![axis]! -= sign * push;
        p[j]![axis]! += sign * push;
        moved = true;
      }
    }
    return moved;
  };

  for (let round = 0; round < 220; round++) {
    const cooling = 1 - round / 220;
    for (const { i, j, w } of links) {
      const d = sub(p[j]!, p[i]!);
      const pull = 0.06 * w * cooling;
      for (let k = 0; k < 3; k++) {
        p[i]![k]! += d[k]! * pull;
        p[j]![k]! -= d[k]! * pull;
      }
    }
    // A gentle pull to the centre keeps the cloud compact.
    for (const point of p) for (let k = 0; k < 3; k++) point[k]! *= 1 - 0.03 * cooling;
    separate();
  }
  for (let round = 0; round < 400 && separate(); round++); // Finish with nothing touching.
  return p;
};

/** A line along x, in order. */
export const row: Arrangement = (items, ctx) => {
  let x = 0;
  return items.map((item) => {
    const center: Vec3 = [x + item.size[0] / 2, 0, 0];
    x += item.size[0] + ctx.gap;
    return center;
  });
};

/** A circle in the horizontal plane, in order, starting at the front. */
export const ring: Arrangement = (items, ctx) => {
  const n = items.length;
  if (n <= 1) return items.map(() => [0, 0, 0]);
  const footprint = items.map((item) => Math.hypot(item.size[0], item.size[2]));
  const circumference = footprint.reduce((sum, f) => sum + f + ctx.gap, 0);
  const r = Math.max(circumference / (2 * Math.PI), Math.max(...footprint) * 0.75);
  let angle = Math.PI / 2;
  return items.map((_, i) => {
    const step = ((footprint[i]! + ctx.gap) / circumference) * Math.PI * 2;
    angle -= step / 2;
    const center: Vec3 = [Math.cos(angle) * r, 0, Math.sin(angle) * r];
    angle -= step / 2;
    return center;
  });
};

/** A vertical stack of sheets: the first item is on top. */
export const stack: Arrangement = (items, ctx) => {
  let y = 0;
  return items.map((item) => {
    const center: Vec3 = [0, y - item.size[1] / 2, 0];
    y -= item.size[1] + ctx.gap;
    return center;
  });
};

/** Rows on the ground, front to back: the first item is nearest the viewer. */
export const rows: Arrangement = (items, ctx) => {
  let z = 0;
  return items.map((item) => {
    const center: Vec3 = [0, 0, z - item.size[2] / 2];
    z -= item.size[2] + ctx.gap;
    return center;
  });
};

/** Shelves on the ground: items fill a row, then wrap, keeping their order. */
export const grid: Arrangement = (items, ctx) => {
  const area = items.reduce((sum, i) => sum + (i.size[0] + ctx.gap) * (i.size[2] + ctx.gap), 0);
  const widest = Math.max(0, ...items.map((i) => i.size[0]));
  const limit = Math.max(widest, Math.sqrt(area) * 1.15);
  const out: Vec3[] = [];
  let x = 0;
  let z = 0;
  let depth = 0;
  for (const item of items) {
    if (x > 0 && x + item.size[0] > limit) {
      x = 0;
      z += depth + ctx.gap;
      depth = 0;
    }
    out.push([x + item.size[0] / 2, 0, z + item.size[2] / 2]);
    x += item.size[0] + ctx.gap;
    depth = Math.max(depth, item.size[2]);
  }
  return out;
};

for (const [name, arrangement] of Object.entries({ cloud, grid, ring, row, rows, stack })) arrangements.register(name, arrangement);
