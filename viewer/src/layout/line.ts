// The production line: the arrangement behind the `factory` strategy.
//
// The children of a container become stations along x. Work enters on the
// left and leaves on the right, so a relationship reads left to right and a
// flow's steps walk down the line. Stations that do the same stage of the work
// share a column and sit side by side along z.
//
// It is a small layered-graph layout, done in four steps:
//   1. pick a direction for every pair of stations from the links between them,
//   2. break cycles, so there is a first station and a last one,
//   3. give each station a stage (its column), as far left as its inputs allow,
//   4. order each column so links run straight and cross as little as possible.
//
// Nothing is random, so the same atlas always gives the same line.
import { grid } from "./arrangements";
import { arrangements, type Arrangement, type Item, type Vec3 } from "./types";

/** How much longer than deep a line may be before it is folded into rows. */
const FOLD_ASPECT = 1.7;

export interface Edge {
  from: number;
  to: number;
  weight: number;
}

/** Pick one direction per pair: whichever way more work passes. */
export function netEdges(items: Item[], flows: { from: string; to: string; weight: number }[]): Edge[] {
  const index = new Map(items.map((item, i) => [item.id, i]));
  const net = new Map<string, number>();
  for (const flow of flows) {
    const a = index.get(flow.from);
    const b = index.get(flow.to);
    if (a == null || b == null || a === b) continue;
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    net.set(key, (net.get(key) ?? 0) + (a < b ? flow.weight : -flow.weight));
  }
  const edges: Edge[] = [];
  for (const [key, weight] of net) {
    const [a, b] = key.split(",").map(Number) as [number, number];
    // A pair that passes work equally both ways still belongs together. It is
    // read in the order the atlas lists the two.
    edges.push(weight >= 0 ? { from: a, to: b, weight: Math.max(weight, 0.5) } : { from: b, to: a, weight: -weight });
  }
  return edges;
}

/**
 * An order of the stations in which as little work as possible runs backwards.
 * Sources go to the front, sinks to the back, and whatever is left is taken by
 * how much more it sends than it receives. Edges that still point backwards in
 * this order are the ones that get turned around.
 */
export function lineOrder(n: number, edges: Edge[], lean: number[]): number[] {
  const left = new Set<number>(Array.from({ length: n }, (_, i) => i));
  const out = new Array<number>(n).fill(0);
  const inn = new Array<number>(n).fill(0);
  for (const e of edges) {
    out[e.from]! += e.weight;
    inn[e.to]! += e.weight;
  }
  const front: number[] = [];
  const back: number[] = [];
  const take = (i: number, list: number[]) => {
    left.delete(i);
    list.push(i);
    for (const e of edges) {
      if (e.from === i && left.has(e.to)) inn[e.to]! -= e.weight;
      if (e.to === i && left.has(e.from)) out[e.from]! -= e.weight;
    }
  };
  while (left.size) {
    let moved = true;
    while (moved) {
      moved = false;
      for (const i of [...left]) {
        if (inn[i]! <= 1e-9 && out[i]! > 1e-9) {
          take(i, front);
          moved = true;
        } else if (out[i]! <= 1e-9) {
          // Sinks, and stations with no links left at all, go to the back.
          take(i, back);
          moved = true;
        }
      }
    }
    if (!left.size) break;
    let best = -1;
    let bestScore = -Infinity;
    for (const i of left) {
      const score = out[i]! - inn[i]! + lean[i]! * 1e-3;
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    take(best, front);
  }
  return [...front, ...back.reverse()];
}

/** Lay centres along one axis in order, each as close to where it wants to be as its neighbours allow. */
function pack(wanted: number[], sizes: number[], gap: number): number[] {
  const n = wanted.length;
  const at = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const least = i === 0 ? -Infinity : at[i - 1]! + (sizes[i - 1]! + sizes[i]!) / 2 + gap;
    at[i] = Math.max(wanted[i]!, least);
  }
  // Pushing only ever moves things one way, so slide the whole run back to balance it.
  let drift = 0;
  for (let i = 0; i < n; i++) drift += at[i]! - wanted[i]!;
  drift /= n || 1;
  return at.map((v) => v - drift);
}

export const line: Arrangement = (items, ctx) => {
  const n = items.length;
  if (n === 0) return [];
  if (n === 1) return [[0, 0, 0]];
  const edges = netEdges(items, ctx.flows);
  // With no direction to follow there is no line to draw, so fall back to shelves.
  if (!edges.length) return grid(items, ctx);

  const lean = items.map((item) => ctx.bias.get(item.id) ?? 0);
  const order = lineOrder(n, edges, lean);
  const position = new Array<number>(n);
  order.forEach((item, k) => (position[item] = k));
  const forward = edges.map((e) => (position[e.from]! < position[e.to]! ? e : { from: e.to, to: e.from, weight: e.weight }));

  // Stages. First as far left as the inputs allow, then anything with slack is
  // pulled right, up against what it feeds, so links stay short.
  const linked = new Array<boolean>(n).fill(false);
  for (const e of forward) linked[e.from] = linked[e.to] = true;
  const stage = new Array<number>(n).fill(0);
  for (const item of order) {
    for (const e of forward) if (e.from === item) stage[e.to] = Math.max(stage[e.to]!, stage[item]! + 1);
  }
  for (const item of [...order].reverse()) {
    let next = Infinity;
    for (const e of forward) if (e.from === item) next = Math.min(next, stage[e.to]!);
    if (next !== Infinity) stage[item] = Math.max(stage[item]!, next - 1);
  }
  const last = Math.max(...stage);
  // A station with no links inside this container is placed by what it does
  // for the outside: intake at the start of the line, output at the end.
  const loose = items.map((_, i) => i).filter((i) => !linked[i]);
  loose.forEach((i, k) => {
    if (lean[i]! < 0) stage[i] = 0;
    else if (lean[i]! > 0) stage[i] = last;
    else stage[i] = Math.round(((k + 0.5) / loose.length) * last);
  });

  // Columns, each ordered along z. Stations start in atlas order and are then
  // pulled towards the average of what they are linked to, a few sweeps each way.
  const columns: number[][] = Array.from({ length: last + 1 }, () => []);
  for (let i = 0; i < n; i++) columns[stage[i]!]!.push(i);
  const neighbours: { other: number; weight: number }[][] = Array.from({ length: n }, () => []);
  for (const e of forward) {
    neighbours[e.from]!.push({ other: e.to, weight: e.weight });
    neighbours[e.to]!.push({ other: e.from, weight: e.weight });
  }
  const index = new Map(items.map((item, i) => [item.id, i]));
  for (const l of ctx.links) {
    const a = index.get(l.a);
    const b = index.get(l.b);
    if (a == null || b == null || a === b) continue;
    // Closeness without direction counts a little, so related loose stations sit together.
    neighbours[a]!.push({ other: b, weight: l.weight * 0.25 });
    neighbours[b]!.push({ other: a, weight: l.weight * 0.25 });
  }

  // A column that would be much longer than the line is wide wraps into lanes.
  const cap = Math.max(4, Math.ceil(Math.sqrt(n) * 1.4));
  const z = new Array<number>(n).fill(0);
  const lane = new Array<number>(n).fill(0);
  const depth = (i: number) => items[i]!.size[2];
  const settle = (column: number[], wanted: (i: number) => number) => {
    column.sort((a, b) => wanted(a) - wanted(b) || a - b);
    const lanes = Math.ceil(column.length / cap);
    const per = Math.ceil(column.length / lanes);
    for (let l = 0; l < lanes; l++) {
      const run = column.slice(l * per, (l + 1) * per);
      const placed = pack(run.map(wanted), run.map(depth), ctx.gap);
      run.forEach((i, k) => {
        z[i] = placed[k]!;
        lane[i] = l;
      });
    }
  };
  for (const column of columns) {
    let cursor = 0;
    const start = new Map(column.map((i) => [i, (cursor += depth(i) + ctx.gap) - depth(i) / 2]));
    const middle = cursor / 2;
    settle(column, (i) => start.get(i)! - middle);
  }
  const pull = (i: number) => {
    let sum = 0;
    let total = 0;
    for (const { other, weight } of neighbours[i]!) {
      if (stage[other] === stage[i]) continue; // Same column: no pull, or the column would collapse.
      sum += z[other]! * weight;
      total += weight;
    }
    return total ? sum / total : z[i]!;
  };
  for (let sweep = 0; sweep < 8; sweep++) {
    const run = sweep % 2 === 0 ? columns : [...columns].reverse();
    for (const column of run) {
      const wanted = new Map(column.map((i) => [i, pull(i)]));
      settle(column, (i) => wanted.get(i)!);
    }
  }

  // Columns along x. The aisle between two stages is where the belts turn, so
  // it is wider than the gap between neighbours in a column.
  const aisle = Math.max(1.4, ctx.gap * 2.6);
  interface Column {
    /** Each station with its x offset from the column's left edge. */
    members: { item: number; dx: number }[];
    width: number;
    near: number;
    far: number;
  }
  const built: Column[] = [];
  for (const column of columns) {
    if (!column.length) continue;
    const lanes = Math.max(...column.map((i) => lane[i]!)) + 1;
    const members: Column["members"] = [];
    let width = 0;
    for (let l = 0; l < lanes; l++) {
      const run = column.filter((i) => lane[i] === l);
      const widest = Math.max(...run.map((i) => items[i]!.size[0]));
      for (const i of run) members.push({ item: i, dx: width + widest / 2 });
      width += widest + (l === lanes - 1 ? 0 : ctx.gap);
    }
    built.push({
      members,
      width,
      near: Math.min(...column.map((i) => z[i]! - depth(i) / 2)),
      far: Math.max(...column.map((i) => z[i]! + depth(i) / 2)),
    });
  }

  // A long line is folded, the way a real one doubles back across a hall: the
  // first row runs left to right, the next comes back right to left, and so
  // on. Without this a long chain of stages would be a strip too thin to read.
  const length = built.reduce((sum, c) => sum + c.width + aisle, -aisle);
  const span = Math.max(...built.map((c) => c.far)) - Math.min(...built.map((c) => c.near));
  const widest = Math.max(...built.map((c) => c.width));
  const ideal = Math.max(widest, Math.sqrt(length * (span + aisle) * FOLD_ASPECT));
  const rowCount = length > ideal * 1.35 ? Math.ceil(length / ideal) : 1;
  const perRow = length / rowCount;
  const rows: Column[][] = [[]];
  let filled = 0;
  for (const column of built) {
    const row = rows[rows.length - 1]!;
    if (row.length && rows.length < rowCount && filled + column.width / 2 > perRow) {
      rows.push([column]);
      filled = column.width + aisle;
    } else {
      row.push(column);
      filled += column.width + aisle;
    }
  }
  const rowLength = (row: Column[]) => row.reduce((sum, c) => sum + c.width + aisle, -aisle);
  const longest = Math.max(...rows.map(rowLength));

  const out: Vec3[] = new Array(n);
  let front = 0;
  rows.forEach((row, r) => {
    const near = Math.min(...row.map((c) => c.near));
    const far = Math.max(...row.map((c) => c.far));
    const back = r % 2 === 1; // Odd rows run right to left, so the line turns at the end of each row.
    let x = back ? longest : 0;
    for (const column of row) {
      const left = back ? x - column.width : x;
      for (const { item, dx } of column.members) out[item] = [left + dx, 0, front + z[item]! - near];
      x += (column.width + aisle) * (back ? -1 : 1);
    }
    front += far - near + aisle * 1.6;
  });
  return out;
};

arrangements.register("line", line);
