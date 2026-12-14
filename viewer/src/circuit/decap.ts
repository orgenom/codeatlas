// A chip with its lid off: the circuit's way to pull one thing apart.
//
// The stock X-ray (xray/index.ts) stacks a thing's files as floors above it,
// which on a board reads as a tower standing on a chip. A chip is opened the
// other way: above the part floats a small breakout board, the part's insides
// laid out on it the way the map lays out parts (x-ray card study, round 15:
// 1B 2C 3B 4B 5B 6B 7C 8B 9B 10B 11B 12B):
//
//   the board    in the part's own colour, darkened, with plated edges and a
//                mounting hole in each corner; its name printed in the back
//                corner and its kind, technology and size under it (3B)
//   chips        one per file, its area the file's lines of code, a black
//                package with its name on top (4B). An empty file is an
//                unfitted footprint. A long thin chip has its name along it
//   pins         one leg per symbol down the file's sides in line order (5B):
//                public ones long and gold, private ones short and tin, each
//                with a dot in its kind's colour and its name beside it (6B:
//                the metals carry the look, colour is kept for kinds)
//   parts        a container shows each child as the part it is on the map,
//                named, with its size and what is inside it (11B)
//   LEDs         one lit per note on the file its evidence cites (12B)
//   legs         one gull-wing leg per link out of the board's sides (7C):
//                what uses the part on the left, what it uses on the right,
//                the busiest first, each named past its leg's tip on a dark
//                backing. A copper trace with 45° bends runs from the leg to
//                the file the link's evidence cites (8B)
//   flex         an amber flex cable from the part's back edge up to the
//                board, as a lifted board stays connected (9B)
//
// Most atlases have no measured files, only the paths they cite. Such a part
// shows itself, drawn as on the map, with what the atlas does know printed
// under it: the paths it cites, what the part is for, then each note behind
// its LED (10B). A thing with nothing inside at all opens the same way.
//
// The board is bigger than the part (2C), so names fit, and its sides are only
// as wide as the legs need. It stands clear of anything taller under it, and
// things under it go unnamed while it is open (view/compose.ts). Every piece
// answers to the pointer as in the stock X-ray: the same refs, so the same cards.
//
// What a click does is shown before the click (opening-up study, round 14,
// pick 2B): every spot that acts has a fine light rim, a link's whole row (leg
// and name) answers for it, and the board's front edge prints the key. A tab
// at the back right corner puts the part back together (pick 9B).
import type { Vec3 } from "../layout/types";
import type { DataRef } from "../scene/dataref";
import { mixHex } from "../style/themes";
import type { FrameExtra, LayerContext } from "../view/layers";
import { ASPECT_TOKENS } from "../view/marks";
import { floorFor, SYMBOL_TOKENS, xrayStyles, type Floor } from "../xray/styles";
import { COPPER, GOLD, PACKAGE, TIN } from "./kit";

export const DECAP = {
  /** How far above the part the board floats. */
  lift: 0.7,
  /** The die: the part's size times `grow`, at least `least`, at most `most` (or the part's longer side), never more oblong than `oblong` to one. */
  grow: 1.7,
  least: 2.6,
  most: 7,
  oblong: 1.5,
  /** Then drawn `bigger` again, so file and symbol names fit (round 15, 2C): never under `smallest` nor over `largest`. */
  bigger: 1.5,
  smallest: 3.6,
  largest: 9,
  /** A part the atlas has no measured files for gets a die this wide (before `bigger`): there is less to lay out on it. */
  plain: 3.2,
  /** The board's thickness, and its margins: behind the die for the name, in front for the key, beside it for the legs. */
  board: 0.08,
  back: 0.78,
  front: 0.2,
  key: 0.26,
  legs: 0.42,
  bare: 0.3,
  /** Room one link takes down a side, at most and at least. Past the least, the rest are counted. */
  pitch: 0.34,
  tight: 0.2,
  /** Between chips, so their legs fit. */
  gap: 0.16,
  /** A chip's height, and the most legs one chip carries (the biggest symbols are kept). */
  chip: 0.09,
  pins: 40,
  /** The tab at the back right corner that puts the part back. */
  tab: 0.95,
  /** The tab beside it that opens the part's details (part card pick 13B), and the gap between them. */
  details: 1.2,
  tabGap: 0.12,
  /** How far a rim stands out round what it marks. */
  rim: 0.035,
  /** The smallest share of the die a file gets, so a tiny file can still be pointed at. */
  floor: 0.03,
};

/** The colours of a breakout board: the silkscreen, its fainter second line, the flex cable, the backing behind leg names. */
const SILK = "#eef2f8";
const FLEX = "#c8882a";
const FLEX_LINE = "#e0a54a";
const BACKING = "#0a0c10";
const HOLE = "#050608";
const CHIP_BODY = "#15171c";
const CHIP_NAME = "#c9ced8";
const CHIP_FACTS = "#8d94a1";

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

/** Rough width of a line of print, in scene units: the viewer's condensed sans and its mono run near half their height a letter. */
const printWidth = (text: string, height: number) => text.length * height * 0.5;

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
  const partTop = box.center[1] + box.size[1] / 2;
  const look = lookOf?.(id);
  const partColor = String(look?.params.color ?? calm);
  const measured = floors.some((f) => f.kind !== "file" || f.measured);
  const faint = mixHex(SILK, partColor, 0.45);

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
  const linkName = (l: (typeof links)[number]) => (l.bundle.rels.length > 1 ? `${l.name} ×${l.bundle.rels.length}` : l.name);

  // The die: as oblong as the part up to a point, then bigger so names fit, and smaller when there is little to lay out.
  const longer = Math.max(box.size[0], box.size[2]);
  const grown = Math.min(DECAP.largest, Math.min(Math.max(DECAP.least, longer * DECAP.grow), Math.max(DECAP.most, longer)) * DECAP.bigger);
  const base = Math.max(DECAP.smallest, Math.min(grown, Math.max(DECAP.most, longer)));
  const aspect = Math.min(DECAP.oblong, Math.max(1 / DECAP.oblong, box.size[0] / Math.max(0.01, box.size[2])));
  // What there is to say about a part nobody measured: the paths it cites, what it is for, then its notes, a line each.
  const notes = (entity.raw.notes ?? []).slice(0, 24);
  const LINE = 0.29;
  const plainW = DECAP.plain * DECAP.bigger;
  const chars = Math.floor((plainW - 0.3) / (0.19 * 0.5));
  const about = measured ? [] : wrap(String(entity.raw.summary ?? ""), chars, 4);
  const said = measured ? [] : notes.slice(0, 6).map((note) => wrap(note.text, chars - 2, 2));
  const citedShown = measured ? [] : floors.slice(0, 6);
  const own3d = Math.min(1.3, 1.5);
  const need = 0.75 + own3d + citedShown.length * 0.24 + (citedShown.length ? 0.25 : 0) + (about.length + said.reduce((a, lines) => a + lines.length, 0)) * LINE + (said.length ? 0.2 : 0);
  const busiest = Math.max(sides[0].length, sides[1].length);
  const [W, D] = measured
    ? aspect >= 1 ? [base, base / aspect] : [base * aspect, base]
    : [plainW, Math.min(DECAP.most + 1.5, Math.max(1.3, need, 0.6 + Math.min(busiest, 8) * DECAP.pitch))];

  // The board: the die, room behind it for the name and in front for the key, and each side as wide as its legs need.
  const margin = (s: 0 | 1) => (sides[s].length ? DECAP.legs : DECAP.bare);
  const x0 = cx - W / 2 - margin(0);
  const x1 = cx + W / 2 + margin(1);
  const z0 = cz - D / 2 - DECAP.back;
  const z1 = cz + D / 2 + DECAP.front + DECAP.key;
  const CW = x1 - x0;
  const CD = z1 - z0;
  const CX = (x0 + x1) / 2;
  const CZ = (z0 + z1) / 2;
  // Each side's names stand past the legs, off the board, as wide as the longest.
  const nameRoom = sides.map((side) =>
    side.length ? Math.min(3, Math.max(printWidth(`USED BY ${side.length}`, 0.11), ...side.map((l) => printWidth(linkName(l), 0.17)))) + 0.3 : 0,
  );
  const reach = [x0 - (nameRoom[0] ? nameRoom[0] + 0.34 : 0), x1 + (nameRoom[1] ? nameRoom[1] + 0.34 : 0)];
  // Above the part, and clear of anything taller that stands under the board or its names.
  let y0 = partTop + DECAP.lift;
  const midX = (reach[0]! + reach[1]!) / 2;
  const halfX = (reach[1]! - reach[0]!) / 2;
  for (const [other, b] of boxes) {
    if (other === id || !b.station || Math.abs(b.center[0] - midX) > halfX + b.size[0] / 2 || Math.abs(b.center[2] - CZ) > CD / 2 + b.size[2] / 2) continue;
    y0 = Math.max(y0, b.center[1] + b.size[1] / 2 + 0.25);
  }
  const top = y0 + DECAP.board;
  const surface = top;
  extras.push({ kind: "box", key: key("tray"), ref: own, center: [CX, y0 + DECAP.board / 2, CZ], size: [CW, DECAP.board, CD], color: mixHex(partColor, "#05070a", 0.72), opacity: 1 });
  // Plated edges and a mounting hole in each corner.
  const plated: [number, number, number, number][] = [[CW, 0.05, CX, z0 + 0.025], [CW, 0.05, CX, z1 - 0.025], [0.05, CD, x0 + 0.025, CZ], [0.05, CD, x1 - 0.025, CZ]];
  plated.forEach(([w, d, x, z], n) => extras.push({ kind: "box", key: key(`edge:${n}`), ref: own, center: [x, top + 0.003, z], size: [w, 0.006, d], color: GOLD, opacity: 1 }));
  [[x0 + 0.22, z0 + 0.22], [x1 - 0.22, z0 + 0.22], [x0 + 0.22, z1 - 0.22], [x1 - 0.22, z1 - 0.22]].forEach(([x, z], n) => {
    extras.push({ kind: "disc", key: key(`hole:${n}`), ref: own, center: [x!, top + 0.006, z!], radius: 0.11, height: 0.012, color: GOLD, opacity: 1 });
    extras.push({ kind: "disc", key: key(`hole:${n}:in`), ref: own, center: [x!, top + 0.008, z!], radius: 0.065, height: 0.016, color: HOLE, opacity: 1 });
  });
  // The flex cable: from the part's back edge, back and up, into the board's underside behind the die.
  const flexW = Math.min(box.size[0] * 0.7, 1.1);
  const partBack = cz - box.size[2] / 2;
  extras.push({
    kind: "ribbon",
    key: key("tie"),
    ref: own,
    points: [[cx, partTop + 0.012, partBack + 0.06], [cx, partTop + 0.1, partBack - 0.9], [cx, y0 - 0.25, z0 - 0.7], [cx, y0 - 0.006, z0 + 0.6]],
    width: flexW,
    color: FLEX,
    stripes: { count: 5, color: FLEX_LINE },
    opacity: 0.95,
  });
  extras.push({ kind: "box", key: key("tie:part"), ref: own, center: [cx, partTop + 0.025, partBack + 0.08], size: [flexW + 0.1, 0.05, 0.16], color: "#22252b", opacity: 1 });
  extras.push({ kind: "box", key: key("tie:board"), ref: own, center: [cx, y0 - 0.025, z0 + 0.62], size: [flexW + 0.1, 0.05, 0.16], color: "#22252b", opacity: 1 });

  // The name, printed in the back corner, its facts under it; the tab that puts it back in the other corner.
  const loc = Number((entity.raw.metrics as Record<string, number> | undefined)?.loc ?? 0);
  const facts = [entity.raw.kind.replace(/_/g, " "), ...(entity.raw.tech ?? []).slice(0, 2), loc ? `${loc.toLocaleString("en")} lines` : ""].filter(Boolean).join(" · ");
  const nameWidth = CW - 0.9 - DECAP.tab - DECAP.tabGap - DECAP.details - 0.3;
  extras.push({ kind: "print", key: key("lid"), ref: own, at: [x0 + 0.45, top + 0.006, z0 + 0.3], text: nameOf?.(id) ?? entity.raw.name, height: 0.28, width: nameWidth, color: SILK, opacity: 0.97, bold: true });
  extras.push({ kind: "print", key: key("lid:facts"), ref: own, at: [x0 + 0.45, top + 0.006, z0 + 0.6], text: facts, height: 0.13, width: nameWidth, color: faint, opacity: 0.92, mono: true });
  const close: DataRef = { type: "entity", id, part: "close" };
  const tabAt: Vec3 = [x1 - 0.42 - DECAP.tab / 2, top + 0.025, z0 + 0.38];
  extras.push({ kind: "box", key: key("close"), ref: close, center: tabAt, size: [DECAP.tab, 0.05, 0.42], color: mixHex(ink, PACKAGE, 0.72), opacity: 1 });
  extras.push({ kind: "print", key: key("close:name"), ref: close, at: [tabAt[0], tabAt[1] + 0.03, tabAt[2]], text: "× PUT BACK", height: 0.15, width: DECAP.tab - 0.1, color: ink, opacity: 0.95, align: "center", mono: true, bold: true });
  // Beside it, the way into the part's details, said on the part itself (part card pick 13B).
  const details: DataRef = { type: "entity", id, part: "details" };
  const detailsAt: Vec3 = [tabAt[0] - DECAP.tab / 2 - DECAP.tabGap - DECAP.details / 2, tabAt[1], tabAt[2]];
  extras.push({ kind: "box", key: key("details"), ref: details, center: detailsAt, size: [DECAP.details, 0.05, 0.42], color: mixHex(token("accent-1"), PACKAGE, 0.55), opacity: 1 });
  extras.push({ kind: "print", key: key("details:name"), ref: details, at: [detailsAt[0], detailsAt[1] + 0.03, detailsAt[2]], text: "DETAILS · D", height: 0.15, width: DECAP.details - 0.1, color: ink, opacity: 0.97, align: "center", mono: true, bold: true });

  /** A fine light rim round a spot that acts: it says "this can be clicked" before the pointer gets there. */
  const rimColor = mixHex(ink, PACKAGE, 0.35);
  const rim = (k: string, ref: DataRef, center: Vec3, size: Vec3) =>
    extras.push({ kind: "box", key: key(`rim:${k}`), ref, center: [center[0], center[1] - size[1] / 2 - 0.004, center[2]], size: [size[0] + DECAP.rim * 2, 0.008, size[2] + DECAP.rim * 2], color: rimColor, opacity: 0.55 });
  /** A rectangle's rim: four fine bars round its edge, so what lies between them keeps its own colour. */
  const frame = (k: string, ref: DataRef, r: Rect, y: number, color = rimColor, opacity = 0.5) => {
    const t = 0.018;
    const bars: [number, number, number, number][] = [[r.x + r.w / 2, r.z + t / 2, r.w, t], [r.x + r.w / 2, r.z + r.d - t / 2, r.w, t], [r.x + t / 2, r.z + r.d / 2, t, r.d], [r.x + r.w - t / 2, r.z + r.d / 2, t, r.d]];
    bars.forEach(([x, z, w, d], n) => extras.push({ kind: "box", key: key(`rim:${k}:${n}`), ref, center: [x, y, z], size: [w, 0.006, d], color, opacity }));
  };
  /** A hit row: a faint flat strip that answers for something drawn small (a leg and its name), so it can be pointed at. */
  const row = (k: string, ref: DataRef, xa: number, xb: number, z: number, d: number, y: number, opacity = 0.16) =>
    extras.push({ kind: "box", key: key(k), ref, center: [(xa + xb) / 2, y, z], size: [Math.abs(xb - xa), 0.004, d], color: rimColor, opacity });
  /** A lit LED for a note: a pale body, the light in the note's colour, and its glow on the board. */
  const led = (n: number, x: number, y: number, z: number) => {
    const ref: DataRef = { type: "entity", id, part: "pip", index: n };
    const color = token(ASPECT_TOKENS[notes[n]!.aspect] ?? "ink");
    extras.push({ kind: "box", key: key(`note:${n}:base`), ref, center: [x, y + 0.015, z], size: [0.12, 0.03, 0.08], color: "#e9e4d8", opacity: 1 });
    extras.push({ kind: "box", key: key(`note:${n}`), ref, center: [x, y + 0.0375, z], size: [0.07, 0.035, 0.06], color: mixHex(color, "#ffffff", 0.2), opacity: 1 });
    extras.push({ kind: "disc", key: key(`note:${n}:glow`), ref, center: [x, y + 0.058, z], radius: 0.13, height: 0.002, color, opacity: 0.28 });
    rim(`note:${n}`, ref, [x, y + 0.03, z], [0.12, 0.06, 0.08]);
    spots.add("notes");
  };
  /** Which kinds of spot this board has, for the key along its front edge. */
  const spots = new Set<string>();

  const symbolMode = floors.some((f) => f.kind === "symbol");
  const span = (file: Extract<Floor, { kind: "file" }>["file"], sub: number) => Math.max(1, (file.symbols![sub]!.end ?? file.symbols![sub]!.line) - file.symbols![sub]!.line + 1);
  const whole: Rect = { x: cx - W / 2, z: cz - D / 2, w: W, d: D };
  const inset = (r: Rect, by: number): Rect => ({ x: r.x + by / 2, z: r.z + by / 2, w: Math.max(0.02, r.w - by), d: Math.max(0.02, r.d - by) });
  const centre = (r: Rect, height: number, at = surface): Vec3 => [r.x + r.w / 2, at + height / 2, r.z + r.d / 2];
  /** Notes written out on the board, so they get no LED of their own elsewhere. */
  const written = new Set<number>();
  /** Where each floor's region is and how high what stands on it is, so notes and traces can find it. */
  const regions = new Map<number, { r: Rect; h: number }>();

  /** A part drawn as the map draws it, fitted into a rectangle on the board. */
  const drawPart = (k: string, ref: DataRef, of: string, r: Rect, tall: number) => {
    const shape = lookOf?.(of);
    if (!shape) return;
    extras.push({ kind: "part", key: key(k), ref, shape: shape.shape, params: shape.params, center: [r.x + r.w / 2, surface + tall / 2, r.z + r.d / 2], size: [r.w, tall, r.d] });
  };

  /** A file's chip: a black package, its name on top, and its symbols as legs down its sides. */
  const chip = (floor: Extract<Floor, { kind: "file" }>, i: number, r: Rect) => {
    const f = floor.file;
    const ref: DataRef = { type: "file", id, index: floor.measured ? floor.index : -1 - floor.index };
    spots.add("files");
    // An empty file: a footprint with nothing fitted, as on a board where a part is left off.
    if (floor.measured && !f.loc) {
      regions.set(i, { r, h: 0.004 });
      frame(`file:${i}`, ref, r, surface + 0.004, SILK, 0.45);
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([a, b], n) =>
        extras.push({ kind: "box", key: key(`file:${i}:pad:${n}`), ref, center: [r.x + r.w / 2 + a! * (r.w / 2 - 0.06), surface + 0.002, r.z + r.d / 2 + b! * (r.d / 2 - 0.06)], size: [0.06, 0.004, 0.06], color: TIN, opacity: 1 }),
      );
      extras.push({ kind: "box", key: key(`file:${i}`), ref, center: centre(r, 0.002), size: [r.w, 0.002, r.d], color: mixHex(partColor, "#05070a", 0.78), opacity: 1 });
      if (r.w > 0.35 && r.d > 0.18) extras.push({ kind: "print", key: key(`file:${i}:name`), ref, at: [r.x + 0.08, surface + 0.006, r.z + r.d / 2], text: baseName(f.path), height: Math.min(0.12, r.d * 0.3), width: r.w - 0.16, color: faint, opacity: 0.8, mono: true });
      return;
    }
    const h = DECAP.chip;
    const chipTop = surface + h;
    regions.set(i, { r, h });
    const fill = f.test ? mixHex(mixHex(token(ASPECT_TOKENS.how ?? "accent-3"), "#1b1e24", 0.7), "#0b0d12", 0.35) : CHIP_BODY;
    extras.push({ kind: "box", key: key(`file:${i}`), ref, center: centre(r, h), size: [r.w, h, r.d], color: fill, opacity: 1 });
    frame(`file:${i}`, ref, r, chipTop + 0.003);
    extras.push({ kind: "disc", key: key(`file:${i}:pin1`), ref, center: [r.x + r.w - 0.07, chipTop + 0.003, r.z + r.d - 0.07], radius: 0.03, height: 0.004, color: "#0a0b0d", opacity: 1 });
    const symbols = f.symbols ?? [];
    // A long thin chip has its name printed along its length, as real chips do.
    const along = r.w < 0.9 && r.d > r.w * 1.8 && r.w > 0.16;
    const named = along || (r.w > 0.35 && r.d > 0.18);
    const title = Math.min(0.14, r.d * 0.3);
    if (along) extras.push({ kind: "print", key: key(`file:${i}:name`), ref, at: [r.x + r.w / 2, chipTop + 0.006, r.z + r.d - 0.1], text: baseName(f.path), height: Math.min(0.14, r.w * 0.45), width: r.d - 0.2, color: CHIP_NAME, opacity: 0.95, mono: true, turned: true });
    else if (named) extras.push({ kind: "print", key: key(`file:${i}:name`), ref, at: [r.x + 0.05, chipTop + 0.006, r.z + title * 0.75], text: baseName(f.path), height: title, width: r.w - 0.1, color: CHIP_NAME, opacity: 0.95, mono: true });
    // A file the atlas only cites: say so, and how much of it.
    if (!floor.measured && named && !along && r.d > title * 3) {
      const cited = f.loc > 1 ? `cited · ${f.loc.toLocaleString("en")} lines` : "cited · not measured";
      extras.push({ kind: "print", key: key(`file:${i}:said`), ref, at: [r.x + 0.05, chipTop + 0.006, r.z + title * 2.1], text: cited, height: title * 0.8, width: r.w - 0.1, color: CHIP_FACTS, opacity: 0.85, mono: true });
    }
    if (!symbols.length) {
      // Plain legs along its sides, so it reads as a chip.
      const n = Math.max(2, Math.min(10, Math.floor(r.d / 0.14)));
      for (let k = 0; k < n; k++) {
        const z = r.z + ((k + 0.5) * r.d) / n;
        for (const [s, x] of [[0, r.x - 0.04], [1, r.x + r.w + 0.04]] as const) extras.push({ kind: "box", key: key(`file:${i}:leg:${k}:${s}`), ref, center: [x, surface + 0.0125, z], size: [0.08, 0.025, 0.04], color: TIN, opacity: 1 });
      }
    } else {
      // Its symbols: a leg each down its sides in line order, left side first. The biggest are kept.
      let subs = symbols.map((_, sub) => sub);
      if (subs.length > DECAP.pins) subs = subs.sort((a, b) => span(f, b) - span(f, a)).slice(0, DECAP.pins).sort((a, b) => a - b);
      const half = Math.ceil(subs.length / 2);
      const pitch = Math.min(0.22, (r.d - 0.12) / Math.max(1, half));
      subs.forEach((sub, j) => {
        const s = symbols[sub]!;
        const left = j < half;
        const n = left ? j : j - half;
        const z = r.z + 0.06 + (n + 0.5) * pitch + (r.d - 0.12 - half * pitch) / 2;
        const len = s.public ? 0.16 : 0.08;
        const sref: DataRef = { type: "symbol", id, index: floor.index, sub };
        const legX = left ? r.x - len / 2 : r.x + r.w + len / 2;
        extras.push({ kind: "box", key: key(`sym:${floor.index}:${sub}`), ref: sref, center: [legX, surface + 0.0125, z], size: [len, 0.025, Math.min(0.06, pitch * 0.5)], color: s.public ? GOLD : TIN, opacity: 1 });
        extras.push({ kind: "box", key: key(`sym:${floor.index}:${sub}:dot`), ref: sref, center: [left ? r.x - len + 0.02 : r.x + r.w + len - 0.02, surface + 0.04, z], size: [0.035, 0.03, 0.035], color: token(SYMBOL_TOKENS[s.kind] ?? "accent-1"), opacity: 1 });
        const th = Math.min(0.11, pitch * 0.62);
        const printed = th >= 0.05 && r.w > 0.5 && !along;
        if (printed) extras.push({ kind: "print", key: key(`sym:${floor.index}:${sub}:name`), ref: sref, at: [left ? r.x + 0.09 : r.x + r.w - 0.09, chipTop + 0.006, z], text: s.name, height: th, width: r.w / 2 - 0.12, color: s.public ? "#e6e9ef" : CHIP_FACTS, opacity: 0.95, align: left ? "left" : "right", mono: true });
        // The leg and its name answer together.
        row(`sym:${floor.index}:${sub}:row`, sref, left ? r.x - len : r.x + r.w + len, left ? r.x + (printed ? r.w / 2 : 0.05) : r.x + r.w - (printed ? r.w / 2 : 0.05), z, pitch * 0.8, chipTop + 0.004, 0.035);
      });
    }
    for (let k = 0; k < Math.min(8, f.todos ?? 0); k++) {
      extras.push({ kind: "box", key: key(`todo:${i}:${k}`), ref, center: [r.x + 0.07 + k * 0.1, chipTop + 0.02, r.z + r.d - 0.05], size: [0.06, 0.04, 0.06], color: token("warn"), opacity: 1 });
    }
  };

  if (!measured) {
    // Nothing measured, or nothing inside: the part itself, as on the map, and what the atlas says of it under it.
    const r = inset(whole, 0.16);
    const tall = Math.min(1.3, r.d * 0.45);
    drawPart("self", own, id, { x: r.x + 0.15, z: r.z + 0.1, w: r.w - 0.3, d: tall - 0.1 }, Math.min(0.6, tall));
    let at = r.z + tall + 0.25;
    citedShown.forEach((floor, i) => {
      if (floor.kind !== "file") return;
      const ref: DataRef = { type: "file", id, index: -1 - floor.index };
      const lines = floor.file.loc > 1 ? ` · ${floor.file.loc.toLocaleString("en")} lines` : "";
      extras.push({ kind: "print", key: key(`file:${i}:name`), ref, at: [r.x + 0.06, surface + 0.006, at], text: `${floor.file.path}${lines}`, height: 0.15, width: r.w - 0.12, color: SILK, opacity: 0.9, mono: true });
      row(`file:${i}`, ref, r.x, r.x + r.w, at, 0.22, surface + 0.003, 0.1);
      spots.add("files");
      at += 0.24;
    });
    if (floors.length > citedShown.length) {
      extras.push({ kind: "print", key: key("file:more"), ref: own, at: [r.x + 0.06, surface + 0.006, at], text: `and ${floors.length - citedShown.length} more cited`, height: 0.12, width: r.w - 0.12, color: faint, opacity: 0.85, mono: true });
      at += 0.24;
    }
    if (citedShown.length) extras.push({ kind: "print", key: key("file:said"), ref: own, at: [r.x + 0.06, surface + 0.006, at - 0.06], text: "cited · not measured", height: 0.11, width: r.w - 0.12, color: faint, opacity: 0.85, mono: true });
    at += citedShown.length ? 0.25 : 0;
    // What it is for, then its notes, each behind its LED.
    const line = (k: string, text: string, indent: number, ref: DataRef, opacity: number) => {
      extras.push({ kind: "print", key: key(k), ref, at: [r.x + 0.08 + indent, surface + 0.006, at], text, height: 0.19, width: r.w - 0.16 - indent, color: SILK, opacity });
      at += LINE;
    };
    about.forEach((text, n) => line(`about:${n}`, text, 0, own, 0.92));
    if (said.length) at += 0.2;
    said.forEach((lines, n) => {
      if (at + lines.length * LINE > r.z + r.d + 0.1) return;
      written.add(n);
      led(n, r.x + 0.14, surface, at);
      lines.forEach((text, k) => line(`note:${n}:${k}`, text, 0.22, { type: "entity", id, part: "pip", index: n }, 0.85));
    });
  } else if (symbolMode) {
    // One file: the die is that file's chip, and its symbols are the legs.
    const r = inset(whole, DECAP.gap * 2);
    chip(floors[0] as Extract<Floor, { kind: "file" }>, 0, r);
    for (let i = 1; i < floors.length; i++) regions.set(i, regions.get(0)!);
  } else {
    const weight = (f: Floor) => (f.kind === "file" ? f.file.loc : f.kind === "entity" ? ((world.entities.get(f.id)?.raw.metrics as Record<string, number> | undefined)?.loc ?? 0) : 0);
    const raw = floors.map(weight);
    const total = raw.reduce((a, b) => a + b, 0);
    // With no sizes every region is the same. With sizes a small file still gets a share it can be pointed at.
    const weights = total > 0 ? raw.map((v) => Math.max(v, total * DECAP.floor)) : raw.map(() => 1);
    const rects = share(whole, weights);
    floors.forEach((floor, i) => {
      const r = inset(rects[i]!, DECAP.gap);
      if (floor.kind === "file") return chip(floor, i, r);
      if (floor.kind !== "entity") return;
      // A child: the part it is on the map, named, with its size and what it holds.
      const child = world.entities.get(floor.id);
      const ref: DataRef = { type: "entity", id: floor.id, part: "floor" };
      spots.add("parts");
      frame(`floor:${floor.id}`, ref, r, surface + 0.003);
      const title = Math.min(0.3, Math.max(0.1, Math.min(r.d * 0.22, r.w * 0.09)));
      const childLoc = Number((child?.raw.metrics as Record<string, number> | undefined)?.loc ?? 0);
      const inside = (child?.children.length ?? 0) + (world.files.get(floor.id)?.length ?? 0);
      const about = [child?.raw.kind.replace(/_/g, " ") ?? "part", childLoc ? `${childLoc.toLocaleString("en")} lines` : "", inside ? `▸ ${inside} inside` : ""].filter(Boolean).join(" · ");
      const named = r.w > 0.35 && r.d > title * 2;
      if (named) extras.push({ kind: "print", key: key(`floor:${floor.id}:name`), ref, at: [r.x + 0.06, surface + 0.006, r.z + title * 0.8], text: nameOf?.(floor.id) ?? child?.raw.name ?? floor.id, height: title, width: r.w - 0.12, color: SILK, opacity: 0.95, bold: true });
      const factsToo = named && r.d > title * 4;
      if (factsToo) extras.push({ kind: "print", key: key(`floor:${floor.id}:facts`), ref, at: [r.x + 0.06, surface + 0.006, r.z + title * 1.9], text: about, height: title * 0.55, width: r.w - 0.12, color: faint, opacity: 0.9, mono: true });
      const used = !named ? 0.05 : factsToo ? title * 2.5 : title * 1.5;
      const room: Rect = { x: r.x + 0.08, z: r.z + used, w: Math.max(0.05, r.w - 0.16), d: Math.max(0.05, r.d - used - 0.08) };
      // The flat plate under it answers for the child too, so a click between its legs still lands on it.
      extras.push({ kind: "box", key: key(`floor:${floor.id}`), ref, center: centre(r, 0.002), size: [r.w, 0.002, r.d], color: mixHex(partColor, "#05070a", 0.8), opacity: 1 });
      const tall = Math.min(0.5, Math.max(0.15, Math.min(room.w, room.d) * 0.35));
      drawPart(`floor:${floor.id}:part`, ref, floor.id, room, tall);
      regions.set(i, { r, h: 0.002 });
    });
  }

  // Notes the board did not write out: an LED on the file their evidence cites, or on the die's corner.
  const lights = new Map<number, number>();
  notes.forEach((note, n) => {
    if (written.has(n)) return;
    const at = floorFor(floors, note.evidence ?? []);
    const place = regions.get(at) ?? { r: whole, h: 0 };
    const k = lights.get(at) ?? 0;
    lights.set(at, k + 1);
    led(n, place.r.x + place.r.w - 0.1 - k * 0.16, surface + place.h, place.r.z + 0.1);
  });

  // Links: a gull-wing leg each out of the board's sides, named past its tip on a dark backing. What
  // uses the part is on the left, what it uses on the right, the busiest first. A copper trace runs
  // in from the leg to the file the link's evidence cites; one that cites none stops at the die's edge.
  sides.forEach((side, s) => {
    if (!side.length) return;
    const sign = s === 0 ? -1 : 1;
    const head = cz - D / 2 + 0.12;
    const room = D - 0.34;
    const rows = Math.min(side.length, Math.max(1, Math.floor(room / DECAP.tight)));
    const shown = rows < side.length ? rows - 1 : rows;
    const pitch = Math.min(DECAP.pitch, room / rows);
    const edge = cx + (sign * W) / 2;
    const outer = s === 0 ? x0 : x1;
    const inner = cx + sign * (W / 2 + 0.26);
    const zAt = (n: number) => head + 0.22 + (n + 0.5) * pitch;
    const nameX = outer + sign * 0.44;
    const room2 = nameRoom[s]!;
    const zTop = head - 0.15;
    const zBot = zAt(Math.min(side.length, shown + 1) - 1) + pitch / 2 + 0.05;
    extras.push({ kind: "box", key: key(`side:${s}:back`), ref: own, center: [outer + sign * (0.34 + room2 / 2), top - 0.13, (zTop + zBot) / 2], size: [room2, 0.004, zBot - zTop], color: BACKING, opacity: 0.78 });
    const text = (n: number, value: string, color: string, opacity: number, ref: DataRef, part: string) =>
      extras.push({ kind: "print", key: key(`${part}:${s}:${n}`), ref, at: [nameX, top - 0.124, n < 0 ? head : zAt(n)], text: value, height: n < 0 ? 0.11 : Math.min(0.17, pitch * 0.66), width: room2 - 0.2, color, opacity, align: s === 0 ? "right" : "left", mono: n < 0 });
    text(-1, s === 0 ? `USED BY ${side.length}` : `USES ${side.length}`, faint, 0.9, own, "side");
    side.slice(0, shown).forEach((link, n) => {
      const z = zAt(n);
      const ref: DataRef = { type: "edge", id: link.bundle.key };
      const b = link.bundle.key;
      // The leg: out of the board's edge, down, and out again.
      extras.push({ kind: "box", key: key(`leg:${b}:0`), ref, center: [outer + sign * 0.09, top - 0.045, z], size: [0.18, 0.03, 0.07], color: TIN, opacity: 1 });
      extras.push({ kind: "box", key: key(`leg:${b}:1`), ref, center: [outer + sign * 0.18, top - 0.11, z], size: [0.03, 0.1, 0.07], color: TIN, opacity: 1 });
      extras.push({ kind: "box", key: key(`leg:${b}:2`), ref, center: [outer + sign * 0.25, top - 0.175, z], size: [0.14, 0.03, 0.07], color: TIN, opacity: 1 });
      // Its lead on the board, from the edge in towards the die: the pad that answers for the link.
      extras.push({ kind: "box", key: key(`pad:${b}`), ref, center: [(outer + inner) / 2, top + 0.0025, z], size: [Math.abs(outer - inner), 0.005, 0.05], color: GOLD, opacity: 1 });
      // The whole row answers for the link, lead, leg and name, so it can be pointed at; its rim says so.
      row(`row:${b}`, ref, inner, outer, z, pitch * 0.86, top + 0.001);
      row(`row:${b}:name`, ref, outer, outer + sign * (0.34 + room2), z, pitch * 0.86, top - 0.127);
      spots.add("links");
      text(n, linkName(link), ink, 0.95, ref, "link");
      // The copper trace: in to a lane beside the die, along it with 45° bends, and in to the file.
      const y = top + 0.004;
      const flat = (k: string, a: [number, number], c: [number, number]) => {
        const dx = c[0] - a[0];
        const dz = c[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 1e-3) return;
        extras.push({ kind: "box", key: key(`trace:${b}:${k}`), ref, center: [(a[0] + c[0]) / 2, y, (a[1] + c[1]) / 2], size: [len + 0.035, 0.006, 0.035], color: COPPER, opacity: 1, yaw: -Math.atan2(dz, dx) });
      };
      const via = (k: string, x: number, zz: number) => extras.push({ kind: "disc", key: key(`via:${b}:${k}`), ref, center: [x, y + 0.004, zz], radius: 0.035, height: 0.01, color: GOLD, opacity: 1 });
      const reached = measured ? [...new Set(link.bundle.rels.map((r) => floorFor(floors, world.relationships[r]!.raw.evidence ?? [])).filter((i) => i >= 0 && regions.has(i)))] : [];
      const lane = edge + sign * (0.08 + (n % 4) * 0.05);
      if (!reached.length) {
        flat("stub", [inner, z], [edge, z]);
        via("stub", edge - sign * 0.04, z);
      }
      for (const i of symbolMode ? [...new Set(reached.map(() => 0))] : reached) {
        const r = regions.get(i)!.r;
        const tz = Math.min(r.z + r.d - 0.08, Math.max(r.z + 0.08, z));
        const tx = s === 0 ? r.x + 0.06 : r.x + r.w - 0.06;
        const dz = tz - z;
        const c = Math.min(Math.abs(dz) / 2, 0.12) * Math.sign(dz);
        const ac = Math.abs(c);
        const path: [number, number][] =
          Math.abs(dz) < 0.02
            ? [[inner, z], [tx, z]]
            : [[inner, z], [lane + sign * ac, z], [lane, z + c], [lane, tz - c], [lane - sign * ac, tz], [tx, tz]];
        for (let k = 0; k < path.length - 1; k++) flat(`${i}:${k}`, path[k]!, path[k + 1]!);
        via(`${i}`, tx, tz);
      }
    });
    if (shown < side.length) text(shown, `and ${side.length - shown} more`, faint, 0.9, own, "more");
  });
  // The key: what each kind of spot on this board does when clicked.
  const KEY: [string, string][] = [["links", "legs: links"], ["notes", "lights: notes"], ["files", "chips: files"], ["parts", "parts: what is inside"]];
  const said2 = KEY.filter(([k]) => spots.has(k)).map(([, text]) => text);
  if (said2.length) {
    extras.push({ kind: "print", key: key("key"), ref: own, at: [x0 + 0.45, top + 0.006, z1 - DECAP.key / 2 - 0.06], text: `CLICK  ${said2.join(" · ")}`, height: 0.12, width: CW - 0.9, color: faint, opacity: 0.95, mono: true });
  }
  return extras;
});
