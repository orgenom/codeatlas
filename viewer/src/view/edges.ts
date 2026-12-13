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

/**
 * A world's links and tree as plain numbers, so bundling them is arithmetic. A huge map has hundreds
 * of thousands of links and they are bundled again each time a zone opens; ids as strings would be
 * hashed and walked up the tree on every one. Made once per world, and again if a child atlas adds to it.
 */
interface LinkIndex {
  stamp: string;
  /** Entity id to its number, in the order of `world.entities`. */
  entity: Map<string, number>;
  /** Each entity's parent, or -1. */
  parent: Int32Array;
  /** Each link's two ends as entity numbers (-1 for an end that is no entity) and its kind as a number. */
  from: Int32Array;
  to: Int32Array;
  kind: Int32Array;
  kinds: number;
}
const linkIndexes = new WeakMap<World, LinkIndex>();

function linkIndex(world: World): LinkIndex {
  const stamp = `${world.relationships.length}|${world.entities.size}`;
  const kept = linkIndexes.get(world);
  if (kept?.stamp === stamp) return kept;
  const entity = new Map<string, number>();
  for (const id of world.entities.keys()) entity.set(id, entity.size);
  const parent = new Int32Array(entity.size).fill(-1);
  let at = 0;
  for (const node of world.entities.values()) parent[at++] = (node.parent ? entity.get(node.parent) : undefined) ?? -1;
  const count = world.relationships.length;
  const from = new Int32Array(count);
  const to = new Int32Array(count);
  const kind = new Int32Array(count);
  const kinds = new Map<string, number>();
  world.relationships.forEach((rel, i) => {
    from[i] = entity.get(rel.from) ?? -1;
    to[i] = entity.get(rel.to) ?? -1;
    let k = kinds.get(rel.raw.kind);
    if (k === undefined) kinds.set(rel.raw.kind, (k = kinds.size));
    kind[i] = k;
  });
  const made = { stamp, entity, parent, from, to, kind, kinds: kinds.size };
  linkIndexes.set(world, made);
  return made;
}

export function bundleEdges(world: World, visible: Visible): Bundle[] {
  const index = linkIndex(world);
  const entities = index.entity.size;
  // What is on screen, numbered in the order of `visible`: a seat is where a link's end can be drawn.
  const seats = visible.size;
  const seatId: string[] = new Array(seats);
  const seatEntity = new Int32Array(seats);
  const seatParent = new Int32Array(seats);
  const seatDepth = new Int32Array(seats);
  const seatOf = new Int32Array(entities).fill(-1);
  let seat = 0;
  for (const node of visible.values()) {
    const entity = index.entity.get(node.id) ?? -1;
    seatId[seat] = node.id;
    seatEntity[seat] = entity;
    seatDepth[seat] = node.depth;
    // A parent is on screen before its children (view/visible.ts), so it has its seat by now.
    seatParent[seat] = node.parent == null ? -1 : seatOf[index.entity.get(node.parent) ?? -1] ?? -1;
    if (entity >= 0) seatOf[entity] = seat;
    seat++;
  }
  // Links to a rail are taps, not wires (view/rails.ts). A picked thing gets its own back in `detailEdges`.
  const rail = new Uint8Array(entities);
  for (const id of railsOf(world).keys()) {
    const entity = index.entity.get(id);
    if (entity !== undefined) rail[entity] = 1;
  }
  // The seat each entity's links are drawn at: its own, or its nearest ancestor's that has one. -2 is not looked up yet.
  const drawn = new Int32Array(entities).fill(-2);
  const drawnAt = (entity: number): number => {
    if (entity < 0) return -1;
    let found = drawn[entity]!;
    if (found !== -2) return found;
    found = -1;
    for (let at = entity; at >= 0; at = index.parent[at]!) {
      if (seatOf[at]! >= 0) {
        found = seatOf[at]!;
        break;
      }
    }
    return (drawn[entity] = found);
  };
  /** Whether seat `a` holds seat `b` at any depth. */
  const holds = (a: number, b: number): boolean => {
    let at = b;
    for (let up = seatDepth[b]! - seatDepth[a]!; up > 0 && at >= 0; up--) at = seatParent[at]!;
    return at === a && a !== b;
  };

  const out: Bundle[] = [];
  // One table per kind of link, so a pair's key stays a small whole number (quick to look up) on all but the very largest maps.
  const bundles: Map<number, Bundle>[] = Array.from({ length: index.kinds }, () => new Map());
  const pairs: Map<number, Bundle | null>[] = Array.from({ length: index.kinds }, () => new Map());
  const { from, to, kind } = index;
  const rels = world.relationships;
  for (let i = 0; i < rels.length; i++) {
    const end = to[i]!;
    if (end >= 0 && rail[end]) continue;
    const start = from[i]!;
    const ia = drawnAt(start);
    const ib = drawnAt(end);
    if (ia < 0 || ib < 0 || ia === ib) continue;
    // A link written at a container that now stands open goes on to its door (view/doors.ts),
    // so whether each end is the very thing the link was written at is part of the pair.
    const own = (seatEntity[ia] === start ? 1 : 0) + (seatEntity[ib] === end ? 2 : 0);
    const plain = ia * seats + ib;
    const table = bundles[kind[i]!]!;
    // With neither end at a door the pair is the bundle. Otherwise what the pair comes to is the same
    // for every link between the two, so it is decided once.
    let bundle = own ? pairs[kind[i]!]!.get(plain * 4 + own) : table.get(plain);
    if (bundle === undefined) {
      bundle = null;
      // One end sits inside the other's open enclosure: nothing useful to draw.
      if (!holds(ia, ib) && !holds(ib, ia)) {
        let a = seatId[ia]!;
        let b = seatId[ib]!;
        let sa = ia;
        let sb = ib;
        if (own & 1 && visible.get(a)!.expanded) {
          a = throughDoor(world, visible, a, "out");
          sa = seatOf[index.entity.get(a)!]!;
        }
        if (own & 2 && visible.get(b)!.expanded) {
          b = throughDoor(world, visible, b, "in");
          sb = seatOf[index.entity.get(b)!]!;
        }
        const rel = rels[i]!;
        const final = sa * seats + sb;
        bundle = table.get(final) ?? null;
        if (!bundle) {
          bundle = { key: `${a}|${b}|${rel.raw.kind}`, a, b, kind: rel.raw.kind, rels: [], directed: rel.raw.directed ?? true, look: rel.look };
          table.set(final, bundle);
          out.push(bundle);
        }
      }
      // (A hidden pair with no door is not remembered: finding it hidden again is two short walks.)
      if (own) pairs[kind[i]!]!.set(plain * 4 + own, bundle);
    }
    if (bundle) bundle.rels.push(rels[i]!.index);
  }
  return out;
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
