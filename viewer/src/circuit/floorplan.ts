// The floorplan: how a big board is laid out.
//
// The line arrangement (layout/line.ts) sizes a container from its children
// plus aisles, and its parent does the same with the result. No level has an
// area budget, so the waste of every level multiplies. On the Linux kernel
// (67,000 files, eleven levels of folders) chips ended up covering 0.09% of a
// board 6,348 by 16,562 units.
//
// A chip designer does it the other way round, and so does this file:
//
//   1. Count what each container holds, all the way down, open or not.
//   2. Give the whole board an outline: enough area for every chip at a chosen
//      density (`share`), plus a channel around every zone, in a chosen shape.
//   3. Cut the outline in two between the children, so each side gets area in
//      proportion to what it needs, and again inside each half (bisection).
//      Children are first put in an order in which strongly linked ones are
//      neighbours, so the cut separates things that talk least.
//   4. Files of one folder are not cut: they stand in rows in one block.
//
// A container's outline depends only on the whole tree, never on what is open.
// So opening a folder reveals what is inside it and moves nothing: a closed
// folder is a package that fills the same outline (the `package` shape).
//
// Small maps keep the line arrangement, where reading left to right matters
// more than density: the floorplan starts at FLOORPLAN_FROM parts.
import { PLATE } from "../layout/engine";
import type { Affinity, LayoutInput, LayoutNode, Placement, Tree, Vec3 } from "../layout/types";

/** A map with fewer parts than this keeps the line arrangement. */
export const FLOORPLAN_FROM = 2000;

/** The knobs. Chris picked these on the tuner page (2026-12-12). */
export const PLAN = {
  /** Part of the board covered by chips. */
  share: 0.3,
  /** Board width over depth. */
  aspect: 1.6,
  /** Channel between top-level zones, in map units. Buses run here. */
  channel: 3,
  /** Each level down, the channel is this much narrower. */
  narrowing: 0.62,
  /** Floor area of a typical chip. */
  chip: 1.44,
};

export interface Rect {
  x: number;
  z: number;
  w: number;
  d: number;
}

export interface Plan {
  /** The outline of every container, in board coordinates centred on the board. */
  rect: Map<string, Rect>;
  /** Where the loose parts (files) of a container stand in rows. */
  rows: Map<string, Rect>;
  /** How many parts each container holds, all the way down. */
  parts: Map<string, number>;
  /** The loose parts of a container, in the order they stand. */
  loose: Map<string, string[]>;
  board: Rect;
  /** Chip area over board area, as achieved. */
  share: number;
}

const plans = new WeakMap<Tree, { stamp: number; plan: Plan | null }>();

interface Item {
  id: string | null; // null: the block of loose parts
  need: number;
}

/** Put items in an order where strongly linked ones are neighbours: grow a chain from the busiest, adding to whichever end pulls harder. */
function chain(items: Item[], near: readonly Affinity[]): Item[] {
  if (items.length < 3 || !near.length) return items;
  const index = new Map(items.map((item, i) => [item.id, i]));
  const n = items.length;
  const pull: Map<number, number>[] = Array.from({ length: n }, () => new Map());
  const total = new Array<number>(n).fill(0);
  for (const link of near) {
    const a = index.get(link.a);
    const b = index.get(link.b);
    if (a == null || b == null || a === b) continue;
    const w = Math.log1p(link.weight);
    pull[a]!.set(b, (pull[a]!.get(b) ?? 0) + w);
    pull[b]!.set(a, (pull[b]!.get(a) ?? 0) + w);
    total[a]! += w;
    total[b]! += w;
  }
  const left = new Set(items.map((_, i) => i));
  let start = 0;
  for (let i = 1; i < n; i++) if (total[i]! > total[start]!) start = i;
  const order = [start];
  left.delete(start);
  // What each remaining item feels from the two ends of the chain, with the pull of items deeper in the chain fading.
  const front = new Array<number>(n).fill(0);
  const back = new Array<number>(n).fill(0);
  const feel = (from: number, side: number[]) => {
    for (let i = 0; i < n; i++) side[i]! *= 0.6;
    for (const [other, w] of pull[from]!) side[other]! += w;
  };
  feel(start, front);
  for (const [other, w] of pull[start]!) back[other]! += w;
  while (left.size) {
    let best = -1;
    let score = -1;
    let atFront = false;
    for (const i of left) {
      const s = Math.max(front[i]!, back[i]!);
      if (s > score || (s === score && items[i]!.need > items[best]!.need)) {
        best = i;
        score = s;
        atFront = front[i]! > back[i]!;
      }
    }
    left.delete(best);
    if (atFront) {
      order.unshift(best);
      feel(best, front);
    } else {
      order.push(best);
      feel(best, back);
    }
  }
  return order.map((i) => items[i]!);
}

/** Cut a rectangle between items in order, each side getting area in proportion to its need, always across the longer side. */
function bisect(items: Item[], rect: Rect, out: Map<Item, Rect>): void {
  if (items.length === 1) {
    out.set(items[0]!, rect);
    return;
  }
  let total = 0;
  for (const item of items) total += item.need;
  let acc = 0;
  let best = 1;
  let off = Infinity;
  for (let i = 0; i < items.length - 1; i++) {
    acc += items[i]!.need;
    const d = Math.abs(acc - total / 2);
    if (d < off) {
      off = d;
      best = i + 1;
    }
  }
  const first = items.slice(0, best);
  const share = first.reduce((sum, item) => sum + item.need, 0) / total;
  if (rect.w >= rect.d) {
    bisect(first, { x: rect.x, z: rect.z, w: rect.w * share, d: rect.d }, out);
    bisect(items.slice(best), { x: rect.x + rect.w * share, z: rect.z, w: rect.w * (1 - share), d: rect.d }, out);
  } else {
    bisect(first, { x: rect.x, z: rect.z, w: rect.w, d: rect.d * share }, out);
    bisect(items.slice(best), { x: rect.x, z: rect.z + rect.d * share, w: rect.w, d: rect.d * (1 - share) }, out);
  }
}

/**
 * The squarified cut (Bruls, Huizing and van Wijk, 2000): biggest first, in
 * strips whose pieces stay as square as they can. It ignores the order, so it
 * is only used where bisecting leaves slivers.
 */
function squarify(items: Item[], outline: Rect, out: Map<Item, Rect>): void {
  const sorted = [...items].sort((a, b) => b.need - a.need);
  const total = sorted.reduce((sum, item) => sum + item.need, 0);
  const k = (outline.w * outline.d) / total;
  const rect = { ...outline };
  let row: Item[] = [];
  const worst = (list: Item[], side: number) => {
    let sum = 0;
    let most = 0;
    let least = Infinity;
    for (const item of list) {
      const a = item.need * k;
      sum += a;
      most = Math.max(most, a);
      least = Math.min(least, a);
    }
    return Math.max((side * side * most) / (sum * sum), (sum * sum) / (side * side * least));
  };
  const lay = () => {
    const sum = row.reduce((acc, item) => acc + item.need * k, 0);
    if (rect.w >= rect.d) {
      const w = sum / rect.d;
      let z = rect.z;
      for (const item of row) {
        const d = (item.need * k) / w;
        out.set(item, { x: rect.x, z, w, d });
        z += d;
      }
      rect.x += w;
      rect.w -= w;
    } else {
      const d = sum / rect.w;
      let x = rect.x;
      for (const item of row) {
        const w = (item.need * k) / d;
        out.set(item, { x, z: rect.z, w, d });
        x += w;
      }
      rect.z += d;
      rect.d -= d;
    }
    row = [];
  };
  for (let i = 0; i < sorted.length; ) {
    const side = Math.min(rect.w, rect.d);
    const next = [...row, sorted[i]!];
    if (!row.length || worst(next, side) <= worst(row, side)) {
      row = next;
      i++;
    } else lay();
  }
  if (row.length) lay();
}

/** Longer side over shorter side, at most, before a cut counts as a sliver. */
const SLIVER = 4;

/** The plan for a whole tree, or null when it is small enough for the line arrangement. Worked out once per tree. */
export function planOf(tree: Tree, knobs = PLAN): Plan | null {
  const kept = plans.get(tree);
  const stamp = tree.roots.length;
  if (kept && kept.stamp === stamp && knobs === PLAN) return kept.plan;
  const parts = new Map<string, number>();
  const loose = new Map<string, string[]>();
  const count = (id: string): number => {
    const children = tree.children(id);
    if (!children.length) return 1;
    let n = 0;
    const files: string[] = [];
    for (const child of children) {
      if (tree.children(child).length) n += count(child);
      else files.push(child);
    }
    if (files.length) loose.set(id, files);
    parts.set(id, n + files.length);
    return n + files.length;
  };
  let all = 0;
  for (const root of tree.roots) all += count(root);
  if (all < FLOORPLAN_FROM) {
    if (knobs === PLAN) plans.set(tree, { stamp, plan: null });
    return null;
  }

  const TOP = ""; // Stands for the board when there are several roots.
  const single = tree.roots.length === 1 && tree.children(tree.roots[0]!).length > 0;
  const top = single ? tree.roots[0]! : TOP;
  const inside = (id: string) => (id === TOP ? tree.roots : tree.children(id)).filter((child) => tree.children(child).length > 0);
  const looseOf = (id: string) => (id === TOP ? tree.roots.filter((r) => !tree.children(r).length) : (loose.get(id) ?? []));
  const channel = (depth: number) => knobs.channel * Math.pow(knobs.narrowing, Math.max(0, depth - 1));

  // What each container needs: room for its parts at `cell` area each, plus half a channel all round.
  const need = new Map<string, number>();
  const measure = (id: string, depth: number, cell: number): number => {
    let inner = looseOf(id).length * cell;
    for (const child of inside(id)) inner += measure(child, depth + 1, cell);
    const side = Math.sqrt(inner);
    const g = id === top ? 0 : Math.min(channel(depth), side * 0.16);
    const area = (side + g) * (side + g) * 1.04;
    need.set(id, area);
    return area;
  };
  // Find the cell that gives the asked share. A bigger cell means a bigger board and a smaller share.
  let low = knobs.chip * 1.25;
  let high = knobs.chip / Math.max(0.02, knobs.share);
  if ((all * knobs.chip) / measure(top, 0, low) > knobs.share) {
    for (let i = 0; i < 18; i++) {
      const mid = (low + high) / 2;
      if ((all * knobs.chip) / measure(top, 0, mid) > knobs.share) low = mid;
      else high = mid;
    }
  }
  const cell = low;
  const area = measure(top, 0, cell);

  const rect = new Map<string, Rect>();
  const rows = new Map<string, Rect>();
  const w = Math.sqrt(area * knobs.aspect);
  const board: Rect = { x: -w / 2, z: -area / w / 2, w, d: area / w };
  const cut = (id: string, outline: Rect, depth: number) => {
    if (id !== TOP) rect.set(id, outline);
    const items: Item[] = inside(id).map((child) => ({ id: child, need: need.get(child)! }));
    const files = looseOf(id).length;
    const ordered = chain(items, tree.near(id === TOP ? "" : id));
    if (files) ordered.unshift({ id: null, need: files * cell });
    if (!ordered.length) return;
    const placed = new Map<Item, Rect>();
    bisect(ordered, outline, placed);
    // Bisecting keeps linked zones together but can leave a small zone as a sliver beside a big one. Then squares win.
    let sliver = false;
    for (const r of placed.values()) if (Math.max(r.w / r.d, r.d / r.w) > SLIVER) sliver = true;
    if (sliver) squarify(ordered, outline, placed);
    for (const [item, r] of placed) {
      if (item.id === null) {
        rows.set(id, r);
        continue;
      }
      // Half a channel on every side, so two neighbours are a whole channel apart.
      const g = Math.min(channel(depth + 1), Math.min(r.w, r.d) * 0.16) / 2;
      cut(item.id, { x: r.x + g, z: r.z + g, w: r.w - 2 * g, d: r.d - 2 * g }, depth + 1);
    }
  };
  cut(top, board, 0);
  if (!single) loose.set(TOP, looseOf(TOP));
  const plan: Plan = { rect, rows, parts, loose, board, share: (all * knobs.chip) / area };
  if (knobs === PLAN) plans.set(tree, { stamp, plan });
  return plan;
}

/** Where the n-th of `count` loose parts stands in a block of rows. */
export function rowCell(block: Rect, count: number, n: number): { x: number; z: number; w: number; d: number } {
  const cols = Math.max(1, Math.min(count, Math.round(Math.sqrt((count * block.w) / block.d))));
  const lines = Math.ceil(count / cols);
  const w = block.w / cols;
  const d = block.d / lines;
  return { x: block.x + ((n % cols) + 0.5) * w, z: block.z + (Math.floor(n / cols) + 0.5) * d, w, d };
}

/** How far a closed package stays inside its outline, so its legs clear the zone's silkscreen. */
export const LID_INSET = 0.12;

/** Size of the package a closed container is drawn as: its outline, a little inside. */
export function lidSize(plan: Plan, id: string): [w: number, d: number] | null {
  const r = plan.rect.get(id);
  if (!r) return null;
  const inset = Math.min(LID_INSET, Math.min(r.w, r.d) * 0.08);
  return [Math.round((r.w - 2 * inset) * 100) / 100, Math.round((r.d - 2 * inset) * 100) / 100];
}

/**
 * Place what is visible by the plan. Returns null when the tree is small or
 * unknown, and the caller falls back to the line arrangement.
 */
export function floorplan(input: LayoutInput): Placement | null {
  const tree = input.tree;
  const plan = tree ? planOf(tree) : null;
  if (!tree || !plan) return null;
  const placement: Placement = new Map();
  const index = new Map<string, Map<string, number>>();
  const place = (node: LayoutNode, parent: string | null, floor: number, slot: { x: number; z: number } | null, origin: Vec3): number => {
    const outline = plan.rect.get(node.id);
    const at = outline ? { x: outline.x + outline.w / 2, z: outline.z + outline.d / 2 } : (slot ?? { x: 0, z: 0 });
    if (!node.expanded || !node.children.length || !outline) {
      const center: Vec3 = [at.x, floor + node.size[1] / 2, at.z];
      placement.set(node.id, { id: node.id, parent, expanded: false, center, size: node.size, local: [center[0] - origin[0], center[1] - origin[1], center[2] - origin[2]] });
      return node.size[1];
    }
    const plate = node.plate ?? PLATE;
    const block = plan.rows.get(node.id);
    const files = plan.loose.get(node.id) ?? [];
    let order = index.get(node.id);
    if (!order && block) index.set(node.id, (order = new Map(files.map((id, i) => [id, i]))));
    // Children are placed first, with a centre still to be decided: their height sets this container's.
    const here: Vec3 = [at.x, 0, at.z];
    let tallest = 0;
    const placedChildren: string[] = [];
    for (const child of node.children) {
      const n = order?.get(child.id);
      let cell = block && n != null ? rowCell(block, files.length, n) : null;
      if (cell) {
        // A chip wider than its cell is kept on its folder's outline.
        const [hw, hd] = [Math.min(child.size[0], outline.w) / 2, Math.min(child.size[2], outline.d) / 2];
        cell = { ...cell, x: Math.min(outline.x + outline.w - hw, Math.max(outline.x + hw, cell.x)), z: Math.min(outline.z + outline.d - hd, Math.max(outline.z + hd, cell.z)) };
      }
      tallest = Math.max(tallest, place(child, node.id, floor + plate, cell, here));
      placedChildren.push(child.id);
    }
    const height = plate + tallest;
    here[1] = floor + height / 2;
    for (const id of placedChildren) {
      const p = placement.get(id)!;
      p.local = [p.center[0] - here[0], p.center[1] - here[1], p.center[2] - here[2]];
    }
    placement.set(node.id, { id: node.id, parent, expanded: true, center: here, size: [outline.w, height, outline.d], local: [here[0] - origin[0], here[1] - origin[1], here[2] - origin[2]] });
    return height;
  };
  // Several roots share the board: each has its own outline, and loose roots stand in the board's rows.
  const looseRoots = plan.loose.get("") ?? [];
  input.roots.forEach((root) => {
    const n = looseRoots.indexOf(root.id);
    const block = plan.rows.get("");
    place(root, null, 0, n >= 0 && block ? rowCell(block, looseRoots.length, n) : null, [0, 0, 0]);
  });
  return placement;
}
