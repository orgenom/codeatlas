// The lifted card: a thing pulled apart onto a card that floats above it.
//
// This is the part every layout shares: where the card goes and how big it
// is, which links leave it on which side and in what order, how its files
// share the floor, where notes go, what can be clicked and how that is shown
// (a fine rim round each spot that acts, a row that answers for a link's
// whole line, a key along the front edge, a tab that puts the part back).
// What each piece looks like is a dress: the circuit's is a breakout board
// with chips and legs (circuit/decap.ts), the factory's a workshop floor with
// stations and belts (factory/xray.ts). A layout registers its own x-ray
// style that calls `liftedCard` with its dress.
//
// Every piece answers to the pointer as in the stock X-ray: the same refs, so
// the same cards. Keys start `xray:<id>:`.
import type { World } from "../atlas/world";
import type { Vec3 } from "../layout/types";
import type { DataRef } from "../scene/dataref";
import { mixHex } from "../style/themes";
import type { FrameExtra, LayerContext } from "../view/layers";
import { BOARD } from "../view/board";
import { ASPECT_TOKENS } from "../view/marks";
import { fileList, foldGenerated, isGenerated } from "./fileList";
import { floorFor, type Floor } from "./styles";

/** Sizes of a lifted card, in scene units. A dress may use its own. */
export interface CardSizes {
  /** How far above the part the card floats. */
  lift: number;
  /** The die: the part's size times `grow`, at least `least`, at most `most` (or the part's longer side), never more oblong than `oblong` to one. */
  grow: number;
  least: number;
  most: number;
  oblong: number;
  /** Then drawn `bigger` again, so file and symbol names fit: never under `smallest` nor over `largest`. */
  bigger: number;
  smallest: number;
  largest: number;
  /** A part the atlas has no measured files for gets a die this wide (before `bigger`): there is less to lay out on it. */
  plain: number;
  /** The card's thickness, and its margins: behind the die for the name, in front for the key, beside it for the links. */
  board: number;
  back: number;
  front: number;
  key: number;
  legs: number;
  bare: number;
  /** Room one link takes down a side, at most and at least. Past the least, the rest are counted. */
  pitch: number;
  tight: number;
  /** Between files, so what stands on their edges fits. */
  gap: number;
  /** A file's height, and the most symbols one file shows (the biggest are kept). */
  chip: number;
  pins: number;
  /** The tab at the back right corner that puts the part back. */
  tab: number;
  /** The tab beside it that opens the part's details, and the gap between them. */
  details: number;
  tabGap: number;
  /** How far a rim stands out round what it marks. */
  rim: number;
  /** The smallest share of the die a file gets, so a tiny file can still be pointed at. */
  floor: number;
}

export interface Rect {
  x: number;
  z: number;
  w: number;
  d: number;
}

/** Where the card ended up. */
export interface Board {
  /** The part's middle, top and box. */
  cx: number;
  cz: number;
  partTop: number;
  part: { center: Vec3; size: Vec3 };
  /** The die (where files stand), its size. */
  W: number;
  D: number;
  /** The card's edges, size and middle. */
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  CW: number;
  CD: number;
  CX: number;
  CZ: number;
  /** The card's underside and top. */
  y0: number;
  top: number;
  /** Whether a side carries links: 0 left (what uses it), 1 right (what it uses). */
  sides: [number, number];
}

/** A card is dark in every theme, so its print is light in every theme. */
const INK = "#e8edf6";

type FileFloor = Extract<Floor, { kind: "file" }>;
type EntityFloor = Extract<Floor, { kind: "entity" }>;

/** What a dress draws with: the card's context and the helpers every dress shares. */
export interface Card {
  id: string;
  world: World;
  ctx: LayerContext;
  sizes: CardSizes;
  token(name: string): string;
  key(part: string): string;
  push(extra: FrameExtra): void;
  /** The part itself: what a click on the card's body answers for. */
  own: DataRef;
  /** The part's colour, and a faint print colour tinted by it. */
  partColor: string;
  faint: string;
  ink: string;
  calm: string;
  /** The card's floor: where files stand. Set once the card is placed. */
  surface: number;
  /** Which kinds of spot the card has, for the key along its front edge. */
  spots: Set<string>;
  /** A fine light rim under a spot that acts. */
  rim(k: string, ref: DataRef, center: Vec3, size: Vec3): void;
  /** A rectangle's rim: four fine bars round its edge. */
  frame(k: string, ref: DataRef, r: Rect, y: number, color?: string, opacity?: number): void;
  /** A faint flat strip that answers for something drawn small. */
  row(k: string, ref: DataRef, xa: number, xb: number, z: number, d: number, y: number, opacity?: number): void;
  /** A part drawn as the map draws it, fitted into a rectangle on the card. */
  drawPart(k: string, ref: DataRef, of: string, r: Rect, tall: number): void;
  /** The middle of a rectangle, `height` tall, standing on `at`. */
  centre(r: Rect, height: number, at?: number): Vec3;
  /** The rim colour every spot that acts uses. */
  rimColor: string;
}

/** How a layout dresses the card. Each hook draws one piece; the card decides where. */
export interface Dress {
  sizes: CardSizes;
  /** The main print colour on the card, and the dark backing behind link names. */
  silk: string;
  backing: string;
  /** The faint print colour for a part of this colour. */
  faint(partColor: string): string;
  /** The rim colour for spots that act. */
  rimColor(ink: string): string;
  /** The card itself, and what joins it to the part. */
  board(card: Card, b: Board): void;
  tie(card: Card, b: Board): void;
  /** The part's name, its facts under it, and the tab that puts it back (ref part "close", key "close"). */
  title(card: Card, b: Board, name: string, facts: string): void;
  /** A file: what stands for it in `r`, its symbols and markers. Returns how high it stands, for notes and routes. */
  file(card: Card, floor: FileFloor, i: number, r: Rect): number;
  /** A child of a container, in `r`. */
  child(card: Card, floor: EntityFloor, r: Rect): void;
  /** A note's light at x, y, z in its colour. Returns the box its rim goes round. */
  note(card: Card, n: number, x: number, y: number, z: number, color: string, ref: DataRef): { center: Vec3; size: Vec3 };
  /** Where a link leaves the card's side: from `inner` on the card out past `outer`, at z. */
  linkEnd(card: Card, b: Board, s: 0 | 1, outer: number, inner: number, z: number, ref: DataRef, bundle: string): void;
  /** A run of route on the card from a to c, and the mark where a route ends. */
  lane(card: Card, k: string, a: [number, number], c: [number, number], y: number, ref: DataRef): void;
  laneEnd(card: Card, k: string, x: number, z: number, y: number, ref: DataRef): void;
  /** How routes turn: at 45 degrees (copper) or square (paint). */
  bends: 45 | 90;
  /**
   * For a part nobody measured: draw the part itself, and anything behind its words (a notice board).
   * `backing` returns how high its top stands over the card's surface: the words, rows and lights are
   * printed on that top, never under it (prints are drawn without writing depth, so a print a hair below
   * a solid top is hidden or torn, more so from far away).
   */
  plain: { showPart: boolean; backing?(card: Card, r: Rect, height: number): number };
  /** What each kind of spot is called in the key: links, notes, files, parts. */
  keyWords: Record<"links" | "notes" | "files" | "parts", string>;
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

export const baseName = (path: string) => path.replace(/\/+$/, "").split("/").pop() ?? path;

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
export const printWidth = (text: string, height: number) => text.length * height * 0.5;

/** A child of a container as the circuit draws it, and the factory's painted pads: the part it is on the map, named, with its size and what is inside it. */
export function childAsPart(card: Card, floor: EntityFloor, r: Rect, silk: string, pad: string): void {
  const { world, key, push, surface } = card;
  const nameOf = card.ctx.nameOf;
  const child = world.entities.get(floor.id);
  const ref: DataRef = { type: "entity", id: floor.id, part: "floor" };
  card.spots.add("parts");
  card.frame(`floor:${floor.id}`, ref, r, surface + 0.003);
  const title = Math.min(0.3, Math.max(0.1, Math.min(r.d * 0.22, r.w * 0.09)));
  const childLoc = Number((child?.raw.metrics as Record<string, number> | undefined)?.loc ?? 0);
  const inside = (child?.children.length ?? 0) + (world.files.get(floor.id)?.length ?? 0);
  const about = [child?.raw.kind.replace(/_/g, " ") ?? "part", childLoc ? `${childLoc.toLocaleString("en")} lines` : "", inside ? `▸ ${inside} inside` : ""].filter(Boolean).join(" · ");
  const named = r.w > 0.35 && r.d > title * 2;
  if (named) push({ kind: "print", key: key(`floor:${floor.id}:name`), ref, at: [r.x + 0.06, surface + 0.006, r.z + title * 0.8], text: nameOf?.(floor.id) ?? child?.raw.name ?? floor.id, height: title, width: r.w - 0.12, color: silk, opacity: 0.95, bold: true });
  const factsToo = named && r.d > title * 4;
  if (factsToo) push({ kind: "print", key: key(`floor:${floor.id}:facts`), ref, at: [r.x + 0.06, surface + 0.006, r.z + title * 1.9], text: about, height: title * 0.55, width: r.w - 0.12, color: card.faint, opacity: 0.9, mono: true });
  const used = !named ? 0.05 : factsToo ? title * 2.5 : title * 1.5;
  const room: Rect = { x: r.x + 0.08, z: r.z + used, w: Math.max(0.05, r.w - 0.16), d: Math.max(0.05, r.d - used - 0.08) };
  // The flat plate under it answers for the child too, so a click between its legs still lands on it.
  push({ kind: "box", key: key(`floor:${floor.id}`), ref, center: card.centre(r, 0.002), size: [r.w, 0.002, r.d], color: pad, opacity: 1 });
  const tall = Math.min(0.5, Math.max(0.15, Math.min(room.w, room.d) * 0.35));
  card.drawPart(`floor:${floor.id}:part`, ref, floor.id, room, tall);
}

/** Lay a thing out on a lifted card in a dress. */
export function liftedCard(ctx: LayerContext, id: string, floors: Floor[], dress: Dress): FrameExtra[] {
  const { world, boxes, tokens, bundles, lookOf, nameOf } = ctx;
  // The card's print, and the rows it stands in, against its usual size.
  const K = BOARD.cardPrint;
  const S = K === 1 ? dress.sizes : { ...dress.sizes, pitch: dress.sizes.pitch * K, tight: dress.sizes.tight * K, back: dress.sizes.back * K, key: dress.sizes.key * K };
  const box = boxes.get(id)!;
  const entity = world.entities.get(id)!;
  const token = (name: string) => tokens[name] ?? "#888888";
  const calm = mixHex(token("muted"), token("surface"), 0.35);
  const ink = INK;
  const key = (part: string) => `xray:${id}:${part}`;
  const own: DataRef = { type: "entity", id };
  const extras: FrameExtra[] = [];
  const push = (e: FrameExtra) => extras.push(e);

  const [cx, , cz] = box.center;
  const partTop = box.center[1] + box.size[1] / 2;
  const look = lookOf?.(id);
  const partColor = String(look?.params.color ?? calm);
  const measured = floors.some((f) => f.kind !== "file" || f.measured);
  const SILK = dress.silk;
  const faint = dress.faint(partColor);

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
  const grown = Math.min(S.largest, Math.min(Math.max(S.least, longer * S.grow), Math.max(S.most, longer)) * S.bigger);
  const base = Math.max(S.smallest, Math.min(grown, Math.max(S.most, longer)));
  const aspect = Math.min(S.oblong, Math.max(1 / S.oblong, box.size[0] / Math.max(0.01, box.size[2])));
  // What there is to say about a part nobody measured: the paths it cites, what it is for, then its notes, a line each.
  const notes = (entity.raw.notes ?? []).slice(0, 24);
  const LINE = 0.29 * K;
  const plainW = S.plain * S.bigger;
  const chars = Math.floor((plainW - 0.3) / (0.19 * K * 0.5));
  const about = measured ? [] : wrap(String(entity.raw.summary ?? ""), chars, 4);
  const said = measured ? [] : notes.slice(0, Math.round(6 / K)).map((note) => wrap(note.text, chars - 2, 2));
  const citedShown = measured ? [] : floors.slice(0, 6);
  const own3d = dress.plain.showPart ? Math.min(1.3, 1.5) : 0;
  const need = 0.75 + own3d + citedShown.length * 0.24 + (citedShown.length ? 0.25 : 0) + (about.length + said.reduce((a, lines) => a + lines.length, 0)) * LINE + (said.length ? 0.2 : 0);
  const busiest = Math.max(sides[0].length, sides[1].length);
  const [W, D] = measured
    ? aspect >= 1 ? [base, base / aspect] : [base * aspect, base]
    : [plainW, Math.min(S.most + 1.5, Math.max(1.3, need, 0.6 + Math.min(busiest, 8) * S.pitch))];

  // The card: the die, room behind it for the name and in front for the key, and each side as wide as its links need.
  const margin = (s: 0 | 1) => (sides[s].length ? S.legs : S.bare);
  const x0 = cx - W / 2 - margin(0);
  const x1 = cx + W / 2 + margin(1);
  const z0 = cz - D / 2 - S.back;
  const z1 = cz + D / 2 + S.front + S.key;
  const CW = x1 - x0;
  const CD = z1 - z0;
  const CX = (x0 + x1) / 2;
  const CZ = (z0 + z1) / 2;
  // Each side's names stand past the link ends, off the card, as wide as the longest.
  const nameRoom = sides.map((side) =>
    side.length ? Math.min(3 * K, Math.max(printWidth(`USED BY ${side.length}`, 0.11 * K), ...side.map((l) => printWidth(linkName(l), 0.17 * K)))) + 0.3 : 0,
  );
  const reach = [x0 - (nameRoom[0] ? nameRoom[0] + 0.34 : 0), x1 + (nameRoom[1] ? nameRoom[1] + 0.34 : 0)];
  // Above the part, and clear of anything taller that stands under the card or its names.
  let y0 = partTop + S.lift;
  const midX = (reach[0]! + reach[1]!) / 2;
  const halfX = (reach[1]! - reach[0]!) / 2;
  for (const [other, b] of boxes) {
    if (other === id || !b.station || Math.abs(b.center[0] - midX) > halfX + b.size[0] / 2 || Math.abs(b.center[2] - CZ) > CD / 2 + b.size[2] / 2) continue;
    y0 = Math.max(y0, b.center[1] + b.size[1] / 2 + 0.25);
  }
  const top = y0 + S.board;
  const surface = top;
  const board: Board = { cx, cz, partTop, part: box, W, D, x0, x1, z0, z1, CW, CD, CX, CZ, y0, top, sides: [sides[0].length, sides[1].length] };

  const rimColor = dress.rimColor(ink);
  const card: Card = {
    id,
    world,
    ctx,
    sizes: S,
    token,
    key,
    push,
    own,
    partColor,
    faint,
    ink,
    calm,
    surface,
    spots: new Set<string>(),
    rimColor,
    /** A fine light rim round a spot that acts: it says "this can be clicked" before the pointer gets there. */
    rim: (k, ref, center, size) =>
      push({ kind: "box", key: key(`rim:${k}`), ref, center: [center[0], center[1] - size[1] / 2 - 0.004, center[2]], size: [size[0] + S.rim * 2, 0.008, size[2] + S.rim * 2], color: rimColor, opacity: 0.55 }),
    /** A rectangle's rim: four fine bars round its edge, so what lies between them keeps its own colour. */
    frame: (k, ref, r, y, color = rimColor, opacity = 0.5) => {
      const t = 0.018;
      const bars: [number, number, number, number][] = [[r.x + r.w / 2, r.z + t / 2, r.w, t], [r.x + r.w / 2, r.z + r.d - t / 2, r.w, t], [r.x + t / 2, r.z + r.d / 2, t, r.d], [r.x + r.w - t / 2, r.z + r.d / 2, t, r.d]];
      bars.forEach(([x, z, w, d], n) => push({ kind: "box", key: key(`rim:${k}:${n}`), ref, center: [x, y, z], size: [w, 0.006, d], color, opacity }));
    },
    /** A hit row: a faint flat strip that answers for something drawn small (a leg and its name), so it can be pointed at. */
    row: (k, ref, xa, xb, z, d, y, opacity = 0.16) => push({ kind: "box", key: key(k), ref, center: [(xa + xb) / 2, y, z], size: [Math.abs(xb - xa), 0.004, d], color: rimColor, opacity }),
    drawPart: (k, ref, of, r, tall) => {
      const shape = lookOf?.(of);
      if (!shape) return;
      push({ kind: "part", key: key(k), ref, shape: shape.shape, params: shape.params, center: [r.x + r.w / 2, surface + tall / 2, r.z + r.d / 2], size: [r.w, tall, r.d] });
    },
    centre: (r, height, at = surface) => [r.x + r.w / 2, at + height / 2, r.z + r.d / 2],
  };
  const { spots, rim, row } = card;

  dress.board(card, board);
  dress.tie(card, board);

  // The name and its facts; the tab that puts it back.
  const loc = Number((entity.raw.metrics as Record<string, number> | undefined)?.loc ?? 0);
  const facts = [entity.raw.kind.replace(/_/g, " "), ...(entity.raw.tech ?? []).slice(0, 2), loc ? `${loc.toLocaleString("en")} lines` : ""].filter(Boolean).join(" · ");
  dress.title(card, board, nameOf?.(id) ?? entity.raw.name, facts);

  /** A note's light: the dress draws it, the card rims it. */
  const led = (n: number, x: number, y: number, z: number) => {
    const ref: DataRef = { type: "entity", id, part: "pip", index: n };
    const color = token(ASPECT_TOKENS[notes[n]!.aspect] ?? "ink");
    const at = dress.note(card, n, x, y, z, color, ref);
    rim(`note:${n}`, ref, at.center, at.size);
    spots.add("notes");
  };

  const symbolMode = floors.some((f) => f.kind === "symbol");
  const whole: Rect = { x: cx - W / 2, z: cz - D / 2, w: W, d: D };
  const inset = (r: Rect, by: number): Rect => ({ x: r.x + by / 2, z: r.z + by / 2, w: Math.max(0.02, r.w - by), d: Math.max(0.02, r.d - by) });
  /** Notes written out on the card, so they get no light of their own elsewhere. */
  const written = new Set<number>();
  /** Where each floor's region is and how high what stands on it is, so notes and routes can find it. */
  const regions = new Map<number, { r: Rect; h: number }>();
  const file = (floor: FileFloor, i: number, r: Rect) => {
    spots.add("files");
    regions.set(i, { r, h: dress.file(card, floor, i, r) });
  };

  if (!measured) {
    // Nothing measured, or nothing inside: the part itself, as on the map, and what the atlas says of it under it.
    const r = inset(whole, 0.16);
    const tall = dress.plain.showPart ? Math.min(1.3, r.d * 0.45) : 0;
    // What the words stand on: the card's surface, or the top of the dress's backing.
    const on = surface + (dress.plain.backing?.(card, r, tall) ?? 0);
    if (dress.plain.showPart) card.drawPart("self", own, id, { x: r.x + 0.15, z: r.z + 0.1, w: r.w - 0.3, d: tall - 0.1 }, Math.min(0.6, tall));
    let at = r.z + tall + 0.25;
    citedShown.forEach((floor, i) => {
      if (floor.kind !== "file") return;
      const ref: DataRef = { type: "file", id, index: -1 - floor.index };
      const lines = floor.file.loc > 1 ? ` · ${floor.file.loc.toLocaleString("en")} lines` : "";
      push({ kind: "print", key: key(`file:${i}:name`), ref, at: [r.x + 0.06, on + 0.006, at], text: `${floor.file.path}${lines}`, height: 0.15, width: r.w - 0.12, color: SILK, opacity: 0.9, mono: true });
      row(`file:${i}`, ref, r.x, r.x + r.w, at, 0.22, on + 0.003, 0.1);
      spots.add("files");
      at += 0.24;
    });
    if (floors.length > citedShown.length) {
      push({ kind: "print", key: key("file:more"), ref: own, at: [r.x + 0.06, on + 0.006, at], text: `and ${floors.length - citedShown.length} more cited`, height: 0.12, width: r.w - 0.12, color: faint, opacity: 0.85, mono: true });
      at += 0.24;
    }
    if (citedShown.length) push({ kind: "print", key: key("file:said"), ref: own, at: [r.x + 0.06, on + 0.006, at - 0.06], text: "cited · not measured", height: 0.11, width: r.w - 0.12, color: faint, opacity: 0.85, mono: true });
    at += citedShown.length ? 0.25 : 0;
    // What it is for, then its notes, each behind its light.
    const line = (k: string, text: string, indent: number, ref: DataRef, opacity: number) => {
      push({ kind: "print", key: key(k), ref, at: [r.x + 0.08 + indent, on + 0.006, at], text, height: 0.19 * K, width: r.w - 0.16 - indent, color: SILK, opacity });
      at += LINE;
    };
    about.forEach((text, n) => line(`about:${n}`, text, 0, own, 0.92));
    if (said.length) at += 0.2;
    said.forEach((lines, n) => {
      if (at + lines.length * LINE > r.z + r.d + 0.1) return;
      written.add(n);
      led(n, r.x + 0.14, on, at);
      lines.forEach((text, k) => line(`note:${n}:${k}`, text, 0.22, { type: "entity", id, part: "pip", index: n }, 0.85));
    });
  } else if (symbolMode) {
    // One file: the die is that file, and its symbols stand down its sides.
    const r = inset(whole, S.gap * 2);
    file(floors[0] as FileFloor, 0, r);
    for (let i = 1; i < floors.length; i++) regions.set(i, regions.get(0)!);
  } else {
    const files = floors.flatMap((floor, index) => (floor.kind === "file" ? [{ floor, index }] : []));
    const listed = BOARD.card === "list" && files.length > 1;
    const made = listed ? files.filter((f) => isGenerated(f.floor.file.path)) : [];
    const folded = made.length < files.length ? made : []; // When a tool wrote them all, they are what there is to show.
    const placed = (i: number, r: Rect, h: number) => void (spots.add("files"), regions.set(i, { r, h }));
    const die = foldGenerated(card, whole, folded, placed);
    const kept = floors.flatMap((floor, index) => (folded.some((f) => f.index === index) ? [] : [{ floor, index }]));
    if (listed && files.length === floors.length) fileList(card, SILK, die, files.filter((f) => !folded.includes(f)), placed);
    else tile(die, kept);
  }

  /** Files and parts as rectangles of the die, each as big as its lines. */
  function tile(die: Rect, kept: readonly { floor: Floor; index: number }[]): void {
    const weight = (f: Floor) => (f.kind === "file" ? f.file.loc : f.kind === "entity" ? ((world.entities.get(f.id)?.raw.metrics as Record<string, number> | undefined)?.loc ?? 0) : 0);
    const raw = kept.map((k) => weight(k.floor));
    const total = raw.reduce((a, b) => a + b, 0);
    // With no sizes every region is the same. With sizes a small file still gets a share it can be pointed at.
    const weights = total > 0 ? raw.map((v) => Math.max(v, total * S.floor)) : raw.map(() => 1);
    const rects = share(die, weights);
    kept.forEach(({ floor, index: i }, n) => {
      const r = inset(rects[n]!, S.gap);
      if (floor.kind === "file") return file(floor, i, r);
      if (floor.kind !== "entity") return;
      dress.child(card, floor, r);
      regions.set(i, { r, h: 0.002 });
    });
  }

  // Notes the card did not write out: a light on the file their evidence cites, or on the die's corner.
  const lights = new Map<number, number>();
  notes.forEach((note, n) => {
    if (written.has(n)) return;
    const at = floorFor(floors, note.evidence ?? []);
    const place = regions.get(at) ?? { r: whole, h: 0 };
    const k = lights.get(at) ?? 0;
    lights.set(at, k + 1);
    led(n, place.r.x + place.r.w - 0.1 - k * 0.16, surface + place.h, place.r.z + 0.1);
  });

  // Links: one each out of the card's sides, named past its end on a dark backing. What uses the part
  // is on the left, what it uses on the right, the busiest first. A route runs in from the link's end
  // to the file the link's evidence cites; one that cites none stops at the die's edge.
  sides.forEach((side, s) => {
    if (!side.length) return;
    const sign = s === 0 ? -1 : 1;
    const head = cz - D / 2 + 0.12;
    const room = D - 0.34;
    const rows = Math.min(side.length, Math.max(1, Math.floor(room / S.tight)));
    const shown = rows < side.length ? rows - 1 : rows;
    const pitch = Math.min(S.pitch, room / rows);
    const edge = cx + (sign * W) / 2;
    const outer = s === 0 ? x0 : x1;
    const inner = cx + sign * (W / 2 + 0.26);
    const zAt = (n: number) => head + 0.22 + (n + 0.5) * pitch;
    const nameX = outer + sign * 0.44;
    const room2 = nameRoom[s]!;
    const zTop = head - 0.15;
    const zBot = zAt(Math.min(side.length, shown + 1) - 1) + pitch / 2 + 0.05;
    push({ kind: "box", key: key(`side:${s}:back`), ref: own, center: [outer + sign * (0.34 + room2 / 2), top - 0.13, (zTop + zBot) / 2], size: [room2, 0.004, zBot - zTop], color: dress.backing, opacity: 0.78 });
    const text = (n: number, value: string, color: string, opacity: number, ref: DataRef, part: string) =>
      push({ kind: "print", key: key(`${part}:${s}:${n}`), ref, at: [nameX, top - 0.124, n < 0 ? head : zAt(n)], text: value, height: n < 0 ? 0.11 * K : Math.min(0.17 * K, pitch * 0.66), width: room2 - 0.2, color, opacity, align: s === 0 ? "right" : "left", mono: n < 0 });
    text(-1, s === 0 ? `USED BY ${side.length}` : `USES ${side.length}`, faint, 0.9, own, "side");
    side.slice(0, shown).forEach((link, n) => {
      const z = zAt(n);
      const ref: DataRef = { type: "edge", id: link.bundle.key };
      const b = link.bundle.key;
      dress.linkEnd(card, board, s as 0 | 1, outer, inner, z, ref, b);
      // The whole row answers for the link, lead, end and name, so it can be pointed at; its rim says so.
      row(`row:${b}`, ref, inner, outer, z, pitch * 0.86, top + 0.001);
      row(`row:${b}:name`, ref, outer, outer + sign * (0.34 + room2), z, pitch * 0.86, top - 0.127);
      spots.add("links");
      text(n, linkName(link), ink, 0.95, ref, "link");
      // The route: in to a lane beside the die, along it, and in to the file.
      const y = top + 0.004;
      const flat = (k: string, a: [number, number], c: [number, number]) => dress.lane(card, `${b}:${k}`, a, c, y, ref);
      const via = (k: string, x: number, zz: number) => dress.laneEnd(card, `${b}:${k}`, x, zz, y, ref);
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
        const c = dress.bends === 45 ? Math.min(Math.abs(dz) / 2, 0.12) * Math.sign(dz) : 0;
        const ac = Math.abs(c);
        const path: [number, number][] =
          Math.abs(dz) < 0.02
            ? [[inner, z], [tx, z]]
            : dress.bends === 45
              ? [[inner, z], [lane + sign * ac, z], [lane, z + c], [lane, tz - c], [lane - sign * ac, tz], [tx, tz]]
              : [[inner, z], [lane, z], [lane, tz], [tx, tz]];
        for (let k = 0; k < path.length - 1; k++) flat(`${i}:${k}`, path[k]!, path[k + 1]!);
        via(`${i}`, tx, tz);
      }
    });
    if (shown < side.length) text(shown, `and ${side.length - shown} more`, faint, 0.9, own, "more");
  });
  // The key: what each kind of spot on this card does when clicked.
  const said2 = (["links", "notes", "files", "parts"] as const).filter((k) => spots.has(k)).map((k) => dress.keyWords[k]);
  if (said2.length) {
    push({ kind: "print", key: key("key"), ref: own, at: [x0 + 0.45, top + 0.006, z1 - S.key / 2 - 0.06], text: `CLICK  ${said2.join(" · ")}`, height: 0.12 * K, width: CW - 0.9, color: faint, opacity: 0.95, mono: true });
  }
  return extras;
}
