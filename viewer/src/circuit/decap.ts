// A chip with its lid off: the circuit's way to pull one thing apart.
//
// The stock X-ray (xray/index.ts) stacks a thing's files as floors above it,
// which on a board reads as a tower standing on a chip. A chip is opened the
// other way: the lid comes off and the die is there to read. So above the
// part floats its die, enlarged, and its lid hangs to one side:
//
//   the die      one region per file, its area the file's lines of code and
//                its colour as in the stock X-ray (tests in the "how" colour,
//                the rest calm to warm by branch density), named in print
//   cells        one per symbol inside its file's region, its area the
//                symbol's lines. A public symbol stands high and bright, a
//                private one low and dim, each in the colour of its kind
//   studs        TODO and FIXME markers along a region's near edge
//   pips         notes whose evidence cites the file, on the region's corner
//   bond wires   a link whose evidence cites a file arcs from the side of the
//                part that faces its other end to that file's region
//
// A container with no files of its own shows its children as the cells, and
// each can be opened in turn. Every piece answers to the pointer exactly as
// in the stock X-ray: the same refs, so the same cards and actions.
import type { Vec3 } from "../layout/types";
import type { DataRef } from "../scene/dataref";
import { mixHex } from "../style/themes";
import type { FrameExtra, LayerContext } from "../view/layers";
import { ASPECT_TOKENS } from "../view/marks";
import { DENSE, floorFor, SYMBOL_TOKENS, xrayStyles, type Floor } from "../xray/styles";
import { PACKAGE } from "./kit";

export const DECAP = {
  /** How far above the part the die floats, and how much bigger than the part it is drawn (never smaller than `least`). */
  lift: 0.7,
  grow: 1.7,
  least: 2.6,
  tray: 0.05,
  gap: 0.04,
  /** Most cells drawn in one file's region. The biggest are kept. */
  cells: 36,
  /** The smallest share of the die a file gets, so a tiny file can still be pointed at. */
  floor: 0.03,
};

interface Rect {
  x: number;
  z: number;
  w: number;
  d: number;
}

/** Share a rectangle between weights: split in two along the longer side, by weight, and again inside each half. Order is kept. */
export function share(rect: Rect, weights: number[]): Rect[] {
  if (weights.length <= 1) return weights.length ? [rect] : [];
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  // The split that comes nearest half the weight.
  let [cut, sum, best] = [1, 0, Infinity];
  for (let i = 0; i < weights.length - 1; i++) {
    sum += weights[i]!;
    if (Math.abs(sum - total / 2) < best) [best, cut] = [Math.abs(sum - total / 2), i + 1];
  }
  const first = weights.slice(0, cut).reduce((a, b) => a + b, 0) / total;
  const [a, b] =
    rect.w >= rect.d
      ? [{ ...rect, w: rect.w * first }, { ...rect, x: rect.x + rect.w * first, w: rect.w * (1 - first) }]
      : [{ ...rect, d: rect.d * first }, { ...rect, z: rect.z + rect.d * first, d: rect.d * (1 - first) }];
  return [...share(a, weights.slice(0, cut)), ...share(b, weights.slice(cut))];
}

const baseName = (path: string) => path.split("/").pop() ?? path;

xrayStyles.register("circuit", (ctx: LayerContext, id: string, floors: Floor[]): FrameExtra[] => {
  const { world, boxes, tokens, bundles, lookOf, nameOf } = ctx;
  const box = boxes.get(id)!;
  const entity = world.entities.get(id)!;
  const token = (name: string) => tokens[name] ?? "#888888";
  const calm = mixHex(token("muted"), token("surface"), 0.35);
  const ink = token("ink");
  const key = (part: string) => `xray:${id}:${part}`;
  const own: DataRef = { type: "entity", id };
  const extras: FrameExtra[] = [];

  const [cx, , cz] = box.center;
  const top = box.center[1] + box.size[1] / 2;
  const scale = Math.max(DECAP.grow, DECAP.least / Math.max(box.size[0], box.size[2]));
  const [W, D] = [box.size[0] * scale, box.size[2] * scale];
  const y0 = top + DECAP.lift;
  // The tray the die lies in, and four posts down to the part it came out of.
  extras.push({ kind: "box", key: key("tray"), ref: own, center: [cx, y0 + DECAP.tray / 2, cz], size: [W + 0.16, DECAP.tray, D + 0.16], color: mixHex(PACKAGE, token("surface"), 0.25), opacity: 0.96 });
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    extras.push({ kind: "tube", key: key(`post:${sx}:${sz}`), ref: own, points: [[cx + (sx * box.size[0]) / 2, top, cz + (sz * box.size[2]) / 2], [cx + (sx * W) / 2, y0, cz + (sz * D) / 2]], radius: 0.012, color: token("muted"), opacity: 0.55 });
  }
  // The lid, off to the far left, with the part's name on it.
  const lid: Vec3 = [cx - W / 2 - box.size[0] * 0.3, y0 + 0.55, cz - D / 2 - box.size[2] * 0.2];
  const lidColor = String(lookOf?.(id).params.color ?? calm);
  extras.push({ kind: "box", key: key("lid"), ref: own, center: lid, size: [box.size[0] * 0.9, 0.05, box.size[2] * 0.9], color: mixHex(lidColor, PACKAGE, 0.7), opacity: 0.9 });
  extras.push({ kind: "print", key: key("lid:name"), ref: own, at: [lid[0] - box.size[0] * 0.38, lid[1] + 0.03, lid[2]], text: nameOf?.(id) ?? entity.raw.name, height: Math.min(0.3, box.size[2] * 0.3), width: box.size[0] * 0.76, color: ink, opacity: 0.95 });

  const surface = y0 + DECAP.tray;
  const symbolMode = floors.some((f) => f.kind === "symbol");
  const span = (file: Extract<Floor, { kind: "file" }>["file"], sub: number) => Math.max(1, (file.symbols![sub]!.end ?? file.symbols![sub]!.line) - file.symbols![sub]!.line + 1);
  const whole: Rect = { x: cx - W / 2, z: cz - D / 2, w: W, d: D };
  const inset = (r: Rect, by = DECAP.gap): Rect => ({ x: r.x + by / 2, z: r.z + by / 2, w: Math.max(0.02, r.w - by), d: Math.max(0.02, r.d - by) });
  const centre = (r: Rect, height: number, base = surface): Vec3 => [r.x + r.w / 2, base + height / 2, r.z + r.d / 2];
  /** Where each floor's region is, so notes and wires can find it. */
  const regions = new Map<number, Rect>();

  /** The cells of one file: its symbols by line order, the biggest kept. */
  const cells = (file: Extract<Floor, { kind: "file" }>["file"], index: number, region: Rect, base: number) => {
    const symbols = file.symbols ?? [];
    let subs = symbols.map((_, sub) => sub);
    if (subs.length > DECAP.cells) subs = subs.sort((a, b) => span(file, b) - span(file, a)).slice(0, DECAP.cells).sort((a, b) => a - b);
    const rects = share(inset(region, DECAP.gap * 2), subs.map((sub) => span(file, sub)));
    subs.forEach((sub, k) => {
      const s = symbols[sub]!;
      const r = inset(rects[k]!, DECAP.gap * 0.6);
      const height = s.public ? 0.1 : 0.035;
      const color = token(SYMBOL_TOKENS[s.kind] ?? "accent-1");
      const ref: DataRef = { type: "symbol", id, index, sub };
      extras.push({ kind: "box", key: key(`sym:${index}:${sub}`), ref, center: centre(r, height, base), size: [r.w, height, r.d], color: s.public ? color : mixHex(color, PACKAGE, 0.55), opacity: s.public ? 1 : 0.9 });
      const text = Math.min(0.13, r.d * 0.5);
      if (text >= 0.06 && r.w > 0.3) extras.push({ kind: "print", key: key(`sym:${index}:${sub}:name`), ref, at: [r.x + 0.03, base + height + 0.006, r.z + r.d / 2], text: s.name, height: text, width: r.w - 0.06, color: s.public ? "#0b0f16" : ink, opacity: s.public ? 0.9 : 0.75, mono: true });
    });
  };

  if (symbolMode) {
    // One file: the die is that file, and its symbols are the cells.
    const file = (floors[0] as Extract<Floor, { kind: "file" }>).file;
    regions.set(0, whole);
    extras.push({ kind: "box", key: key("file:0"), ref: { type: "file", id, index: 0 }, center: centre(whole, 0.02), size: [whole.w, 0.02, whole.d], color: calm, opacity: 0.9 });
    cells(file, 0, whole, surface + 0.02);
  } else {
    const weight = (f: Floor) => (f.kind === "file" ? f.file.loc : f.kind === "entity" ? ((world.entities.get(f.id)?.raw.metrics as Record<string, number> | undefined)?.loc ?? 0) : 0);
    const raw = floors.map(weight);
    const total = raw.reduce((a, b) => a + b, 0);
    // With no sizes every region is the same. With sizes a small file still gets a share it can be pointed at.
    const weights = total > 0 ? raw.map((v) => Math.max(v, total * DECAP.floor)) : raw.map(() => 1);
    const rects = share(whole, weights);
    floors.forEach((floor, i) => {
      const r = inset(rects[i]!);
      regions.set(i, r);
      if (floor.kind === "entity") {
        const child = world.entities.get(floor.id);
        const color = String(lookOf?.(floor.id).params.color ?? child?.look.params.color ?? calm);
        const ref: DataRef = { type: "entity", id: floor.id, part: "floor" };
        extras.push({ kind: "box", key: key(`floor:${floor.id}`), ref, center: centre(r, 0.09), size: [r.w, 0.09, r.d], color, opacity: 0.95 });
        const text = Math.min(0.16, r.d * 0.45);
        if (text >= 0.06) extras.push({ kind: "print", key: key(`floor:${floor.id}:name`), ref, at: [r.x + 0.04, surface + 0.096, r.z + r.d / 2], text: nameOf?.(floor.id) ?? child?.raw.name ?? floor.id, height: text, width: r.w - 0.08, color: "#0b0f16", opacity: 0.9 });
        return;
      }
      if (floor.kind !== "file") return;
      const f = floor.file;
      const t = Math.min(1, (f.loc ? (100 * (f.complexity ?? 0)) / f.loc : 0) / DENSE);
      const color = f.test ? token(ASPECT_TOKENS.how ?? "accent-3") : !floor.measured ? calm : t < 0.5 ? mixHex(calm, token("warn"), t * 2) : mixHex(token("warn"), token("bad"), t * 2 - 1);
      const ref: DataRef = { type: "file", id, index: floor.measured ? floor.index : -1 - floor.index };
      extras.push({ kind: "box", key: key(`file:${i}`), ref, center: centre(r, 0.02), size: [r.w, 0.02, r.d], color: mixHex(color, PACKAGE, 0.45), opacity: 0.95 });
      // The file's name along the top of its region, and its cells below.
      const title = Math.min(0.14, r.d * 0.3);
      const named = title >= 0.06 && r.w > 0.35;
      if (named) extras.push({ kind: "print", key: key(`file:${i}:name`), ref, at: [r.x + 0.04, surface + 0.026, r.z + title * 0.7], text: baseName(f.path), height: title, width: r.w - 0.08, color: mixHex(color, "#ffffff", 0.6), opacity: 0.95, mono: true });
      const below: Rect = named ? { x: r.x, z: r.z + title * 1.3, w: r.w, d: Math.max(0.02, r.d - title * 1.3) } : r;
      if (f.symbols?.length) cells(f, floor.index, below, surface + 0.02);
      for (let k = 0; k < Math.min(8, f.todos ?? 0); k++) {
        extras.push({ kind: "box", key: key(`todo:${i}:${k}`), ref, center: [r.x + 0.07 + k * 0.1, surface + 0.05, r.z + r.d - 0.04], size: [0.06, 0.06, 0.06], color: token("warn"), opacity: 1 });
      }
    });
  }

  // Notes: pips on the far corner of the region their evidence cites, or of the die when it cites none.
  const pips = new Map<number, number>();
  (entity.raw.notes ?? []).slice(0, 24).forEach((note, n) => {
    const at = floorFor(floors, note.evidence ?? []);
    const r = regions.get(at < 0 ? -1 : at) ?? whole;
    const k = pips.get(at) ?? 0;
    pips.set(at, k + 1);
    extras.push({ kind: "box", key: key(`note:${n}`), ref: { type: "entity", id, part: "pip", index: n }, center: [r.x + r.w - 0.08 - k * 0.14, surface + 0.16, r.z + 0.08], size: [0.1, 0.1, 0.1], color: token(ASPECT_TOKENS[note.aspect] ?? "ink"), opacity: 1 });
  });

  // Bond wires: a link whose evidence cites a file arcs from the part's side to that file's region.
  for (const bundle of bundles) {
    if (bundle.a !== id && bundle.b !== id) continue;
    const other = boxes.get(bundle.a === id ? bundle.b : bundle.a);
    if (!other) continue;
    const dx = other.center[0] - cx;
    const dz = other.center[2] - cz;
    const along = Math.abs(dx) >= Math.abs(dz);
    const foot: Vec3 = along ? [cx + (Math.sign(dx) || 1) * (box.size[0] / 2), top, cz] : [cx, top, cz + (Math.sign(dz) || 1) * (box.size[2] / 2)];
    const reached = new Set(bundle.rels.map((r) => floorFor(floors, world.relationships[r]!.raw.evidence ?? [])).filter((i) => i >= 0));
    for (const i of reached) {
      const r = regions.get(symbolMode ? 0 : i);
      if (!r) continue;
      const head: Vec3 = [r.x + r.w / 2, surface + 0.03, r.z + r.d / 2];
      const mid: Vec3 = [(foot[0] + head[0]) / 2 + (along ? (Math.sign(dx) || 1) * 0.5 : 0), surface + 0.5, (foot[2] + head[2]) / 2 + (along ? 0 : (Math.sign(dz) || 1) * 0.5)];
      extras.push({ kind: "tube", key: key(`riser:${bundle.key}:${i}`), ref: { type: "edge", id: bundle.key }, points: [foot, mid, head], radius: 0.018, color: String(bundle.look.params.color ?? token("accent-1")), opacity: 0.9 });
    }
  }
  return extras;
});
