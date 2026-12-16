// Boards on the chassis: where each board stands, on a small map.
//
// Inside a board, parts are placed by how work passes (circuit/small.ts). The
// chassis is a different problem. It holds a handful of big boards, and
// between them nearly everything talks to nearly everything in both
// directions, so there is no line to follow: what matters is that a cable is
// short. Boards that exchange the most stand side by side, the people stand
// beside the boards they use, and a shared service beside its heaviest user.
//
// With so few boards the best arrangement can simply be looked for. A
// candidate is an order of the boards and a width for the chassis: the boards
// are set down one after another, each as far back and then as far left as it
// fits (a skyline packing, the way boxes are stacked against a wall), so
// boards of very different sizes still close up. Its price is the cable it needs:
//
//   cable      for every pair, how much they exchange times the gap between them
//   direction  work that would run right to left, or bottom to top, costs extra,
//              so who starts (people) ends up on the left and who is called on the right
//   shape      the chassis aims for the same width over depth as a board does
//   side       a board holding outside services is priced by how far it stands
//              from the right edge, one holding people or entry points by how far
//              from the left (`Item.side`), so calls leave the map on the right
//
// Up to `CHASSIS.exhaustive` boards every order is tried. Above that the
// search starts from the order by signal flow and swaps boards while it helps.
// Nothing is random: the same atlas always gives the same chassis.
import { netEdges } from "../layout/line";
import type { ArrangeContext, Item, Vec3 } from "../layout/types";
import { flow, PLACERS, SMALL } from "./small";

export const CHASSIS = {
  /** Up to this many boards, every order is tried. */
  exhaustive: 6,
  /** How many chassis widths are tried for each order, from the widest board to all boards in one row. */
  widths: 8,
  /** Share of a pair's centre distance added to the gap between them, so neighbours also line up. */
  centre: 0.15,
  /** Price of a unit of work running against the reading direction, per unit of distance. */
  against: 0.5,
  /** Price of chassis size, and of missing the aimed-for shape, against cable length. */
  size: 2.5,
  shape: 0.6,
  /** Target width-over-depth aspect for the chassis (independent from board aspect). */
  aspect: 1.0,
  /** Minimum fractional cost improvement needed to abandon the atlas board order. */
  sticky: 0.05,
  /** Price of a board that leans to a side (`Item.side`) standing away from that edge, per unit of distance and of lean. 0 ignores the lean. */
  side: 2,
};

export interface TrafficOptions {
  aspect?: number;
  against?: number;
  sticky?: number;
}

export function traffic(items: Item[], ctx: ArrangeContext, opts?: TrafficOptions): Vec3[] {
  const n = items.length;
  if (n < 3 || !ctx.links.length) return flow(items, ctx);
  const index = new Map(items.map((item, i) => [item.id, i]));
  // What each pair exchanges, and which way more of it runs.
  interface Pair { a: number; b: number; weight: number; net: number }
  const pairs: Pair[] = [];
  const slot = new Map<number, number>();
  const pair = (a: number, b: number) => {
    const key = Math.min(a, b) * n + Math.max(a, b);
    let k = slot.get(key);
    if (k == null) {
      k = pairs.length;
      slot.set(key, k);
      pairs.push({ a: Math.min(a, b), b: Math.max(a, b), weight: 0, net: 0 });
    }
    return pairs[k]!;
  };
  for (const l of ctx.links) {
    const [a, b] = [index.get(l.a), index.get(l.b)];
    if (a != null && b != null && a !== b) pair(a, b).weight += l.weight;
  }
  // Work passing both ways counts as closeness too: two boards that call each other all day belong side by side.
  const passing = new Map<Pair, number>();
  for (const f of ctx.flows) {
    const [a, b] = [index.get(f.from), index.get(f.to)];
    if (a != null && b != null && a !== b) passing.set(pair(a, b), (passing.get(pair(a, b)) ?? 0) + f.weight);
  }
  for (const [p, weight] of passing) p.weight = Math.max(p.weight, weight);
  for (const e of netEdges(items, ctx.flows)) pair(e.from, e.to).net += e.from < e.to ? e.weight : -e.weight;
  if (!pairs.length) return flow(items, ctx);
  const total = pairs.reduce((sum, p) => sum + p.weight, 0);
  const footprint = Math.sqrt(items.reduce((sum, item) => sum + item.size[0] * item.size[2], 0));

  // Sizes along x and z, and the candidate being priced, as flat arrays: this runs many thousands of times.
  const size = [new Float64Array(items.map((item) => item.size[0])), new Float64Array(items.map((item) => item.size[2]))];
  const at = [new Float64Array(n), new Float64Array(n)];
  const gap = ctx.gap;
  // The skyline: how far forward the boards already reach, as runs along x.
  const edge = new Float64Array(n * 3 + 2);
  const reach = new Float64Array(n * 3 + 2);

  /** Set the boards of `order` down in a chassis `wide` across. */
  const lay = (order: number[], wide: number): void => {
    let runs = 1;
    edge[0] = 0;
    edge[1] = wide;
    reach[0] = 0;
    for (const i of order) {
      const [w, d] = [size[0]![i]! + gap, size[1]![i]! + gap];
      // The run to start at: where the board ends up furthest back, then furthest left.
      let [bestX, bestZ] = [0, Infinity];
      for (let r = 0; r < runs; r++) {
        const x = edge[r]!;
        if (x + w > wide + gap + 1e-9 && r > 0) break;
        let z = 0;
        for (let k = r; k < runs && edge[k]! < x + w - 1e-9; k++) z = Math.max(z, reach[k]!);
        if (z < bestZ - 1e-9) [bestX, bestZ] = [x, z];
      }
      at[0]![i] = bestX + size[0]![i]! / 2;
      at[1]![i] = bestZ + size[1]![i]! / 2;
      // Raise the skyline under the board: runs it covers are cut away, and it becomes a run of its own.
      const [x0, x1] = [bestX, bestX + w];
      const end = Math.max(edge[runs]!, x1);
      const next: [x: number, z: number][] = [];
      let set = false;
      for (let r = 0; r < runs; r++) {
        const [a, b, z] = [edge[r]!, edge[r + 1]!, reach[r]!];
        if (a < x0 - 1e-9) next.push([a, z]);
        if (b > x0 + 1e-9 && !set) {
          next.push([x0, bestZ + d]);
          set = true;
        }
        if (b > x1 + 1e-9) next.push([Math.max(a, x1), z]);
      }
      if (!set) next.push([x0, bestZ + d]);
      runs = next.length;
      next.forEach(([x, z], r) => {
        edge[r] = x;
        reach[r] = z;
      });
      edge[runs] = end;
    }
  };

  const targetAspect = opts?.aspect ?? CHASSIS.aspect;
  const againstCost = opts?.against ?? CHASSIS.against;
  const stickyMargin = opts?.sticky ?? CHASSIS.sticky;

  const lean = items.map((item) => item.side ?? 0);
  const leaning = SMALL.sides && CHASSIS.side > 0 && lean.some((v) => v !== 0);

  const price = (): number => {
    let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let i = 0; i < n; i++) {
      x0 = Math.min(x0, at[0]![i]! - size[0]![i]! / 2);
      x1 = Math.max(x1, at[0]![i]! + size[0]![i]! / 2);
      z0 = Math.min(z0, at[1]![i]! - size[1]![i]! / 2);
      z1 = Math.max(z1, at[1]![i]! + size[1]![i]! / 2);
    }
    let cost = 0;
    if (leaning) {
      for (let i = 0; i < n; i++) {
        const v = lean[i]!;
        if (!v) continue;
        // How far the board's own edge stands from the chassis edge it leans to. A lean of a quarter or more pulls
        // fully, so one part added to a board does not reorder the chassis.
        const away = v > 0 ? x1 - (at[0]![i]! + size[0]![i]! / 2) : at[0]![i]! - size[0]![i]! / 2 - x0;
        cost += CHASSIS.side * total * Math.min(1, Math.abs(v) * 4) * away;
      }
    }
    for (const p of pairs) {
      const ax = at[0]![p.a]! - at[0]![p.b]!;
      const az = at[1]![p.a]! - at[1]![p.b]!;
      const dx = Math.abs(ax);
      const dz = Math.abs(az);
      const apart = Math.max(0, dx - (size[0]![p.a]! + size[0]![p.b]!) / 2) + Math.max(0, dz - (size[1]![p.a]! + size[1]![p.b]!) / 2);
      cost += p.weight * (apart + CHASSIS.centre * (dx + dz));
      // `net` above zero: work runs from a to b, so b should be to the right of a, or below it.
      if (p.net) cost += againstCost * Math.abs(p.net) * (Math.max(0, ax * Math.sign(p.net)) + 0.5 * Math.max(0, az * Math.sign(p.net)));
    }
    const [w, d] = [x1 - x0, z1 - z0];
    return cost + total * (CHASSIS.size * Math.sqrt(w * d) + CHASSIS.shape * footprint * Math.abs(Math.log(w / d / targetAspect)));
  };

  // Chassis widths to try: from the widest board alone to every board in one row.
  const narrow = Math.max(...size[0]!);
  const wideAll = size[0]!.reduce((sum, w) => sum + w + gap, -gap);
  const widths = Array.from({ length: CHASSIS.widths }, (_, k) => narrow * Math.pow(wideAll / narrow, k / (CHASSIS.widths - 1)));
  let found = Infinity;
  const kept: Vec3[] = items.map(() => [0, 0, 0]);
  /** Try every chassis width for one order of the boards, and keep the cheapest seen so far. */
  const tryOrder = (order: number[], gate = 0): boolean => {
    let better = false;
    for (const wide of widths) {
      lay(order, wide);
      const cost = price();
      if (cost < found * (1 - gate) - 1e-9) {
        found = cost;
        better = true;
        for (let i = 0; i < n; i++) kept[i] = [at[0]![i]!, 0, at[1]![i]!];
      }
    }
    return better;
  };

  const order = items.map((_, i) => i);
  let best: Vec3[] = [];
  const save = () => (best = kept.map((p) => [...p] as Vec3));
  const restore = () => best.forEach((p, i) => (kept[i] = [...p] as Vec3));
  if (n <= CHASSIS.exhaustive) {
    // Seed with the atlas order first so small edits only reorder when clearly better (`sticky`).
    tryOrder(order);
    let gated = stickyMargin;
    const count = new Array<number>(n).fill(0);
    let i = 0;
    while (i < n) {
      if (count[i]! < i) {
        const j = i % 2 === 0 ? 0 : count[i]!;
        [order[j], order[i]] = [order[i]!, order[j]!];
        if (tryOrder(order, gated)) gated = 0;
        count[i]!++;
        i = 0;
      } else {
        count[i] = 0;
        i++;
      }
    }
  } else {
    // Too many orders to try them all. From a few starting orders, swap two boards for as long as that helps.
    const byFlow = flow(items, ctx);
    const weight = new Array<number>(n).fill(0);
    for (const p of pairs) {
      weight[p.a]! += p.weight;
      weight[p.b]! += p.weight;
    }
    const starts = [
      [...order].sort((a, b) => byFlow[a]![2] - byFlow[b]![2] || byFlow[a]![0] - byFlow[b]![0] || a - b),
      [...order].sort((a, b) => byFlow[a]![0] - byFlow[b]![0] || a - b),
      [...order].sort((a, b) => weight[b]! - weight[a]! || a - b),
      [...order].sort((a, b) => size[0]![b]! * size[1]![b]! - size[0]![a]! * size[1]![a]! || a - b),
    ];
    for (const start of starts) {
      // Each start climbs on its own; `found` keeps the best of them all.
      let here = Infinity;
      const climb = (o: number[]): boolean => {
        const before = found;
        found = here;
        const better = tryOrder(o);
        here = found;
        if (found > before - 1e-9) {
          found = before;
          if (better) restore();
        } else save();
        return better;
      };
      climb(start);
      for (let pass = 0, improved = true; improved && pass < 20; pass++) {
        improved = false;
        for (let a = 0; a < n; a++) {
          for (let b = a + 1; b < n; b++) {
            [start[a], start[b]] = [start[b]!, start[a]!];
            if (climb(start)) improved = true;
            else [start[a], start[b]] = [start[b]!, start[a]!];
          }
        }
      }
    }
  }
  return best.length ? best : kept;
}

PLACERS.traffic = traffic;
PLACERS.block = (items, ctx) =>
  traffic(
    items,
    { ...ctx, gap: Math.max(ctx.gap, SMALL.aisle) },
    { aspect: ctx.aspect ?? SMALL.aspect, against: Math.max(1.0, CHASSIS.against), sticky: 0 },
  );
