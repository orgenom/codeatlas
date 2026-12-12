// How components sit on a board. The working parts are placed as a line (see
// layout/line.ts), so signals still read left to right. Around them, three
// kinds of part go where they go on a real board:
//
//   in       connectors others plug into: down the left edge, where work arrives
//   out      sockets for outside services: down the right edge, where calls leave
//   service  tests, tooling and CI: a strip along the front edge, attached to
//            the board but not part of the running circuit
//
// A look asks for one of these with its `mount` param. The circuit skin sets
// it, and marks boards with `board` so they are spaced for cables.
import { line } from "../layout/line";
import { bounds, type Arrangement, type Item, type Vec3 } from "../layout/types";


export const pcb: Arrangement = (items, ctx) => {
  // Boards need room between them for the cables that join them.
  const gap = items.some((item) => item.mount === "board") ? ctx.gap * 3.5 : ctx.gap;
  const spaced = { ...ctx, gap };
  const pick = (mount: string | undefined) => items.map((item, i) => ({ item, i })).filter((x) => x.item.mount === mount);
  const core = items.map((item, i) => ({ item, i })).filter((x) => !["in", "out", "service"].includes(x.item.mount ?? ""));
  const out: Vec3[] = new Array(items.length);

  const placed = line(core.map((x) => x.item), spaced);
  core.forEach((x, k) => (out[x.i] = placed[k]!));
  const [min, max] = core.length
    ? bounds(core.map((x, k) => ({ center: placed[k]!, size: x.item.size })))
    : ([[0, 0, 0], [0, 0, 0]] as [Vec3, Vec3]);
  const aisle = gap * 2;
  const midX = (min[0] + max[0]) / 2;
  const midZ = (min[2] + max[2]) / 2;

  /** A run of items one after another along an axis, centred on `middle`. */
  const run = (list: { item: Item; i: number }[], axis: 0 | 2, middle: number, place: (item: Item, along: number) => Vec3) => {
    const total = list.reduce((sum, x) => sum + x.item.size[axis] + gap, -gap);
    let cursor = middle - total / 2;
    for (const x of list) {
      out[x.i] = place(x.item, cursor + x.item.size[axis] / 2);
      cursor += x.item.size[axis] + gap;
    }
  };
  run(pick("in"), 2, midZ, (item, z) => [min[0] - aisle - item.size[0] / 2, 0, z]);
  run(pick("out"), 2, midZ, (item, z) => [max[0] + aisle + item.size[0] / 2, 0, z]);
  run(pick("service"), 0, midX, (item, x) => [x, 0, max[2] + aisle + item.size[2] / 2]);
  return out;
};
