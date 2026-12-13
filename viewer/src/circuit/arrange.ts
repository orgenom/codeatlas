// How components sit on a board. The working parts are placed left to right
// by how work passes (layout/line.ts, or circuit/small.ts on a small board).
// Around them, some kinds of part go where they go on a real board:
//
//   in       connectors others plug into: down the left edge, where work arrives
//   out      sockets for outside services: down the right edge, where calls leave
//   service  tests, tooling and CI: a strip along the front edge, attached to
//            the board but not part of the running circuit
//   rail     something most parts use: a bus bar along the back edge, as power
//            is drawn along the top of a schematic
//   store    datastores, along the front edge too when the board asks for it:
//            ground is drawn at the bottom of a schematic, and storage is what
//            everything rests on
//
// A look asks for one of these with its `mount` param. The circuit skin sets
// it, and marks boards with `board` so they are spaced for cables.
import { line } from "../layout/line";
import { bounds, type Arrangement, type Item, type Vec3 } from "../layout/types";
import { flow, SMALL, spread } from "./small";

const EDGE = ["in", "out", "service", "store", "rail"];

export const pcb: Arrangement = (items, ctx) => {
  // Boards need room between them for the cables that join them.
  const gap = items.some((item) => item.mount === "board") ? SMALL.gap * SMALL.boardGap : SMALL.gap;
  const spaced = { ...ctx, gap };
  const all = items.map((item, i) => ({ item, i }));
  const pick = (mount: string) => all.filter((x) => x.item.mount === mount);
  const core = all.filter((x) => !EDGE.includes(x.item.mount ?? ""));
  const out: Vec3[] = new Array(items.length);

  const placed = SMALL.placer === "flow" ? flow(core.map((x) => x.item), spaced) : line(core.map((x) => x.item), spaced);
  core.forEach((x, k) => (out[x.i] = placed[k]!));
  const [min, max] = core.length
    ? bounds(core.map((x, k) => ({ center: placed[k]!, size: x.item.size })))
    : ([[0, 0, 0], [0, 0, 0]] as [Vec3, Vec3]);
  const aisle = SMALL.placer === "flow" ? Math.max(gap, SMALL.aisle * 0.8) : gap * 2;
  const mid = [(min[0] + max[0]) / 2, 0, (min[2] + max[2]) / 2];

  const index = new Map(items.map((item, i) => [item.id, i]));
  /** Where along `axis` an edge part would like to stand: level with the placed parts it is linked to. */
  const level = (i: number, axis: 0 | 2): number | null => {
    let sum = 0;
    let total = 0;
    for (const l of ctx.links) {
      const other = l.a === items[i]!.id ? index.get(l.b) : l.b === items[i]!.id ? index.get(l.a) : undefined;
      if (other == null || !out[other]) continue;
      sum += out[other]![axis] * l.weight;
      total += l.weight;
    }
    return total ? sum / total : null;
  };
  /** A run of items one after another along an axis, centred on `middle` or level with what they serve. */
  const run = (list: { item: Item; i: number }[], axis: 0 | 2, place: (item: Item, along: number) => Vec3) => {
    if (!list.length) return;
    const total = list.reduce((sum, x) => sum + x.item.size[axis] + gap, -gap);
    let cursor = mid[axis]! - total / 2;
    const centred = list.map((x) => (cursor += x.item.size[axis] + gap) - gap - x.item.size[axis] / 2);
    let at = centred;
    if (SMALL.alignEdges) {
      const wanted = list.map((x, k) => level(x.i, axis) ?? centred[k]!);
      const order = list.map((_, k) => k).sort((a, b) => wanted[a]! - wanted[b]! || a - b);
      const sorted = order.map((k) => list[k]!);
      const set = spread(order.map((k) => wanted[k]!), sorted.map((x, k) => (k ? (sorted[k - 1]!.item.size[axis] + x.item.size[axis]) / 2 + gap : 0)));
      list = sorted;
      at = set;
    }
    list.forEach((x, k) => (out[x.i] = place(x.item, at[k]!)));
  };
  run(pick("in"), 2, (item, z) => [min[0] - aisle - item.size[0] / 2, 0, z]);
  run(pick("out"), 2, (item, z) => [max[0] + aisle + item.size[0] / 2, 0, z]);
  // Rails along the back edge: power is drawn at the top.
  run(pick("rail"), 0, (item, x) => [x, 0, min[2] - aisle - item.size[2] / 2]);
  // Stores first, then the service strip in front of them.
  let front = max[2];
  for (const mount of ["store", "service"]) {
    const list = pick(mount);
    if (!list.length) continue;
    const deep = Math.max(...list.map((x) => x.item.size[2]));
    const z0 = front + aisle;
    run(list, 0, (item, x) => [x, 0, z0 + item.size[2] / 2]);
    front = z0 + deep;
  }
  return out;
};
