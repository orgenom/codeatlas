// Small and mid-size boards: how parts are placed when the map is below the
// floorplan's threshold (circuit/floorplan.ts FLOORPLAN_FROM).
//
// A small board is read, not surveyed, so it follows the rules a person
// drawing a schematic follows:
//
//   - Work enters on the left and leaves on the right. Parts are put in
//     columns by how far along they are, as in layout/line.ts.
//   - A part sits level with what it talks to, so most traces are straight.
//   - Parts with nothing to say to their neighbours do not get a column each:
//     they fill the short columns, so the board has no bare half.
//   - The channel between two columns is as wide as the traces that turn in it
//     need, and no wider.
//   - Connectors and sockets on the edges stand level with what they serve.
//
// `SMALL` holds every number. The tuner page (docs) drives the same object.
import { grid, row } from "../layout/arrangements";
import { line, lineOrder, netEdges } from "../layout/line";
import type { ArrangeContext, Item, Vec3 } from "../layout/types";

/** Places the working parts of one container: the same contract as an arrangement. `SMALL.placer` and `SMALL.chassis` name one. */
export type Placer = (items: Item[], ctx: ArrangeContext) => Vec3[];
/** By name. Not yet on the plugin API: a module adds one with `PLACERS.name = fn`. */
export const PLACERS: Record<string, Placer> = {};

export const SMALL = {
  /** `line` is the production line the factory uses. `flow` is the placement described above. */
  placer: "flow" as "line" | "flow" | (string & {}),
  /** How boards are placed on the chassis: `traffic` looks for the shortest cables (circuit/chassis.ts), `flow` treats them like parts. */
  chassis: "traffic" as "traffic" | "flow" | (string & {}),
  /** Space between neighbours in a column. */
  gap: 0.3,
  /** Width of an empty channel between two columns. */
  aisle: 0.9,
  /** Extra channel width for each trace that turns in it. */
  lane: 0.1,
  /** Width over depth a container aims for. A column deeper than this allows is split in two. */
  aspect: 1.6,
  /** Break a long strip into rows that all read left to right: off, rows starting at the left, or centred rows. */
  wrap: "left" as false | "left" | "centre",
  /** Room between a zone's outline and its parts, and between a board's edge and its zones. */
  zonePad: 0.35,
  boardPad: 0.7,
  /** Room between boards, in gaps: cables run here. */
  boardGap: 2.5,
  /** Edge connectors stand level with what they serve, not centred in atlas order. */
  alignEdges: true,
  /** A row of edge parts longer than the board's own parts is folded into up to this many lines. 1: never. */
  fold: 3,
  /** When a board breaks into rows, try shallower columns too and keep the placement that covers the least floor. */
  pack: false,
  /** How much a crossing per link counts against a placement when placements are compared. */
  tangle: 0.5,
  /** Every container keeps the outline it has when everything is open, so opening one moves nothing (circuit/footprint.ts). */
  hold: true,
  /** Draw a link that runs right to left in tinned copper, so loops and answers stand out from the flow. */
  feedback: true,
  /** Datastores and their tables stand along the front edge, the way ground is drawn at the bottom. */
  storesBelow: false,
  /** A part this many others link to becomes a rail with no wires drawn to it. 0: never. */
  railFrom: 8,
  /** `trace` gives every link a path of its own on the grid. `bus` is the big-map router: links between two zones share one trunk (circuit/bus.ts). */
  router: "bus" as "trace" | "bus",
  /** Cut a board round what it carries, so its bare corners go (circuit/cut.ts). Off: every board is its whole rectangle. */
  cut: true,
  /** Router: cost of a turn, of a cell another trace uses, and of leaving by the west or entering by the east. */
  turn: 5,
  shared: 0.25,
  facing: 2,
  /** Route short links first, so they are straight and long ones go round. */
  shortFirst: true,
  /** A module draws as the part for what it is for, how sensitive, generated or bought in, how hot (circuit/role.ts). Off: every module is the same chip. */
  roles: true,
  /** A small board carries a title block (name, version, date, parts, revision) and a gold edge finger per link off it. */
  titleBlock: true,
  /** Guard the achieved open board outline into [bandMin, bandMax] using layout-only aspect candidates. */
  bandGuard: true,
  bandMin: 0.95,
  bandMax: 2.2,
  /**
   * A zone or board holding outside services stands in the last column, at the right where calls leave, and one
   * holding people or entry points in the first (`Item.side`). Off: only work passing decides.
   */
  sides: true,
  /**
   * How an atlas's own arrangement hint (`layout.arrangement` ring, grid, layers) is placed: `flow` as before
   * round 22 (ring and grid by how work passes, layers as a row), `placers` with the archetype placers of the same
   * name (a ring as a block, a grid as a grid, layers as bands). Computed archetypes always use the placers.
   */
  hints: "flow" as "flow" | "placers",
  /** Allow the topology block archetype at repository roots (default false keeps roots in flow/regions). */
  blockAtRoots: false,
};
export type Small = typeof SMALL;
export const SMALL_DEFAULT: Small = { ...SMALL };

/**
 * Centres as close to `want` as possible, in the given order, never closer than
 * `sep[i]` to the one before. Least squares, by pooling neighbours that would overlap.
 */
export function spread(want: number[], sep: number[]): number[] {
  const n = want.length;
  // Work in offsets: y_i = z_i - sum(sep up to i) must be non-decreasing.
  const shift: number[] = [];
  let run = 0;
  for (let i = 0; i < n; i++) shift.push((run += i ? sep[i]! : 0));
  const blocks: { sum: number; count: number }[] = [];
  for (let i = 0; i < n; i++) {
    blocks.push({ sum: want[i]! - shift[i]!, count: 1 });
    while (blocks.length > 1) {
      const b = blocks[blocks.length - 1]!;
      const a = blocks[blocks.length - 2]!;
      if (a.sum / a.count <= b.sum / b.count) break;
      a.sum += b.sum;
      a.count += b.count;
      blocks.pop();
    }
  }
  const out: number[] = [];
  for (const block of blocks) for (let k = 0; k < block.count; k++) out.push(block.sum / block.count + shift[out.length]!);
  return out;
}

export function flow(items: Item[], ctx: ArrangeContext, knobs: Small = SMALL): Vec3[] {
  const n = items.length;
  if (n === 0) return [];
  if (n === 1) return [[0, 0, 0]];
  const gap = ctx.gap;
  const depth = (i: number) => items[i]!.size[2];
  const width = (i: number) => items[i]!.size[0];
  const edges = netEdges(items, ctx.flows);
  const lean = items.map((item) => ctx.bias.get(item.id) ?? 0);

  // How deep a column may be: the container aims for `aspect` (pinned by ctx.aspect when guarded).
  const targetAspect = ctx.aspect ?? knobs.aspect;
  const area = items.reduce((sum, item) => sum + (item.size[0] + knobs.aisle) * (item.size[2] + gap), 0);
  const deepest = Math.max(...items.map((item) => item.size[2]));
  const limit = Math.max(deepest, Math.sqrt(area / targetAspect) * 1.15);

  // Stages, as in the production line: as far left as inputs allow, then pulled right against what they feed.
  const stage = new Array<number>(n).fill(0);
  const linked = new Array<boolean>(n).fill(false);
  let forward = edges;
  if (edges.length) {
    const order = lineOrder(n, edges, lean);
    const position = new Array<number>(n);
    order.forEach((item, k) => (position[item] = k));
    forward = edges.map((e) => (position[e.from]! < position[e.to]! ? e : { from: e.to, to: e.from, weight: e.weight }));
    for (const e of forward) linked[e.from] = linked[e.to] = true;
    for (const item of order) for (const e of forward) if (e.from === item) stage[e.to] = Math.max(stage[e.to]!, stage[item]! + 1);
    for (const item of [...order].reverse()) {
      let next = Infinity;
      for (const e of forward) if (e.from === item) next = Math.min(next, stage[e.to]!);
      if (next !== Infinity) stage[item] = Math.max(stage[item]!, next - 1);
    }
  }
  let last = Math.max(...stage);
  const loose = items.map((_, i) => i).filter((i) => !linked[i]);
  if (!edges.length) {
    // Nothing says which way work passes: as many columns as the shape asks for.
    const total = items.reduce((sum, item) => sum + item.size[2] + gap, 0);
    last = Math.max(0, Math.min(n, Math.round(total / limit)) - 1);
    if (last === 0 && !ctx.links.length) return catalogGrid(items, ctx);
  }
  const load = new Array<number>(last + 1).fill(0);
  for (let i = 0; i < n; i++) if (linked[i]) load[stage[i]!]! += depth(i) + gap;
  // A part with no link here stands where it serves the outside (intake first, output last), or else in the shortest column.
  for (const i of [...loose].sort((a, b) => depth(b) - depth(a) || a - b)) {
    let best = 0;
    if (lean[i]! < 0 && edges.length) best = 0;
    else if (lean[i]! > 0 && edges.length) best = last;
    else for (let s = 1; s <= last; s++) if (load[s]! < load[best]! - 1e-9) best = s;
    stage[i] = best;
    load[best]! += depth(i) + gap;
  }
  // Calls leave on the right and work arrives on the left, whatever else the flow says.
  if (knobs.sides && last > 0) {
    for (let i = 0; i < n; i++) {
      const side = items[i]!.side ?? 0;
      if (side > 0) stage[i] = last;
      else if (side < 0) stage[i] = 0;
    }
  }

  // Neighbours, for ordering and for standing level. Closeness without direction counts a little.
  const near: { other: number; weight: number }[][] = Array.from({ length: n }, () => []);
  for (const e of forward) {
    near[e.from]!.push({ other: e.to, weight: e.weight });
    near[e.to]!.push({ other: e.from, weight: e.weight });
  }
  const index = new Map(items.map((item, i) => [item.id, i]));
  for (const l of ctx.links) {
    const [a, b] = [index.get(l.a), index.get(l.b)];
    if (a == null || b == null || a === b) continue;
    near[a]!.push({ other: b, weight: l.weight * 0.25 });
    near[b]!.push({ other: a, weight: l.weight * 0.25 });
  }

  /** The placement when no column may be deeper than `limit`. */
  let rowsBuilt = 1;
  const build = (limit: number): Vec3[] => {
    // Columns; one that is too deep is split into lanes side by side.
    interface Lane { members: number[]; stage: number }
    const lanes: Lane[] = [];
    const laneOf = new Array<number>(n).fill(0);
    const z = new Array<number>(n).fill(0);
    const columns: number[][] = Array.from({ length: last + 1 }, () => []);
    for (let i = 0; i < n; i++) columns[stage[i]!]!.push(i);
    const want = (i: number) => {
      let sum = 0;
      let total = 0;
      for (const { other, weight } of near[i]!) {
        if (laneOf[other] === laneOf[i]) continue;
        sum += z[other]! * weight;
        total += weight;
      }
      // A part with nobody to stand level with drifts slowly to the middle.
      return total ? sum / total : z[i]! * 0.9;
    };
    const settle = (lane: Lane, wanted: Map<number, number>) => {
      lane.members.sort((a, b) => wanted.get(a)! - wanted.get(b)! || a - b);
      const placed = spread(lane.members.map((i) => wanted.get(i)!), lane.members.map((i, k) => (k ? (depth(lane.members[k - 1]!) + depth(i)) / 2 + gap : 0)));
      lane.members.forEach((i, k) => (z[i] = placed[k]!));
    };
    columns.forEach((column, s) => {
      if (!column.length) return;
      const total = column.reduce((sum, i) => sum + depth(i) + gap, -gap);
      const count = Math.max(1, Math.ceil(total / limit - 0.15));
      const per = Math.ceil(column.length / count);
      for (let l = 0; l < count; l++) {
        const members = column.slice(l * per, (l + 1) * per);
        if (!members.length) continue;
        members.forEach((i) => (laneOf[i] = lanes.length));
        const lane = { members, stage: s };
        lanes.push(lane);
        let cursor = 0;
        const start = new Map(members.map((i) => [i, (cursor += depth(i) + gap) - depth(i) / 2]));
        settle(lane, new Map(members.map((i) => [i, start.get(i)! - cursor / 2])));
      }
    });
    // Parts that stand level with each other can walk off together, sweep after sweep, and leave a
    // part with nobody far behind at the middle: so after each sweep they are brought back round it.
    const tied = Array.from({ length: n }, (_, i) => near[i]!.length > 0);
    const anyTied = tied.some(Boolean);
    // An odd count, so the last sweep runs left to right and each part ends level with what feeds it.
    for (let sweep = 0; sweep < 25; sweep++) {
      for (const lane of sweep % 2 === 0 ? lanes : [...lanes].reverse()) settle(lane, new Map(lane.members.map((i) => [i, want(i)])));
      if (!anyTied) continue;
      let [sum, count] = [0, 0];
      for (let i = 0; i < n; i++) if (tied[i]) [sum, count] = [sum + z[i]!, count + 1];
      for (let i = 0; i < n; i++) if (tied[i]) z[i]! -= sum / count;
    }

    // Columns along x. A channel is as wide as the traces that turn in it need.
    const turning = new Array<number>(lanes.length).fill(0);
    for (const e of forward) {
      const [a, b] = [laneOf[e.from]!, laneOf[e.to]!];
      if (a === b) continue;
      const level = Math.abs(z[e.from]! - z[e.to]!) < Math.min(depth(e.from), depth(e.to)) / 2;
      if (!level || Math.abs(a - b) > 1) for (let k = Math.min(a, b); k < Math.max(a, b); k++) turning[k]! += 1;
    }
    const out: Vec3[] = new Array(n);
    const widest = lanes.map((lane) => Math.max(...lane.members.map(width)));
    const channel = lanes.map((lane, k) => (lanes[k + 1]?.stage === lane.stage ? gap : knobs.aisle + knobs.lane * Math.min(8, turning[k]!)));
    const near0 = lanes.map((lane) => Math.min(...lane.members.map((i) => z[i]! - depth(i) / 2)));
    const far0 = lanes.map((lane) => Math.max(...lane.members.map((i) => z[i]! + depth(i) / 2)));

    // A long strip is hard to read and wastes the board. It is broken into rows
    // the way text is: every row runs left to right, and the next starts below
    // on the left. A row never breaks inside a stage.
    const length = widest.reduce((sum, w, k) => sum + w + (k < lanes.length - 1 ? channel[k]! : 0), 0);
    const rowGap = knobs.aisle + knobs.lane * 2;
    const span = Math.max(...far0) - Math.min(...near0) + rowGap;
    const autoRows = Math.max(1, Math.round(Math.sqrt(length / (targetAspect * span))));
    const rowCount = ctx.rows != null ? Math.max(1, Math.round(ctx.rows)) : knobs.wrap ? autoRows : 1;
    // Where the rows break: between stages, so that the longest row is as short as it can be. Rows of
    // about the same length leave no bare corner beside a short last row.
    const blocks: number[][] = [];
    lanes.forEach((lane, k) => (k === 0 || lanes[k - 1]!.stage !== lane.stage ? blocks.push([k]) : blocks[blocks.length - 1]!.push(k)));
    const blockWidth = blocks.map((block) => block.reduce((sum, k, j) => sum + widest[k]! + (j < block.length - 1 ? channel[k]! : 0), 0));
    /** Width of a row holding blocks i..j-1. */
    const rowOf = (i: number, j: number) => {
      let sum = 0;
      for (let k = i; k < j; k++) sum += blockWidth[k]! + (k < j - 1 ? channel[blocks[k]![blocks[k]!.length - 1]!]! : 0);
      return sum;
    };
    const count = Math.min(rowCount, blocks.length);
    // best[r][j]: the longest row when the first j blocks stand in r rows, and where the last of those rows starts.
    const best: { worst: number; from: number }[][] = Array.from({ length: count + 1 }, () => Array.from({ length: blocks.length + 1 }, () => ({ worst: Infinity, from: 0 })));
    best[0]![0] = { worst: 0, from: 0 };
    for (let r = 1; r <= count; r++) {
      for (let j = r; j <= blocks.length; j++) {
        for (let i = r - 1; i < j; i++) {
          const worst = Math.max(best[r - 1]![i]!.worst, rowOf(i, j));
          if (worst < best[r]![j]!.worst - 1e-9) best[r]![j] = { worst, from: i };
        }
      }
    }
    rowsBuilt = count;
    const rows: number[][] = [];
    for (let r = count, j = blocks.length; r >= 1; r--) {
      const i = best[r]![j]!.from;
      rows.unshift(blocks.slice(i, j).flat());
      j = i;
    }
    let front = 0;
    for (const row of rows) {
      const near = Math.min(...row.map((k) => near0[k]!));
      const far = Math.max(...row.map((k) => far0[k]!));
      let x = 0;
      for (const k of row) {
        for (const i of lanes[k]!.members) out[i] = [x + widest[k]! / 2, 0, front + z[i]! - near];
        x += widest[k]! + channel[k]!;
      }
      front += far - near + rowGap;
    }
    // Rows are centred on each other, so a short last row sits under the middle.
    const rowWidth = rows.map((row) => row.reduce((sum, k, j) => sum + widest[k]! + (j < row.length - 1 ? channel[k]! : 0), 0));
    const full = Math.max(...rowWidth);
    rows.forEach((row, r) => {
      if (knobs.wrap !== "centre") return;
      for (const k of row) for (const i of lanes[k]!.members) out[i]![0] += (full - rowWidth[r]!) / 2;
    });
    return out;
  };

  // A board broken into rows is deeper than its columns were allowed for, so shallower columns are
  // tried too, and the placement that covers the least floor in the shape asked for is kept.
  const floor = (at: Vec3[]): number => {
    let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
    at.forEach((p, i) => {
      x0 = Math.min(x0, p[0] - width(i) / 2);
      x1 = Math.max(x1, p[0] + width(i) / 2);
      z0 = Math.min(z0, p[2] - depth(i) / 2);
      z1 = Math.max(z1, p[2] + depth(i) / 2);
    });
    // Links drawn straight from part to part that would cross: a cheap stand-in for how tangled the traces will be.
    let crossing = 0;
    const side = (p: Vec3, q: Vec3, r: Vec3) => (q[0] - p[0]) * (r[2] - p[2]) - (q[2] - p[2]) * (r[0] - p[0]);
    for (let i = 0; i < forward.length; i++) {
      for (let j = i + 1; j < forward.length; j++) {
        const [a, b, c, d] = [at[forward[i]!.from]!, at[forward[i]!.to]!, at[forward[j]!.from]!, at[forward[j]!.to]!];
        if (side(c, d, a) * side(c, d, b) < -1e-9 && side(a, b, c) * side(a, b, d) < -1e-9) crossing++;
      }
    }
    const shape = 1 + 0.25 * Math.abs(Math.log((x1 - x0) / (z1 - z0) / targetAspect));
    return (x1 - x0) * (z1 - z0) * shape * (1 + knobs.tangle * (crossing / Math.max(1, forward.length)));
  };
  let chosen = build(limit);
  if (knobs.pack && rowsBuilt > 1) {
    for (const share of [0.75, 0.55]) {
      if (limit * share < deepest) continue;
      const tried = build(limit * share);
      // Only when it clearly helps: the first placement is the one that reads best.
      if (floor(tried) < floor(chosen) * 0.9) chosen = tried;
    }
  }
  return chosen;
}

/** Catalog grid ordered alphabetically by display name (stable across regenerations). */
export function catalogGrid(items: Item[], ctx: ArrangeContext): Vec3[] {
  if (items.length <= 1) return grid(items, ctx);
  const sorted = items
    .map((item, i) => ({ item, i, key: (item.name ?? item.id).toLowerCase() }))
    .sort((a, b) => a.key.localeCompare(b.key) || a.item.id.localeCompare(b.item.id));
  const placed = grid(sorted.map((s) => s.item), ctx);
  const out: Vec3[] = new Array(items.length);
  sorted.forEach((s, k) => (out[s.i] = placed[k]!));
  return out;
}

/** Declared layer groups placed as ordered columns left to right, aligned by barycentre. */
export function bands(items: Item[], ctx: ArrangeContext): Vec3[] {
  const n = items.length;
  if (n <= 1) return row(items, ctx);
  const distinct = new Set(items.map((it) => it.band).filter((b): b is number => b != null));
  if (distinct.size < 2) return row(items, ctx);

  const index = new Map(items.map((it, i) => [it.id, i]));
  const adj: { other: number; weight: number }[][] = Array.from({ length: n }, () => []);
  for (const e of ctx.flows) {
    const [a, b] = [index.get(e.from), index.get(e.to)];
    if (a != null && b != null && a !== b) {
      adj[a]!.push({ other: b, weight: e.weight });
      adj[b]!.push({ other: a, weight: e.weight });
    }
  }
  for (const l of ctx.links) {
    const [a, b] = [index.get(l.a), index.get(l.b)];
    if (a != null && b != null && a !== b) {
      adj[a]!.push({ other: b, weight: l.weight * 0.25 });
      adj[b]!.push({ other: a, weight: l.weight * 0.25 });
    }
  }

  const fallbackBand = Math.max(...distinct);
  const bandOf = new Array<number>(n);
  items.forEach((it, i) => {
    if (it.band != null) {
      bandOf[i] = it.band;
      return;
    }
    let [sum, total] = [0, 0];
    for (const nb of adj[i]!) {
      const b = items[nb.other]!.band;
      if (b != null) {
        sum += b * nb.weight;
        total += nb.weight;
      }
    }
    bandOf[i] = total ? Math.round(sum / total) : fallbackBand;
  });

  const bandIds = [...new Set(bandOf)].sort((a, b) => a - b);
  const gap = ctx.gap;
  const targetAspect = ctx.aspect ?? SMALL.aspect;
  const area = items.reduce((s, it) => s + (it.size[0] + SMALL.aisle) * (it.size[2] + gap), 0);
  const deepest = Math.max(...items.map((it) => it.size[2]));
  const limit = Math.max(deepest, Math.sqrt(area / targetAspect) * 1.15);

  interface Lane { members: number[]; band: number }
  const lanes: Lane[] = [];
  const laneOf = new Array<number>(n).fill(0);
  const z = new Array<number>(n).fill(0);
  const depth = (i: number) => items[i]!.size[2];
  const width = (i: number) => items[i]!.size[0];

  for (const b of bandIds) {
    const col = items.map((_, i) => i).filter((i) => bandOf[i] === b);
    const total = col.reduce((s, i) => s + depth(i) + gap, -gap);
    const count = Math.max(1, Math.ceil(total / limit - 0.15));
    const per = Math.ceil(col.length / count);
    for (let l = 0; l < count; l++) {
      const members = col.slice(l * per, (l + 1) * per);
      if (!members.length) continue;
      members.forEach((i) => (laneOf[i] = lanes.length));
      lanes.push({ members, band: b });
      let cursor = 0;
      members.forEach((i) => {
        z[i] = (cursor += depth(i) + gap) - depth(i) / 2;
      });
      members.forEach((i) => (z[i]! -= cursor / 2));
    }
  }

  const settle = (lane: Lane) => {
    const wanted = new Map<number, number>();
    for (const i of lane.members) {
      let [sum, total] = [0, 0];
      for (const { other, weight } of adj[i]!) {
        if (laneOf[other] === laneOf[i]) continue;
        sum += z[other]! * weight;
        total += weight;
      }
      wanted.set(i, total ? sum / total : z[i]! * 0.9);
    }
    lane.members.sort((a, b) => wanted.get(a)! - wanted.get(b)! || a - b);
    const placed = spread(
      lane.members.map((i) => wanted.get(i)!),
      lane.members.map((i, k) => (k ? (depth(lane.members[k - 1]!) + depth(i)) / 2 + gap : 0)),
    );
    lane.members.forEach((i, k) => (z[i] = placed[k]!));
  };
  for (let sweep = 0; sweep < 9; sweep++) {
    for (const lane of sweep % 2 === 0 ? lanes : [...lanes].reverse()) settle(lane);
  }

  const aisle = SMALL.aisle * 1.6;
  const widest = lanes.map((lane) => Math.max(...lane.members.map(width)));
  const channel = lanes.map((lane, k) => (lanes[k + 1]?.band === lane.band ? gap : aisle));
  const near0 = lanes.map((lane) => Math.min(...lane.members.map((i) => z[i]! - depth(i) / 2)));
  const far0 = lanes.map((lane) => Math.max(...lane.members.map((i) => z[i]! + depth(i) / 2)));

  // Group lanes by band so wrapping (when total aspect > 2.5 or pinned rows) never splits a band.
  const blocks: number[][] = [];
  lanes.forEach((lane, k) =>
    k === 0 || lanes[k - 1]!.band !== lane.band ? blocks.push([k]) : blocks[blocks.length - 1]!.push(k),
  );
  const fullW = widest.reduce((s, w, k) => s + w + (k < lanes.length - 1 ? channel[k]! : 0), 0);
  const fullD = Math.max(...far0) - Math.min(...near0);
  const wantRows = ctx.rows != null ? Math.min(blocks.length, Math.max(1, Math.round(ctx.rows))) : fullD > 0 && fullW / fullD > 2.5 && blocks.length >= 4 ? 2 : 1;
  const rows: number[][] = [];
  const perRow = Math.ceil(blocks.length / wantRows);
  for (let r = 0; r < wantRows; r++) {
    const slice = blocks.slice(r * perRow, (r + 1) * perRow).flat();
    if (slice.length) rows.push(slice);
  }

  const out: Vec3[] = new Array(n);
  let front = 0;
  for (const r of rows) {
    const near = Math.min(...r.map((k) => near0[k]!));
    const far = Math.max(...r.map((k) => far0[k]!));
    let x = 0;
    for (const k of r) {
      for (const i of lanes[k]!.members) out[i] = [x + widest[k]! / 2, 0, front + z[i]! - near];
      x += widest[k]! + channel[k]!;
    }
    front += far - near + aisle;
  }
  return out;
}

PLACERS.line = line;
PLACERS.flow = (items, ctx) => flow(items, ctx);
PLACERS.grid = catalogGrid;
PLACERS.bands = bands;
PLACERS.strip = (items, ctx) =>
  flow(items, ctx, { ...SMALL, aspect: 4, wrap: ctx.rows || items.length > 7 ? "left" : false });
