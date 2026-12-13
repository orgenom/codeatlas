// A chip with its lid off: the circuit's way to pull one thing apart.
//
// The stock X-ray (xray/index.ts) stacks a thing's files as floors above it,
// which on a board reads as a tower standing on a chip. A chip is opened the
// other way: the lid comes off and the die is there to read. So above the
// part floats a tray with its die on it:
//
//   the strip    behind the die, the lid slid back: the part's name, its
//                kind, technology and size
//   the die      one region per file, its area the file's lines of code and
//                its colour as in the stock X-ray (tests in the "how" colour,
//                the rest calm to warm by branch density), named in print
//   cells        one per symbol inside its file's region, its area the
//                symbol's lines. A public symbol stands high and bright, a
//                private one low and dim, each in the colour of its kind
//   studs        TODO and FIXME markers along a region's near edge
//   pips         notes whose evidence cites the file, on the region's corner
//   pads         one gold pad per link on the die's edge, named beside it:
//                what uses the part on the left, what it uses on the right,
//                the busiest first. A link whose evidence cites a measured
//                file is bonded to that file's region
//
// Most atlases have no measured files, only the paths they cite, and a die of
// one blank region says nothing. Such a part gets a smaller die in its own
// colour with what the atlas does know written on it: what the part is for,
// then each note on a line of its own behind its pip. A thing with nothing
// inside at all (a person, an outside service) opens the same way.
//
// The tray stands clear of anything taller under it, and things under it go
// unnamed while it is open (view/compose.ts), so nothing pokes through or
// lies over it. A container with no files of its own shows its children as
// the cells, and each can be opened in turn. Every piece answers to the
// pointer exactly as in the stock X-ray: the same refs, so the same cards.
//
// What a click does is shown before the click (opening-up study, round 14,
// pick 2B): every spot that acts has a fine light rim, a pad's whole row (pad
// and name) answers for its link, and the tray's front edge prints the key,
// "gold pads: links · squares: notes · plates: files". A tab at the end of the
// lid strip puts the part back together (pick 9B).
import type { Vec3 } from "../layout/types";
import type { DataRef } from "../scene/dataref";
import { mixHex } from "../style/themes";
import type { FrameExtra, LayerContext } from "../view/layers";
import { ASPECT_TOKENS } from "../view/marks";
import { DENSE, floorFor, SYMBOL_TOKENS, xrayStyles, type Floor } from "../xray/styles";
import { GOLD, PACKAGE } from "./kit";

export const DECAP = {
  /** How far above the part the die floats, and how much bigger than the part it is drawn (never smaller than `least`). */
  lift: 0.7,
  grow: 1.7,
  least: 2.6,
  /** The die is never longer than this, however big the part, and never more oblong than `oblong` to one. */
  most: 7,
  oblong: 1.5,
  /** However long the part (the kernel's include/ is 146 long and 8 deep), its tray is never longer than this: it is read, not laid over the board. */
  biggest: 28,
  /** A part the atlas has no measured files for gets a die this size: there is less to lay out on it. */
  plain: 3.2,
  /** The strip behind the die that carries the name, and the frame either side that carries the connections. */
  title: 0.66,
  frame: 2.2,
  /** Room one connection takes along the frame, at most and at least. Past the least, the rest are counted. */
  pitch: 0.34,
  tight: 0.2,
  tray: 0.05,
  gap: 0.04,
  /** The key printed along the tray's front edge, and the tab at the end of the lid strip that puts the part back. */
  key: 0.26,
  tab: 0.95,
  /** How far a rim stands out round what it marks. */
  rim: 0.035,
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

const baseName = (path: string) => path.replace(/\/+$/, "").split("/").pop() ?? path;

/** Break a sentence into lines of at most `chars`, at most `lines` of them, the last cut with an ellipsis. */
export function wrap(text: string, chars: number, lines: number): string[] {
  const out: string[] = [];
  if (chars < 8 || lines < 1) return out;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const last = out[out.length - 1];
    if (last !== undefined && last.length + 1 + word.length <= chars) out[out.length - 1] = `${last} ${word}`;
    else out.push(word);
  }
  if (out.length > lines) {
    out.length = lines;
    out[lines - 1] = `${out[lines - 1]!.slice(0, Math.max(1, chars - 1))}…`;
  }
  return out;
}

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
  const partColor = String(lookOf?.(id).params.color ?? calm);
  const measured = floors.some((f) => f.kind !== "file" || f.measured);

  // Who it talks to: one line per link drawn to or from it, those that leave it on the right.
  const within = (other: string) => {
    for (let at: string | null | undefined = other; at; at = world.entities.get(at)?.parent) if (at === id) return true;
    return false;
  };
  const links = bundles
    .filter((bundle) => bundle.a === id || bundle.b === id)
    .map((bundle) => {
      const other = bundle.a === id ? bundle.b : bundle.a;
      const out = bundle.rels.filter((r) => within(world.relationships[r]!.from)).length * 2 >= bundle.rels.length;
      return { bundle, other, out, name: nameOf?.(other) ?? world.entities.get(other)?.raw.name ?? other };
    })
    .sort((p, q) => q.bundle.rels.length - p.bundle.rels.length || p.name.localeCompare(q.name));
  const sides = [links.filter((l) => !l.out), links.filter((l) => l.out)] as const;

  // The die: as oblong as the part up to a point, big enough to read, and small when there is little to lay out.
  const longer = Math.max(box.size[0], box.size[2]);
  const base = measured ? Math.min(Math.max(DECAP.least, longer * DECAP.grow), Math.max(DECAP.most, longer), DECAP.biggest) : DECAP.plain;
  const aspect = Math.min(DECAP.oblong, Math.max(1 / DECAP.oblong, box.size[0] / Math.max(0.01, box.size[2])));
  // What there is to say about a part nobody measured: what it is for, then its notes, a line each.
  const notes = (entity.raw.notes ?? []).slice(0, 24);
  const LINE = 0.29;
  const chars = Math.floor((DECAP.plain - 0.3) / (0.19 * 0.5));
  const about = measured ? [] : wrap(String(entity.raw.summary ?? ""), chars, 4);
  const said = measured ? [] : notes.slice(0, 6).map((note) => wrap(note.text, chars - 2, 2));
  const need = 0.75 + (about.length + said.reduce((a, lines) => a + lines.length, 0)) * LINE + (said.length ? 0.2 : 0);
  const busiest = Math.max(sides[0].length, sides[1].length);
  const [W, D] = measured
    ? aspect >= 1 ? [base, base / aspect] : [base * aspect, base]
    : [DECAP.plain, Math.min(DECAP.most, Math.max(1.3, need, 0.6 + Math.min(busiest, 8) * DECAP.pitch))];
  const frames = [sides[0].length ? DECAP.frame : 0, sides[1].length ? DECAP.frame : 0] as const;
  const trayW = W + 0.16 + frames[0] + frames[1];
  const trayX = cx + (frames[1] - frames[0]) / 2;
  const trayD = D + 0.16 + DECAP.title + DECAP.key;
  const trayZ = cz - DECAP.title / 2 + DECAP.key / 2;
  // Above the part, and clear of anything taller that stands under the tray.
  let y0 = top + DECAP.lift;
  for (const [other, b] of boxes) {
    if (other === id || !b.station || Math.abs(b.center[0] - trayX) > trayW / 2 + b.size[0] / 2 || Math.abs(b.center[2] - trayZ) > trayD / 2 + b.size[2] / 2) continue;
    y0 = Math.max(y0, b.center[1] + b.size[1] / 2 + 0.25);
  }
  // The tray the die lies in, and four posts down to the part it came out of.
  extras.push({ kind: "box", key: key("tray"), ref: own, center: [trayX, y0 + DECAP.tray / 2, trayZ], size: [trayW, DECAP.tray, trayD], color: mixHex(PACKAGE, token("surface"), 0.25), opacity: 1 });
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    extras.push({ kind: "tube", key: key(`post:${sx}:${sz}`), ref: own, points: [[cx + (sx * box.size[0]) / 2, top, cz + (sz * box.size[2]) / 2], [cx + (sx * W) / 2, y0, cz + (sz * D) / 2]], radius: 0.012, color: token("muted"), opacity: 0.55 });
  }
  // The lid, slid back: a strip behind the die with the part's name, and what kind of thing it is.
  const lid: Vec3 = [trayX, y0 + DECAP.tray + 0.03, cz - D / 2 - 0.08 - DECAP.title / 2 + 0.04];
  extras.push({ kind: "box", key: key("lid"), ref: own, center: lid, size: [trayW - 0.08, 0.06, DECAP.title - 0.08], color: mixHex(partColor, PACKAGE, 0.62), opacity: 1 });
  const loc = Number((entity.raw.metrics as Record<string, number> | undefined)?.loc ?? 0);
  const facts = [entity.raw.kind.replace(/_/g, " "), ...(entity.raw.tech ?? []).slice(0, 2), loc ? `${loc.toLocaleString("en")} lines` : ""].filter(Boolean).join(" · ");
  const factsWidth = Math.min(trayW * 0.4, facts.length * 0.09);
  extras.push({ kind: "print", key: key("lid:name"), ref: own, at: [lid[0] - trayW / 2 + 0.14, lid[1] + 0.036, lid[2]], text: nameOf?.(id) ?? entity.raw.name, height: 0.3, width: trayW - 0.5 - factsWidth - DECAP.tab, color: ink, opacity: 0.97, bold: true });
  extras.push({ kind: "print", key: key("lid:facts"), ref: own, at: [lid[0] + trayW / 2 - 0.2 - DECAP.tab, lid[1] + 0.036, lid[2]], text: facts, height: 0.15, width: factsWidth, color: mixHex(ink, partColor, 0.35), opacity: 0.9, align: "right", mono: true });
  // The tab that puts it back: the way out, where the lid is.
  const close: DataRef = { type: "entity", id, part: "close" };
  const tabAt: Vec3 = [lid[0] + trayW / 2 - 0.08 - DECAP.tab / 2, lid[1] + 0.05, lid[2]];
  extras.push({ kind: "box", key: key("close"), ref: close, center: tabAt, size: [DECAP.tab, 0.05, DECAP.title - 0.2], color: mixHex(ink, PACKAGE, 0.72), opacity: 1 });
  extras.push({ kind: "print", key: key("close:name"), ref: close, at: [tabAt[0], tabAt[1] + 0.03, tabAt[2]], text: "× PUT BACK", height: 0.15, width: DECAP.tab - 0.1, color: ink, opacity: 0.95, align: "center", mono: true, bold: true });
  /** A fine light rim round a spot that acts: it says "this can be clicked" before the pointer gets there. */
  const rimColor = mixHex(ink, PACKAGE, 0.35);
  const rim = (k: string, ref: DataRef, center: Vec3, size: Vec3) =>
    extras.push({ kind: "box", key: key(`rim:${k}`), ref, center: [center[0], center[1] - size[1] / 2 - 0.004, center[2]], size: [size[0] + DECAP.rim * 2, 0.008, size[2] + DECAP.rim * 2], color: rimColor, opacity: 0.55 });
  /** A plate's rim: four fine bars round its edge, so the plate between them stays its own colour. */
  const frame = (k: string, ref: DataRef, r: Rect, y: number) => {
    const t = 0.018;
    const bars: [number, number, number, number][] = [[r.x + r.w / 2, r.z + t / 2, r.w, t], [r.x + r.w / 2, r.z + r.d - t / 2, r.w, t], [r.x + t / 2, r.z + r.d / 2, t, r.d], [r.x + r.w - t / 2, r.z + r.d / 2, t, r.d]];
    bars.forEach(([x, z, w, d], n) => extras.push({ kind: "box", key: key(`rim:${k}:${n}`), ref, center: [x, y, z], size: [w, 0.006, d], color: rimColor, opacity: 0.5 }));
  };
  /** Which kinds of spot this tray has, for the key along its front edge. */
  const spots = new Set<string>();

  const surface = y0 + DECAP.tray;
  const symbolMode = floors.some((f) => f.kind === "symbol");
  const span = (file: Extract<Floor, { kind: "file" }>["file"], sub: number) => Math.max(1, (file.symbols![sub]!.end ?? file.symbols![sub]!.line) - file.symbols![sub]!.line + 1);
  const whole: Rect = { x: cx - W / 2, z: cz - D / 2, w: W, d: D };
  const inset = (r: Rect, by = DECAP.gap): Rect => ({ x: r.x + by / 2, z: r.z + by / 2, w: Math.max(0.02, r.w - by), d: Math.max(0.02, r.d - by) });
  const centre = (r: Rect, height: number, base = surface): Vec3 => [r.x + r.w / 2, base + height / 2, r.z + r.d / 2];
  /** Notes written out on the die, so they get no pip in the corner as well. */
  const written = new Set<number>();
  /** What the part is for and its notes, as lines down a region from `z`. A note starts with its pip, in its aspect's colour. */
  const write = (r: Rect, z: number) => {
    let at = z;
    const line = (k: string, text: string, indent: number, ref: DataRef, opacity: number) => {
      extras.push({ kind: "print", key: key(k), ref, at: [r.x + 0.08 + indent, surface + 0.026, at], text, height: 0.19, width: r.w - 0.16 - indent, color: ink, opacity });
      at += LINE;
    };
    about.forEach((text, n) => line(`about:${n}`, text, 0, own, 0.92));
    if (said.length) at += 0.2;
    said.forEach((lines, n) => {
      if (at + lines.length * LINE > r.z + r.d + 0.05) return;
      const ref: DataRef = { type: "entity", id, part: "pip", index: n };
      written.add(n);
      spots.add("notes");
      extras.push({ kind: "box", key: key(`note:${n}`), ref, center: [r.x + 0.14, surface + 0.06, at], size: [0.1, 0.08, 0.1], color: token(ASPECT_TOKENS[notes[n]!.aspect] ?? "ink"), opacity: 1 });
      rim(`note:${n}`, ref, [r.x + 0.14, surface + 0.06, at], [0.1, 0.08, 0.1]);
      lines.forEach((text, k) => line(`note:${n}:${k}`, text, 0.2, ref, 0.85));
    });
  };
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

  if (!floors.length) {
    // Nothing inside that the atlas knows of: a blank die in the part's colour, and what it is for.
    extras.push({ kind: "box", key: key("blank"), ref: own, center: centre(inset(whole), 0.02), size: [W - DECAP.gap, 0.02, D - DECAP.gap], color: mixHex(partColor, PACKAGE, 0.55), opacity: 1 });
    write(whole, whole.z + 0.3);
  } else if (symbolMode) {
    // One file: the die is that file, and its symbols are the cells.
    const file = (floors[0] as Extract<Floor, { kind: "file" }>).file;
    regions.set(0, whole);
    extras.push({ kind: "box", key: key("file:0"), ref: { type: "file", id, index: 0 }, center: centre(whole, 0.02), size: [whole.w, 0.02, whole.d], color: calm, opacity: 0.9 });
    frame("file:0", { type: "file", id, index: 0 }, whole, surface + 0.023);
    spots.add("files");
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
        frame(`floor:${floor.id}`, ref, r, surface + 0.093);
        spots.add("parts");
        // Names grow with their tiles on a big tray, so they read at the distance the tray is framed from.
        const text = Math.min(r.d * 0.45, Math.max(0.16, Math.min(r.w, r.d) * 0.1));
        if (text >= 0.06) extras.push({ kind: "print", key: key(`floor:${floor.id}:name`), ref, at: [r.x + 0.04, surface + 0.096, r.z + r.d / 2], text: nameOf?.(floor.id) ?? child?.raw.name ?? floor.id, height: text, width: r.w - 0.08, color: "#0b0f16", opacity: 0.9 });
        return;
      }
      if (floor.kind !== "file") return;
      const f = floor.file;
      const t = Math.min(1, (f.loc ? (100 * (f.complexity ?? 0)) / f.loc : 0) / DENSE);
      const color = f.test ? token(ASPECT_TOKENS.how ?? "accent-3") : !floor.measured ? calm : t < 0.5 ? mixHex(calm, token("warn"), t * 2) : mixHex(token("warn"), token("bad"), t * 2 - 1);
      const ref: DataRef = { type: "file", id, index: floor.measured ? floor.index : -1 - floor.index };
      extras.push({ kind: "box", key: key(`file:${i}`), ref, center: centre(r, 0.02), size: [r.w, 0.02, r.d], color: floor.measured ? mixHex(color, PACKAGE, 0.45) : mixHex(partColor, PACKAGE, 0.55), opacity: 1 });
      frame(`file:${i}`, ref, r, surface + 0.023);
      spots.add("files");
      // The file's name along the top of its region, and its cells below.
      const title = Math.min(floor.measured ? 0.14 : 0.19, r.d * 0.3);
      const named = title >= 0.06 && r.w > 0.35;
      if (named) extras.push({ kind: "print", key: key(`file:${i}:name`), ref, at: [r.x + 0.04, surface + 0.026, r.z + title * 0.7], text: baseName(f.path), height: title, width: r.w - 0.08, color: mixHex(color, "#ffffff", 0.6), opacity: 0.95, mono: true });
      const below: Rect = named ? { x: r.x, z: r.z + title * 1.3, w: r.w, d: Math.max(0.02, r.d - title * 1.3) } : r;
      if (f.symbols?.length) cells(f, floor.index, below, surface + 0.02);
      // A file the atlas only cites: say so, and how much of it, in place of cells nobody measured.
      if (!floor.measured && named && below.d > 0.2) {
        const cited = f.loc > 1 ? `cited · ${f.loc.toLocaleString("en")} lines` : "cited · not measured";
        extras.push({ kind: "print", key: key(`file:${i}:said`), ref, at: [r.x + 0.04, surface + 0.026, below.z + 0.12], text: cited, height: 0.12, width: r.w - 0.08, color: mixHex(ink, partColor, 0.5), opacity: 0.8, mono: true });
        if (floors.length === 1) write(r, below.z + 0.42);
      }
      for (let k = 0; k < Math.min(8, f.todos ?? 0); k++) {
        extras.push({ kind: "box", key: key(`todo:${i}:${k}`), ref, center: [r.x + 0.07 + k * 0.1, surface + 0.05, r.z + r.d - 0.04], size: [0.06, 0.06, 0.06], color: token("warn"), opacity: 1 });
      }
    });
  }

  // Notes: pips on the far corner of the region their evidence cites, or of the die when it cites none.
  const pips = new Map<number, number>();
  notes.forEach((note, n) => {
    if (written.has(n)) return;
    const at = floorFor(floors, note.evidence ?? []);
    const r = regions.get(at < 0 ? -1 : at) ?? whole;
    const k = pips.get(at) ?? 0;
    pips.set(at, k + 1);
    const ref: DataRef = { type: "entity", id, part: "pip", index: n };
    const center: Vec3 = [r.x + r.w - 0.08 - k * 0.14, surface + 0.16, r.z + 0.08];
    extras.push({ kind: "box", key: key(`note:${n}`), ref, center, size: [0.1, 0.1, 0.1], color: token(ASPECT_TOKENS[note.aspect] ?? "ink"), opacity: 1 });
    rim(`note:${n}`, ref, center, [0.1, 0.1, 0.1]);
    spots.add("notes");
  });

  // Connections: a gold pad on the die's edge per link, named on the frame beside it. What uses the
  // part is on the left, what it uses on the right, the busiest first. A link whose evidence cites a
  // file is bonded to that file's region; the others end in a stub.
  sides.forEach((side, s) => {
    if (!side.length) return;
    const sign = s === 0 ? -1 : 1;
    const head = cz - D / 2 + 0.12;
    const room = D - 0.34;
    const rows = Math.min(side.length, Math.max(1, Math.floor(room / DECAP.tight)));
    const shown = rows < side.length ? rows - 1 : rows;
    const pitch = Math.min(DECAP.pitch, room / rows);
    const edge = cx + (sign * W) / 2;
    const text = (n: number, value: string, color: string, opacity: number, ref: DataRef, part: string) =>
      extras.push({ kind: "print", key: key(`${part}:${s}:${n}`), ref, at: [edge + sign * 0.3, y0 + DECAP.tray + 0.006, n < 0 ? head : head + 0.22 + (n + 0.5) * pitch], text: value, height: n < 0 ? 0.11 : Math.min(0.17, pitch * 0.66), width: DECAP.frame - 0.42, color, opacity, align: s === 0 ? "right" : "left", mono: n < 0 });
    text(-1, s === 0 ? `USED BY ${side.length}` : `USES ${side.length}`, token("muted"), 0.9, own, "side");
    side.slice(0, shown).forEach((link, n) => {
      const z = head + 0.22 + (n + 0.5) * pitch;
      const ref: DataRef = { type: "edge", id: link.bundle.key };
      const color = String(link.bundle.look.params.color ?? token("accent-1"));
      extras.push({ kind: "box", key: key(`pad:${link.bundle.key}`), ref, center: [edge + sign * 0.15, y0 + DECAP.tray + 0.02, z], size: [0.14, 0.04, Math.min(0.14, pitch * 0.7)], color: GOLD, opacity: 1 });
      // The whole row answers for the link, pad and name, so it can be pointed at; its rim says so.
      const row = DECAP.frame - 0.12;
      extras.push({ kind: "box", key: key(`row:${link.bundle.key}`), ref, center: [edge + sign * (0.06 + row / 2), y0 + DECAP.tray + 0.002, z], size: [row, 0.004, pitch * 0.86], color: rimColor, opacity: 0.16 });
      spots.add("links");
      text(n, link.bundle.rels.length > 1 ? `${link.name} ×${link.bundle.rels.length}` : link.name, ink, 0.92, ref, "link");
      const from: Vec3 = [edge + sign * 0.15, y0 + DECAP.tray + 0.04, z];
      const reached = new Set(link.bundle.rels.map((r) => floorFor(floors, world.relationships[r]!.raw.evidence ?? [])).filter((i) => i >= 0));
      if (!reached.size || !measured) extras.push({ kind: "tube", key: key(`riser:${link.bundle.key}`), ref, points: [from, [edge - sign * 0.12, surface + 0.03, z]], radius: 0.012, color, opacity: 0.9 });
      for (const i of measured ? reached : []) {
        const r = regions.get(symbolMode ? 0 : i);
        if (!r) continue;
        const to: Vec3 = [r.x + r.w / 2, surface + 0.04, r.z + r.d / 2];
        extras.push({ kind: "tube", key: key(`riser:${link.bundle.key}:${i}`), ref, points: [from, [(from[0] + to[0]) / 2, surface + 0.4, (from[2] + to[2]) / 2], to], radius: 0.012, color, opacity: 0.9 });
      }
    });
    if (shown < side.length) text(shown, `and ${side.length - shown} more`, token("muted"), 0.9, own, "more");
  });
  // The key: what each kind of spot on this tray does when clicked.
  const KEY: [string, string][] = [["links", "gold pads: links"], ["notes", "squares: notes"], ["files", "plates: files"], ["parts", "tiles: parts inside"]];
  const said2 = KEY.filter(([k]) => spots.has(k)).map(([, text]) => text);
  if (said2.length) {
    extras.push({ kind: "print", key: key("key"), ref: own, at: [trayX - trayW / 2 + 0.14, y0 + DECAP.tray + 0.006, trayZ + trayD / 2 - DECAP.key / 2 - 0.02], text: `CLICK  ${said2.join(" · ")}`, height: 0.12, width: trayW - 0.28, color: token("muted"), opacity: 0.95, mono: true });
  }
  return extras;
});
