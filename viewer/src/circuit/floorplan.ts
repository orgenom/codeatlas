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
// Two shapes from real hardware are used where the tree has them:
//
//   backplane  When one top zone is what every other zone talks to (in the
//              kernel, include/), it is the spine: a band across the middle
//              of the board with the other zones on both sides of it, the
//              way cards plug into a backplane that carries the shared bus.
//   slots      When the folders of a container are look-alikes (arch/arm,
//              arch/x86 and twenty more, each with boot, kernel, mm), they
//              are cards in a row of slots, in name order, and inside every
//              card the same folder sits in the same place, so two cards can
//              be compared by eye.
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

/** The knobs. The maintainer picked these on the tuner page (2026-12-12). */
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

/** How a container's children were laid: cut by links, as cards in slots, or around a spine. */
export type Cut = "cut" | "slots" | "backplane";

export interface Plan {
  /** The outline of every container, in board coordinates centred on the board. */
  rect: Map<string, Rect>;
  /** Where the loose parts (files) of a container stand in rows. */
  rows: Map<string, Rect>;
  /** How many parts each container holds, all the way down. */
  parts: Map<string, number>;
  /** The loose parts of a container, in the order they stand. */
  loose: Map<string, string[]>;
  /** Containers whose children are cards in slots, or sit round a spine. Others are plain cuts. */
  cut: Map<string, Cut>;
  /** The spine of the board, when it has one. */
  spine: string | null;
  /** Top zones that stand beside the product, in a strip at the board's edge. */
  aside: Set<string>;
  /** Loose parts that stand in an array with their look-alikes, each with its family. */
  arrays: Map<string, string>;
  /** The room one loose part has in each container's rows: width and depth. */
  cells: Map<string, [number, number]>;
  board: Rect;
  /** Chip area over board area, as achieved. */
  share: number;
}

const plans = new WeakMap<Tree, { stamp: string; plan: Plan | null }>();

/** From this many look-alike loose parts in one container, they stand together as an array. */
export const ARRAY_FROM = 8;

/** What makes loose parts look-alikes: the ending of the name (`.c`, `.h`), or the whole name when it has none. */
export function family(name: string): string {
  const dot = name.lastIndexOf(".");
  return (dot > 0 ? name.slice(dot + 1) : name).toLowerCase();
}

/**
 * A container's loose parts in the order they stand: the odd ones first, by
 * name, then each family of look-alikes together, the biggest family first.
 * Members of a family of ARRAY_FROM or more are noted in `arrays`.
 */
function inFamilies(files: string[], tree: Tree, arrays: Map<string, string>): string[] {
  const groups = new Map<string, string[]>();
  for (const id of files) {
    const key = family(tree.name(id));
    const list = groups.get(key);
    if (list) list.push(id);
    else groups.set(key, [id]);
  }
  const byName = (a: string, b: string) => (tree.name(a) < tree.name(b) ? -1 : tree.name(a) > tree.name(b) ? 1 : a < b ? -1 : 1);
  const odd: string[] = [];
  const big: [string, string[]][] = [];
  for (const [key, list] of groups) {
    if (list.length >= ARRAY_FROM) big.push([key, list]);
    else odd.push(...list);
  }
  big.sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1));
  for (const [key, list] of big) for (const id of list) arrays.set(id, key);
  return [...odd.sort(byName), ...big.flatMap(([, list]) => list.sort(byName))];
}

/**
 * The footprint of one cell of an array, from the room a part has in its
 * container's rows: square, nearly filling it so neighbours read as one
 * component, and in steps so a whole board needs only a few drawn shapes.
 */
export function arrayCell(plan: Plan, container: string): number | null {
  const room = plan.cells.get(container);
  if (!room) return null;
  const side = Math.min(room[0], room[1]) * 0.9;
  const step = Math.round(Math.log(side) / Math.log(1.12));
  return +Math.pow(1.12, step).toFixed(3);
}

/** The strip for what stands beside the product takes at most this share of the board; a map that is mostly tools has no strip. */
export const ASIDE_MOST = 0.3;

export interface Item {
  id: string | null; // null: the block of loose parts
  need: number;
}

/** Put items in an order where strongly linked ones are neighbours: grow a chain from the busiest, adding to whichever end pulls harder. */
export function chain(items: Item[], near: readonly Affinity[]): Item[] {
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

/** A row of cards: each item a strip across the shorter side, in order. Two rows when one would make slivers. */
function slots(items: Item[], rect: Rect, out: Map<Item, Rect>): void {
  let total = 0;
  for (const item of items) total += item.need;
  const along = Math.max(rect.w, rect.d);
  const across = Math.min(rect.w, rect.d);
  const typical = (along / items.length) || 1;
  const rowsOf = across / typical > SLIVER * 1.5 && items.length >= 8 ? 2 : 1;
  let start = 0;
  let acc = 0;
  for (let r = 0; r < rowsOf; r++) {
    // Each row takes items until it holds its share of the need.
    let end = start;
    let sum = 0;
    while (end < items.length && (r === rowsOf - 1 || sum + items[end]!.need / 2 < total / rowsOf)) sum += items[end++]!.need;
    const band = (sum / total) * across;
    let at = 0;
    for (let i = start; i < end; i++) {
      const length = (items[i]!.need / sum) * along;
      out.set(items[i]!, rect.w >= rect.d ? { x: rect.x + at, z: rect.z + acc, w: length, d: band } : { x: rect.x + acc, z: rect.z + at, w: band, d: length });
      at += length;
    }
    acc += band;
    start = end;
  }
}

/** Fewest folders a container needs before they can be cards in slots. */
const SLOTS_FROM = 6;

/** Whether the folders inside a container are look-alikes: at least three folder names are found in most of them. */
function alike(tree: Tree, folders: string[]): boolean {
  if (folders.length < SLOTS_FROM) return false;
  const seen = new Map<string, number>();
  for (const folder of folders) {
    for (const child of tree.children(folder)) {
      if (!tree.children(child).length) continue;
      const name = tree.name(child);
      seen.set(name, (seen.get(name) ?? 0) + 1);
    }
  }
  let shared = 0;
  for (const count of seen.values()) if (count >= folders.length * 0.6) shared++;
  return shared >= 3;
}

/** The zone every other zone talks to, if there is one: it takes part in most of the links between zones, with most of the zones. */
function spineOf(items: Item[], near: readonly Affinity[]): Item | null {
  if (items.length < 4) return null;
  const ids = new Set(items.map((item) => item.id));
  const weight = new Map<string, number>();
  const partners = new Map<string, Set<string>>();
  let all = 0;
  for (const link of near) {
    if (!ids.has(link.a) || !ids.has(link.b)) continue;
    all += link.weight;
    for (const [me, other] of [[link.a, link.b], [link.b, link.a]] as const) {
      weight.set(me, (weight.get(me) ?? 0) + link.weight);
      if (!partners.has(me)) partners.set(me, new Set());
      partners.get(me)!.add(other);
    }
  }
  let best: Item | null = null;
  for (const item of items) if (item.id && (weight.get(item.id) ?? 0) > (best ? (weight.get(best.id!) ?? 0) : 0)) best = item;
  if (!best || !all) return null;
  const share = weight.get(best.id!)! / all;
  return share >= 0.6 && partners.get(best.id!)!.size >= (items.length - 1) * 0.6 ? best : null;
}

/** The plan for a whole tree, or null when it is small enough for the line arrangement. Worked out once per tree. */
export function planOf(tree: Tree, knobs = PLAN): Plan | null {
  const kept = plans.get(tree);
  // The knobs are in the stamp, so a tuner page's change to `PLAN` plans the board again.
  const stamp = `${tree.roots.length}|${JSON.stringify(PLAN)}`;
  if (kept && kept.stamp === stamp && knobs === PLAN) return kept.plan;
  const parts = new Map<string, number>();
  const loose = new Map<string, string[]>();
  const arrays = new Map<string, string>();
  const count = (id: string): number => {
    const children = tree.children(id);
    if (!children.length) return 1;
    let n = 0;
    const files: string[] = [];
    for (const child of children) {
      if (tree.children(child).length) n += count(child);
      else files.push(child);
    }
    if (files.length) loose.set(id, inFamilies(files, tree, arrays));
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
  const cuts = new Map<string, Cut>();
  const aside = new Set<string>();
  const carded = new Set<string>();
  let spineId: string | null = null;
  const w = Math.sqrt(area * knobs.aspect);
  const board: Rect = { x: -w / 2, z: -area / w / 2, w, d: area / w };
  const cut = (id: string, outline: Rect, depth: number) => {
    if (id !== TOP) rect.set(id, outline);
    const items: Item[] = inside(id).map((child) => ({ id: child, need: need.get(child)! }));
    const files = looseOf(id).length;
    const near = tree.near(id === TOP ? "" : id);
    const byName = (a: Item, b: Item) => (tree.name(a.id!) < tree.name(b.id!) ? -1 : 1);
    const loose: Item | null = files ? { id: null, need: files * cell } : null;
    const placed = new Map<Item, Rect>();
    /** Cut a rectangle between items by links, falling back to squares where that leaves slivers. */
    const byLinks = (list: Item[], into: Rect) => {
      if (!list.length) return;
      const part = new Map<Item, Rect>();
      bisect(list, into, part);
      let sliver = false;
      for (const r of part.values()) if (Math.max(r.w / r.d, r.d / r.w) > SLIVER) sliver = true;
      if (sliver) squarify(list, into, part);
      for (const [item, r] of part) placed.set(item, r);
    };
    // What stands beside the product (tools, tests, samples, docs) goes in a strip at the far end of the longer side, by name.
    let room = outline;
    let core = items;
    const side = id === top && tree.aside ? items.filter((item) => tree.aside!(item.id!)) : [];
    if (side.length && side.length < items.length) {
      const sum = (list: Item[]) => list.reduce((total, item) => total + item.need, 0);
      const share = sum(side) / (sum(items) + (loose?.need ?? 0));
      if (share <= ASIDE_MOST) {
        const wide = outline.w >= outline.d;
        room = wide ? { ...outline, w: outline.w * (1 - share) } : { ...outline, d: outline.d * (1 - share) };
        byLinks([...side].sort(byName), wide ? { ...outline, x: room.x + room.w, w: outline.w - room.w } : { ...outline, z: room.z + room.d, d: outline.d - room.d });
        core = items.filter((item) => !side.includes(item));
        for (const item of side) aside.add(item.id!);
      }
    }
    const spine = id === top ? spineOf(core, near) : null;
    if (spine) {
      // The spine is a band across the middle of the longer side. The rest is split in two halves that need about the same.
      cuts.set(id, "backplane");
      spineId = spine.id;
      const rest = chain(core.filter((item) => item !== spine), near);
      if (loose) rest.unshift(loose);
      let total = spine.need;
      for (const item of rest) total += item.need;
      let acc = 0;
      let split = 1;
      let off = Infinity;
      const half = (total - spine.need) / 2;
      for (let i = 0; i < rest.length - 1; i++) {
        acc += rest[i]!.need;
        if (Math.abs(acc - half) < off) {
          off = Math.abs(acc - half);
          split = i + 1;
        }
      }
      const first = rest.slice(0, split);
      const a = first.reduce((sum, item) => sum + item.need, 0) / total;
      const s = spine.need / total;
      const wide = room.w >= room.d;
      const band = (from: number, share: number): Rect =>
        wide ? { x: room.x, z: room.z + room.d * from, w: room.w, d: room.d * share } : { x: room.x + room.w * from, z: room.z, w: room.w * share, d: room.d };
      byLinks(first, band(0, a));
      placed.set(spine, band(a, s));
      byLinks(rest.slice(split), band(a + s, 1 - a - s));
    } else if (alike(tree, core.map((item) => item.id!))) {
      cuts.set(id, "slots");
      const cards = [...core].sort(byName);
      if (loose) cards.unshift(loose);
      slots(cards, room, placed);
    } else if (carded.has(id)) {
      // Inside a card, folders go by name and never by links, so the same folder is in the same place on every card.
      const list = [...core].sort(byName);
      if (loose) list.unshift(loose);
      if (list.length) bisect(list, room, placed);
    } else {
      const ordered = chain(core, near);
      if (loose) ordered.unshift(loose);
      byLinks(ordered, room);
    }
    if (cuts.get(id) === "slots") for (const item of core) carded.add(item.id!);
    if (!placed.size) return;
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
  const cells = new Map<string, [number, number]>();
  for (const [id, block] of rows) {
    const one = rowCell(block, (loose.get(id) ?? looseOf(id)).length, 0);
    cells.set(id, [one.w, one.d]);
  }
  const plan: Plan = { rect, rows, parts, loose, board, cut: cuts, spine: spineId, aside, arrays, cells, share: (all * knobs.chip) / area };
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
