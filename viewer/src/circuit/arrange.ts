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
import { arrangements, bounds, type Arrangement, type Item, type Vec3 } from "../layout/types";
import "./chassis";
import { PLACERS, SMALL, spread } from "./small";

const EDGE = ["in", "out", "service", "store", "rail"];

export function pcbOf(placerName?: string): Arrangement {
  return (items, ctx) => {
    // Boards need room between them for the cables that join them.
    const boards = items.some((item) => item.mount === "board");
    const gap = boards ? SMALL.gap * SMALL.boardGap : SMALL.gap;
    const spaced = { ...ctx, gap };
    const all = items.map((item, i) => ({ item, i }));
    const pick = (mount: string) => all.filter((x) => x.item.mount === mount);
    const core = all.filter((x) => !EDGE.includes(x.item.mount ?? ""));
    const out: Vec3[] = new Array(items.length);

    // Boards stand where their cables are shortest; parts on a board stand by how work passes.
    const fallback = boards ? SMALL.chassis : SMALL.placer;
    const placer = PLACERS[boards && !placerName ? SMALL.chassis : placerName ?? fallback] ?? PLACERS.flow!;
    const placed = placer(core.map((x) => x.item), spaced);
    core.forEach((x, k) => (out[x.i] = placed[k]!));
    const [min, max] = core.length
      ? bounds(core.map((x, k) => ({ center: placed[k]!, size: x.item.size })))
      : ([[0, 0, 0], [0, 0, 0]] as [Vec3, Vec3]);
    const aisle = SMALL.placer === "line" ? gap * 2 : Math.max(gap, SMALL.aisle * 0.8);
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
    /**
     * A run of items one after another along an axis, centred on the middle or level with what they serve.
     * A run longer than the board's own parts is folded into two or three lines side by side, the next one
     * further out (`place` gets how far), so one long row of sockets does not make the board twice as deep.
     */
    const run = (list: { item: Item; i: number }[], axis: 0 | 2, place: (item: Item, along: number, outward: number) => Vec3): number => {
      if (!list.length) return 0;
      const across = axis === 0 ? 2 : 0;
      const total = list.reduce((sum, x) => sum + x.item.size[axis] + gap, -gap);
      const targetAspect = ctx.aspect ?? SMALL.aspect;
      // With no parts of its own to measure against, a container of edge parts only aims for the board's shape.
      const deep = Math.max(...list.map((x) => x.item.size[across])) + gap;
      const room = core.length ? Math.max(max[axis]! - min[axis]!, total / SMALL.fold) : Math.max(total / SMALL.fold, Math.sqrt(total * deep * (axis === 0 ? targetAspect : 1 / targetAspect)) * 1.5);
      const lines = SMALL.fold > 1 && list.length >= (core.length ? 4 : 6) ? Math.min(SMALL.fold, Math.ceil(total / room - 0.1)) : 1;
      let cursor = mid[axis]! - total / lines / 2;
      const centred = list.map((x, k) => {
        if (k % Math.ceil(list.length / lines) === 0) cursor = mid[axis]! - total / lines / 2;
        return (cursor += x.item.size[axis] + gap) - gap - x.item.size[axis] / 2;
      });
      let order = list.map((_, k) => k);
      const wanted = SMALL.alignEdges ? list.map((x, k) => level(x.i, axis) ?? centred[k]!) : centred;
      if (SMALL.alignEdges) order = order.sort((a, b) => wanted[a]! - wanted[b]! || a - b);
      // Deal the items out over the lines in turn, so each line still runs the whole length in order.
      let outward = 0;
      for (let l = 0; l < lines; l++) {
        const mine = SMALL.alignEdges ? order.filter((_, k) => k % lines === l) : order.slice(l * Math.ceil(list.length / lines), (l + 1) * Math.ceil(list.length / lines));
        if (!mine.length) continue;
        const at = SMALL.alignEdges
          ? spread(mine.map((k) => wanted[k]!), mine.map((k, j) => (j ? (list[mine[j - 1]!]!.item.size[axis] + list[k]!.item.size[axis]) / 2 + gap : 0)))
          : mine.map((k) => centred[k]!);
        mine.forEach((k, j) => (out[list[k]!.i] = place(list[k]!.item, at[j]!, outward)));
        outward += Math.max(...mine.map((k) => list[k]!.item.size[across])) + gap;
      }
      return outward - gap;
    };
    run(pick("in"), 2, (item, z, o) => [min[0] - aisle - o - item.size[0] / 2, 0, z]);
    run(pick("out"), 2, (item, z, o) => [max[0] + aisle + o + item.size[0] / 2, 0, z]);
    // Rails along the back edge: power is drawn at the top.
    run(pick("rail"), 0, (item, x, o) => [x, 0, min[2] - aisle - o - item.size[2] / 2]);
    // Stores first, then the service strip in front of them.
    let front = max[2];
    for (const mount of ["store", "service"]) {
      const list = pick(mount);
      if (!list.length) continue;
      const z0 = front + aisle;
      front = z0 + run(list, 0, (item, x, o) => [x, 0, z0 + o + item.size[2] / 2]);
    }
    return out;
  };
}

export const pcb: Arrangement = pcbOf();

arrangements.register("pcb", pcb);
