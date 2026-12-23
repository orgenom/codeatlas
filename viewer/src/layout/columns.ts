// Columns: a map packed so its parts fill the board. The production line (circuit/small.ts) gives a column the width of
// its widest part and a row the depth of its deepest, which leaves most of a board bare. Here a container is cut into
// slots, each as small as what stands in it, and what is left over is shared out, so areas touch the ones beside them.
//
// People and ways in stand in the first column, stores and outside services in the last, and what is between is
// ordered by how work passes. Each container offers several outlines, a few wide and a few deep; the one above picks
// whichever fits best, up to the whole map, which picks the outline drawn largest in the shape the screen wants.
//
// The map is laid out once with everything open and kept, so opening a container moves nothing.
import { BOARD, boardKey } from "../view/board";
import { lineOrder, netEdges } from "./line";
import type { Item, LayoutInput, LayoutNode, Placement, Tree, Vec3 } from "./types";

interface Size {
  w: number;
  d: number;
}
/** How a container is cut up: one thing by its index, or pieces side by side (`across`) or one behind the other. */
type Cut = number | { across: boolean; pieces: Cut[] };
/** One outline a container can have: its size, the cuts that give it, and which outline each thing in it takes. */
interface Outline extends Size {
  cut: Cut;
  pick: number[];
}
interface Slot extends Size {
  x: number;
  z: number;
}
/** Where everything stands in its container, how big each container is, and how much room each part has. */
export interface Plan {
  at: Map<string, [x: number, z: number]>;
  size: Map<string, [w: number, d: number]>;
  room: Map<string, [w: number, d: number]>;
}

/** How many outlines a container offers at most, how many lines it is broken into at most, and the shapes areas are tried at. */
const OFFERS = 18;
const LINES = 9;
const SHAPES = [0.6, 1, 1.4, 2.2, 3.6];
const USUAL = 1.4;
const EPS = 1e-6;

/** The outlines no other beats in both directions, thinned evenly to `OFFERS`. */
function best<T extends Size>(list: T[]): T[] {
  list.sort((a, b) => a.w - b.w || a.d - b.d);
  const out: T[] = [];
  for (const s of list) if (!out.length || s.d < out[out.length - 1]!.d - EPS) out.push(s);
  return out.length <= OFFERS ? out : Array.from({ length: OFFERS }, (_, k) => out[Math.round((k * (out.length - 1)) / (OFFERS - 1))]!);
}

/** Every outline a cut can have, from those its things can have. */
function outlinesOf(cut: Cut, things: readonly Size[][]): (Size & { pick: number[] })[] {
  if (typeof cut === "number") {
    return things[cut]!.map(({ w, d }, choice) => {
      const pick: number[] = new Array(things.length).fill(-1);
      pick[cut] = choice;
      return { w, d, pick };
    });
  }
  return cut.pieces
    .map((piece) => outlinesOf(piece, things))
    .reduce((so, next) =>
      best(
        so.flatMap((a) =>
          next.map((b) => ({
            ...(cut.across ? { w: a.w + b.w, d: Math.max(a.d, b.d) } : { w: Math.max(a.w, b.w), d: a.d + b.d }),
            pick: a.pick.map((v, i) => (v >= 0 ? v : b.pick[i]!)),
          })),
        ),
      ),
    );
}

function sizeOf(cut: Cut, of: (i: number) => Size): Size {
  if (typeof cut === "number") return of(cut);
  let [w, d] = [0, 0];
  for (const piece of cut.pieces) {
    const s = sizeOf(piece, of);
    [w, d] = cut.across ? [w + s.w, Math.max(d, s.d)] : [Math.max(w, s.w), d + s.d];
  }
  return { w, d };
}

/** Cut a slot up. What is left over goes to each piece by its size. */
function slotsOf(cut: Cut, of: (i: number) => Size, slot: Slot, out: Slot[] = []): Slot[] {
  if (typeof cut === "number") {
    out[cut] = slot;
    return out;
  }
  const long = cut.pieces.map((piece) => (cut.across ? sizeOf(piece, of).w : sizeOf(piece, of).d));
  const total = long.reduce((a, b) => a + b, 0);
  const share = Math.max(1, (cut.across ? slot.w : slot.d) / Math.max(EPS, total));
  let from = cut.across ? slot.x : slot.z;
  cut.pieces.forEach((piece, k) => {
    const room = long[k]! * share;
    slotsOf(piece, of, cut.across ? { ...slot, x: from, w: room } : { ...slot, z: from, d: room }, out);
    from += room;
  });
  return out;
}

/** Break an ordered run into `count` lines whose longest is as short as it can be. */
export function breakUp(order: readonly number[], length: (i: number) => number, count: number): number[][] {
  const n = order.length;
  const sum = [0];
  for (const i of order) sum.push(sum[sum.length - 1]! + length(i));
  // worst[r][j]: the longest line when the first j things stand in r lines; from[r][j]: where the last of them starts.
  const worst = Array.from({ length: count + 1 }, () => new Array<number>(n + 1).fill(Infinity));
  const from = Array.from({ length: count + 1 }, () => new Array<number>(n + 1).fill(0));
  worst[0]![0] = 0;
  for (let r = 1; r <= count; r++)
    for (let j = r; j <= n; j++)
      for (let i = r - 1; i < j; i++) {
        const w = Math.max(worst[r - 1]![i]!, sum[j]! - sum[i]!);
        if (w < worst[r]![j]! - EPS) (worst[r]![j] = w), (from[r]![j] = i);
      }
  const lines: number[][] = [];
  for (let r = count, j = n; r >= 1; j = from[r]![j]!, r--) lines.unshift(order.slice(from[r]![j]!, j));
  return lines;
}

const join = (across: boolean, pieces: Cut[]): Cut => (pieces.length === 1 ? pieces[0]! : { across, pieces });

/** Things in `count` lines, small neighbours in a line stacked while they fit in its thickness. `across`: the lines run across. */
function inLines(order: readonly number[], across: boolean, count: number, of: (i: number) => Size): Cut {
  const long = (i: number) => (across ? of(i).w : of(i).d);
  const thick = (i: number) => (across ? of(i).d : of(i).w);
  return join(
    !across,
    breakUp(order, long, count).map((line) => {
      const most = Math.max(...line.map(thick));
      const stacks: number[][] = [];
      let used = Infinity;
      for (const i of line) {
        if (used + thick(i) <= most + EPS) stacks[stacks.length - 1]!.push(i), (used += thick(i));
        else stacks.push([i]), (used = thick(i));
      }
      return join(across, stacks.map((stack) => join(!across, stack)));
    }),
  );
}

/** Which end a thing wants, small first: people and ways in, then work in the order it passes, then services, stores and what is outside. */
function endOf({ mount, side = 0 }: LayoutNode): number {
  if (mount === "in" || side < -0.4) return -1;
  if (mount === "out" || side > 0.4) return 2;
  return mount === "service" ? 1.5 : 0;
}

export function planColumns(input: LayoutInput, gap: number, want: number): Plan {
  const plan: Plan = { at: new Map(), size: new Map(), room: new Map() };
  interface Offer {
    list: Outline[];
    things: Size[][];
    space: number;
    pad: number;
    head: number;
    kids: LayoutNode[];
  }
  const offers = new Map<string, Offer>();
  const sizesOf = (node: LayoutNode): Size[] => (node.children.length ? offer(node.id, node.children, node).list : [{ w: node.size[0], d: node.size[2] }]);

  /** Every outline a container offers. `node` is null for the whole map. */
  function offer(id: string, kids: LayoutNode[], node: LayoutNode | null): Offer {
    const known = offers.get(id);
    if (known) return known;
    const areas = kids.some((k) => k.children.length);
    const space = kids.some((k) => k.mount === "board") ? gap * 4 : areas ? BOARD.regionGap : BOARD.partGap;
    const pad = node?.padding ?? 0;
    // An area prints its name in a strip at its back. A board has one of its own in its edge.
    const head = !node || node.mount === "board" ? pad : Math.max(pad, BOARD.head);
    // The room round a thing is counted into it, so pieces are put edge to edge.
    const things = kids.map((k) => sizesOf(k).map((s) => ({ w: s.w + space, d: s.d + space })));
    // Lines are broken with each thing at the outline nearest one shape: several shapes for areas, whose outlines differ.
    const nearest = (shape: number) => things.map((list) => list.reduce((a, s) => (Math.abs(Math.log(s.w / s.d / shape)) < Math.abs(Math.log(a.w / a.d / shape)) ? s : a)));
    const usual = nearest(USUAL);

    const items: Item[] = kids.map((k, i) => ({ id: k.id, size: [usual[i]!.w - space, 1, usual[i]!.d - space], importance: k.importance, mount: k.mount, name: k.name, band: k.band, side: k.side }));
    const run = lineOrder(kids.length, netEdges(items, input.flows?.get(id) ?? []), kids.map((k) => input.bias?.get(k.id) ?? 0));
    const order = [...run].sort((a, b) => endOf(kids[a]!) - endOf(kids[b]!));

    const cuts: Cut[] = [];
    for (let lines = 1; lines <= Math.min(kids.length, LINES); lines++) {
      for (const sizes of areas ? SHAPES.map(nearest) : [usual]) cuts.push(inLines(order, false, lines, (i) => sizes[i]!));
      // The parts of one area may read across too: only areas have to stand in columns.
      if (!areas) cuts.push(inLines(order, true, lines, (i) => usual[i]!));
    }
    const list = best(cuts.flatMap((cut) => outlinesOf(cut, things).map((s) => ({ w: s.w - space + pad * 2, d: s.d - space + pad + head, cut, pick: s.pick }))));
    const made = { list, things, space, pad, head, kids };
    offers.set(id, made);
    return made;
  }

  /** Stand a container's things in a `w` by `d` outline, each container among them filling its own slot. */
  function settle(id: string, outline: Outline, w: number, d: number): void {
    const { things, space, pad, head, kids } = offers.get(id)!;
    const of = (i: number) => things[i]![outline.pick[i]!]!;
    const slots = slotsOf(outline.cut, of, { x: -w / 2 + pad - space / 2, z: -d / 2 + head - space / 2, w: w - pad * 2 + space, d: d - pad - head + space });
    kids.forEach((kid, i) => {
      const slot = slots[i]!;
      plan.at.set(kid.id, [slot.x + slot.w / 2, slot.z + slot.d / 2]);
      if (!kid.children.length) {
        plan.room.set(kid.id, [slot.w, slot.d]);
        return;
      }
      // A board keeps its own size: cables run in what is left round it.
      const room = kid.mount === "board" ? of(i) : slot;
      const own: [number, number] = [room.w - space, room.d - space];
      plan.size.set(kid.id, own);
      settle(kid.id, offers.get(kid.id)!.list[outline.pick[i]!]!, own[0], own[1]);
    });
  }

  if (!input.roots.length) return plan;
  const { list } = offer("", input.roots, null);
  const drawn = (s: Size) => Math.max(s.w / want, s.d); // On a screen `want` times as wide as it is deep: smaller is drawn larger.
  const whole = list.reduce((a, s) => (drawn(s) < drawn(a) - EPS ? s : a));
  settle("", whole, whole.w, whole.d);
  return plan;
}

const kept = new WeakMap<Tree, Map<string, Plan>>();

/** Whether a map is shown with everything in it open. */
function allOpen(input: LayoutInput, tree: Tree): boolean {
  let [shown, whole, open] = [0, 0, true];
  const see = (node: LayoutNode): void => {
    shown++;
    if (tree.children(node.id).length && !node.expanded) open = false;
    node.children.forEach(see);
  };
  const count = (id: string): void => {
    whole++;
    tree.children(id).forEach(count);
  };
  input.roots.forEach(see);
  tree.roots.forEach(count);
  return open && shown === whole;
}

/** Whether every part on show still fits the room the plan gave it. A reader can make parts bigger (Base: lines, say). */
function fits(input: LayoutInput, plan: Plan): boolean {
  const ok = (node: LayoutNode): boolean => {
    const room = plan.room.get(node.id);
    return (!room || (node.size[0] <= room[0] + EPS && node.size[2] <= room[1] + EPS)) && node.children.every(ok);
  };
  return input.roots.every(ok);
}

export interface ColumnOptions {
  gap: number;
  /** The shape wanted, width over depth. */
  aspect: number;
  /** Whatever the parts' sizes depend on besides `BOARD`, for telling kept plans apart. */
  key: string;
  /** How thick an open container's floor is when its look does not say. */
  plate: number;
  /** The map is being measured, everything open, before it is shown: plan it again. */
  measuring: boolean;
}

/**
 * The whole map in columns, or null when it has to be laid out another way: it was never seen with everything open, or
 * its parts have outgrown the plan.
 */
export function layoutColumns(input: LayoutInput, o: ColumnOptions): Placement | null {
  const tree = input.tree;
  if (!tree) return null;
  let plans = kept.get(tree);
  if (!plans) kept.set(tree, (plans = new Map()));
  const key = `${o.gap}|${o.aspect}|${boardKey()}|${o.key}`;
  // The links counted for a map on show are not quite those counted while it is measured, so showing it never plans it again.
  if ((o.measuring || !plans.has(key)) && allOpen(input, tree)) plans.set(key, planColumns(input, o.gap, o.aspect));
  const plan = plans.get(key);
  return plan && fits(input, plan) ? place(input, plan, o.plate) : null;
}

/** The parts on show, each where the plan has it or where a person dragged it, standing on the floor of what holds it. */
function place(input: LayoutInput, plan: Plan, plate: number): Placement {
  const sizes = new Map<string, Vec3>();
  const across = (id: string): [number, number] => {
    const pin = input.pinned.get(id);
    return pin ? [pin[0], pin[2]] : (plan.at.get(id) ?? [0, 0]);
  };
  const measure = (node: LayoutNode): Vec3 => {
    let [w, d] = plan.size.get(node.id) ?? [node.size[0], node.size[2]];
    let h = node.size[1];
    if (node.expanded && node.children.length) {
      h = 0;
      for (const kid of node.children) {
        const size = measure(kid);
        h = Math.max(h, size[1]);
        // A container grows to hold what was dragged past its edge, the same on both sides so its middle stays.
        if (!input.pinned.has(kid.id)) continue;
        const [x, z] = across(kid.id);
        w = Math.max(w, 2 * (Math.abs(x) + size[0] / 2 + node.padding));
        d = Math.max(d, 2 * (Math.abs(z) + size[2] / 2 + node.padding));
      }
      h += node.plate ?? plate;
    }
    const size: Vec3 = [w, h, d];
    sizes.set(node.id, size);
    return size;
  };
  input.roots.forEach(measure);

  const placement: Placement = new Map();
  const put = (node: LayoutNode, parent: LayoutNode | null, from: Vec3): void => {
    const size = sizes.get(node.id)!;
    const [x, z] = across(node.id);
    const floor = parent ? -sizes.get(parent.id)![1] / 2 + (parent.plate ?? plate) : 0;
    const local: Vec3 = [x, floor + size[1] / 2, z];
    const center: Vec3 = [from[0] + local[0], from[1] + local[1], from[2] + local[2]];
    const expanded = node.expanded && node.children.length > 0;
    placement.set(node.id, { id: node.id, parent: parent?.id ?? null, expanded, center, size, local });
    if (expanded) for (const kid of node.children) put(kid, node, center);
  };
  for (const root of input.roots) put(root, null, [0, 0, 0]);
  return placement;
}
