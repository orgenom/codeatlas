// Edges at the current level of detail. Each relationship is written once, at
// the most precise level the explorer knew. Here it is lifted to the nearest
// visible ancestors of its two ends, then relationships that land on the same
// pair with the same kind are bundled into one drawable edge with a count.
// A relationship whose ends collapse onto one shape is hidden.
import type { World } from "../atlas/world";
import type { Look } from "../style/looks";
import { throughDoor } from "./doors";
import { railsOf } from "./rails";
import { nearestVisible, type Visible } from "./visible";

export interface Bundle {
  key: string;
  a: string;
  b: string;
  kind: string;
  /** Indexes into `world.relationships`. */
  rels: number[];
  directed: boolean;
  look: Look;
  /** Stands for links between things inside its two ends, merged to stay within the link budget. */
  merged?: boolean;
  /** One selected thing's own links, drawn on top of the merged ones. */
  detail?: boolean;
}

/**
 * Most links drawn at once. Every link is routed, carries marks and is walked
 * on each frame, so their number has to stay bounded however far a map is
 * opened. Past the budget, links are merged upward: see `withinBudget`.
 */
export const LINK_BUDGET = 2500;

export function bundleEdges(world: World, visible: Visible): Bundle[] {
  const bundles = new Map<string, Bundle>();
  // Links to a rail are taps, not wires (view/rails.ts). A picked thing gets its own back in `detailEdges`.
  const rails = railsOf(world);
  for (const rel of world.relationships) {
    if (rails.has(rel.to)) continue;
    let a = nearestVisible(world, visible, rel.from);
    let b = nearestVisible(world, visible, rel.to);
    if (!a || !b || a === b) continue;
    // One end sits inside the other's open enclosure: nothing useful to draw.
    if (world.isAncestor(a, b) || world.isAncestor(b, a)) continue;
    // A link written at a container that now stands open goes on to its door (view/doors.ts).
    if (a === rel.from) a = throughDoor(world, visible, a, "out");
    if (b === rel.to) b = throughDoor(world, visible, b, "in");
    const key = `${a}|${b}|${rel.raw.kind}`;
    const bundle = bundles.get(key);
    if (bundle) {
      bundle.rels.push(rel.index);
    } else {
      bundles.set(key, {
        key,
        a,
        b,
        kind: rel.raw.kind,
        rels: [rel.index],
        directed: rel.raw.directed ?? true,
        look: rel.look,
      });
    }
  }
  return [...bundles.values()];
}

/** How much thicker a bundle is drawn than a single relationship. */
export function bundleScale(count: number): number {
  return 1 + Math.log2(Math.max(1, count)) * 0.45;
}

/**
 * Keeps the links within a budget by merging them upward. The deepest open
 * containers give up their inner detail first, and among those of one depth
 * the busiest first: every link that ends inside such a container is drawn as
 * ending on the container itself, so links between the same two containers
 * become one thick link. Quiet corners of the map keep their individual links.
 * Returns the same array when it already fits.
 */
export function withinBudget(world: World, visible: Visible, fine: Bundle[], budget = LINK_BUDGET): Bundle[] {
  if (fine.length <= budget) return fine;
  const ids = [...visible.keys()];
  const index = new Map(ids.map((id, i) => [id, i]));
  const n = ids.length;
  const kinds = new Map<string, number>();
  const ea = new Int32Array(fine.length);
  const eb = new Int32Array(fine.length);
  const ek = new Int32Array(fine.length);
  const ends = new Int32Array(n);
  fine.forEach((bundle, i) => {
    ea[i] = index.get(bundle.a)!;
    eb[i] = index.get(bundle.b)!;
    if (!kinds.has(bundle.kind)) kinds.set(bundle.kind, kinds.size);
    ek[i] = kinds.get(bundle.kind)!;
  });
  // How many link ends lie inside each open container.
  const parent = new Int32Array(n).fill(-1);
  ids.forEach((id, i) => {
    const up = visible.get(id)!.parent;
    if (up != null) parent[i] = index.get(up)!;
  });
  for (let i = 0; i < fine.length; i++) {
    for (let at = parent[ea[i]!]!; at >= 0; at = parent[at]!) ends[at]!++;
    for (let at = parent[eb[i]!]!; at >= 0; at = parent[at]!) ends[at]!++;
  }
  // Deepest first, then busiest first. Visible is in top-down order, so a parent comes before its children.
  const order = ids
    .map((id, i) => ({ i, node: visible.get(id)! }))
    .filter((x) => x.node.expanded && ends[x.i]! > 0)
    .sort((x, y) => y.node.depth - x.node.depth || ends[y.i]! - ends[x.i]!)
    .map((x) => x.i);
  const rep = new Int32Array(n);
  const closed = new Uint8Array(n);
  /** Where each thing's links end once the first `count` containers of the order are merged. */
  const settle = (count: number) => {
    closed.fill(0);
    for (let c = 0; c < count; c++) closed[order[c]!] = 1;
    for (let i = 0; i < n; i++) {
      const up = parent[i]!;
      rep[i] = up < 0 ? i : rep[up] !== up ? rep[up]! : closed[up] ? up : i;
    }
  };
  const size = (count: number): number => {
    settle(count);
    const seen = new Set<number>();
    for (let i = 0; i < fine.length; i++) {
      const a = rep[ea[i]!]!;
      const b = rep[eb[i]!]!;
      if (a !== b) seen.add((a * n + b) * kinds.size + ek[i]!);
    }
    return seen.size;
  };
  // The smallest number of merged containers that fits. Merging more never adds links.
  let low = 1;
  let high = order.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (size(mid) <= budget) high = mid;
    else low = mid + 1;
  }
  settle(low);
  const out = new Map<string, Bundle>();
  fine.forEach((bundle, i) => {
    const ia = rep[ea[i]!]!;
    const ib = rep[eb[i]!]!;
    if (ia === ib) return;
    if (ia === ea[i] && ib === eb[i]) {
      out.set(bundle.key, bundle);
      return;
    }
    const key = `${ids[ia]}|${ids[ib]}|${bundle.kind}`;
    const into = out.get(key);
    if (into?.merged) {
      for (const rel of bundle.rels) into.rels.push(rel);
      into.directed ||= bundle.directed;
    } else {
      // A link drawn in full between the same two ends is folded in as well.
      out.set(key, { key, a: ids[ia]!, b: ids[ib]!, kind: bundle.kind, rels: [...(into?.rels ?? []), ...bundle.rels], directed: bundle.directed, look: bundle.look, merged: true });
    }
  });
  return [...out.values()];
}

/**
 * One thing's own links, at full detail. Used when the map's links are merged
 * and the reader picks something: its links come back one by one. `known` are
 * the keys already drawn, which are not repeated.
 */
export function detailEdges(world: World, visible: Visible, id: string, known: ReadonlySet<string>): Bundle[] {
  const out = new Map<string, Bundle>();
  // A rail's own taps are not fanned out as wires: there are thousands. Its users are marked instead.
  const rails = railsOf(world);
  for (const inner of [id, ...world.descendants(id)]) {
    for (const rel of world.relationshipsOf(inner)) {
      if (rails.has(rel.to) && rel.to === inner) continue;
      const a = nearestVisible(world, visible, rel.from);
      const b = nearestVisible(world, visible, rel.to);
      if (!a || !b || a === b || (a !== id && b !== id)) continue;
      if (world.isAncestor(a, b) || world.isAncestor(b, a)) continue;
      const key = `${a}|${b}|${rel.raw.kind}`;
      if (known.has(key)) continue;
      const bundle = out.get(key);
      if (bundle) {
        if (!bundle.rels.includes(rel.index)) bundle.rels.push(rel.index);
      } else out.set(key, { key, a, b, kind: rel.raw.kind, rels: [rel.index], directed: rel.raw.directed ?? true, look: rel.look, detail: true });
    }
  }
  return [...out.values()];
}
