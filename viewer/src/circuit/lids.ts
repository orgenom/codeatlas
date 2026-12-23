// What a closed area shows (`says`, set by view/standout.ts): a small model in the shape of each thing inside (a chip
// for code, a drum for a store, pins for a way in, a socket for something outside, a figure for a person), or, on a
// closed board, each of its areas in its own colour with its name and what it holds. The parts stand where they stand
// when it is open. Geometry here; `lidPrints` is what circuit/marking.ts prints on top.
import * as THREE from "three";
import type { EntityNode, World } from "../atlas/world";
import { unpackMini, type MiniItem } from "../shapes/mini";
import { num, str, type BuildContext, type Params } from "../shapes/types";
import { mixHex } from "../style/themes";
import type { FrameExtra } from "../view/layers";
import { boxes, GOLD, mesh, plain, type Box } from "./kit";

type Turned = [top: number, bottom: number, height: number, x: number, y: number, z: number];

/** Boxes and turned pieces gathered by colour, so each colour is one or a few meshes. */
class Pieces {
  readonly boxes = new Map<string, Box[]>();
  readonly turned = new Map<string, Turned[]>();

  box(color: string, box: Box): void {
    this.boxes.set(color, [...(this.boxes.get(color) ?? []), box]);
  }

  turn(color: string, piece: Turned): void {
    this.turned.set(color, [...(this.turned.get(color) ?? []), piece]);
  }
}

/** The small model of one thing, by the first letter of its family (view/families.ts). Another family is a chip. */
const MODELS: Record<string, (item: MiniItem, base: number, tall: number, put: Pieces) => void> = {
  // A store: three platters.
  s({ x, z, w, d, color }, base, tall, put) {
    const r = Math.min(w, d) * 0.36;
    for (let k = 0; k < 3; k++) put.turn(k === 1 ? mixHex(color, "#ffffff", 0.35) : color, [r, r, tall * 0.44, x, base + tall * (0.24 + k * 0.46), z]);
  },
  // A person: a pawn.
  p({ x, z, w, d, color }, base, tall, put) {
    const s = Math.min(w, d);
    put.turn(color, [s * 0.1, s * 0.34, tall, x, base + tall * 0.5, z]);
    put.turn(mixHex(color, "#ffffff", 0.3), [s * 0.2, s * 0.2, s * 0.3, x, base + tall + s * 0.12, z]);
  },
  // A way in: a row of pins.
  e({ x, z, w, d, color }, base, tall, put) {
    put.box("#1b1f26", [w * 0.8, tall * 0.4, d * 0.5, x, base + tall * 0.2, z]);
    for (let k = 0; k < 4; k++) put.box(color, [w * 0.1, tall * 1.1, w * 0.1, x + ((k + 0.5) / 4 - 0.5) * w * 0.7, base + tall * 0.55, z]);
  },
  // Something outside: a socket.
  o({ x, z, w, d, color }, base, tall, put) {
    const s = Math.min(w, d);
    put.box(color, [s * 0.7, tall, s * 0.7, x, base + tall / 2, z]);
    put.box("#0b0d11", [s * 0.42, tall * 0.5, 0.03, x, base + tall * 0.45, z + s * 0.36]);
  },
  // Code: a chip with its legs.
  l({ x, z, w, d, color }, base, tall, put) {
    put.box(color, [w * 0.74, tall, d * 0.74, x, base + tall / 2, z]);
    const n = Math.max(2, Math.min(6, Math.round(d / 0.35)));
    for (let k = 0; k < n; k++) for (const side of [-1, 1]) put.box(GOLD, [w * 0.14, 0.04, (d * 0.36) / n, x + side * w * 0.42, base + 0.03, z + ((k + 0.5) / n - 0.5) * d * 0.74]);
  },
};

/** The inside of a closed area. `base` is the top of its floor and `room` how high the lid leaves free. */
export function lidInside(p: Params, ctx: BuildContext, base: number, room: number): THREE.Object3D[] {
  const items = unpackMini(str(p, "mini", ""));
  const areas = str(p, "says", "") === "areas";
  const kinds = str(p, "kinds", "");
  const tints = str(p, "tints", "").split(",");
  const opacity = num(p, "opacity", 1);
  const put = new Pieces();
  const outlines: Box[] = [];
  // The coloured areas lie right under the lid, where their names are printed: lower down, a name seen at an angle slides off its area.
  if (areas) base += Math.max(0, room - 0.09);
  items.forEach((item, i) => {
    const { x, z, w, d, h } = item;
    if (h > 0) {
      if (!areas) (MODELS[kinds[i]!] ?? MODELS.l!)(item, base, Math.max(0.05, Math.min(room, h * 0.5)), put);
      return;
    }
    // An area: its outline, and on a closed board its floor in its own colour.
    const tint = tints[i];
    if (areas && tint) put.box(mixHex(`#${tint}`, "#0a0d12", 0.22), [w - 0.1, 0.06, d - 0.1, x, base + 0.03, z]);
    const line = Math.max(0.03, Math.min(w, d) * 0.012);
    const y = base + (tint ? 0.074 : 0.004);
    outlines.push([w, 0.012, line, x, y, z - d / 2], [w, 0.012, line, x, y, z + d / 2], [line, 0.012, d, x - w / 2, y, z], [line, 0.012, d, x + w / 2, y, z]);
  });

  const out: THREE.Object3D[] = [];
  for (const [color, list] of put.boxes) out.push(mesh(boxes(list), color === GOLD ? plain(p, ctx, color) : ctx.finish("solid", color, opacity, 0.35)));
  for (const [color, list] of put.turned) for (const [top, bottom, height, x, y, z] of list) {
    const piece = mesh(new THREE.CylinderGeometry(top, bottom, height, 18), ctx.finish("solid", color, opacity, 0.35));
    piece.position.set(x, y, z);
    out.push(piece);
  }
  if (outlines.length) out.push(mesh(boxes(outlines), plain(p, ctx, mixHex(str(p, "color", "#888888"), "#ffffff", 0.6))));
  return out;
}

type Print = Extract<FrameExtra, { kind: "print" }>;
const INK = "#f1f5fb";
const DIM = "#b9c5d8";
/** An area whose name prints smaller than this part of the board's width has no room for a count under it. */
const SMALL_AREA = 0.026;

export interface LidPrintsInput {
  id: string;
  name: string;
  world: World;
  center: readonly number[];
  size: readonly number[];
  params: Params;
  /** How much of itself it is drawn at: less when it is turned to glass. */
  fade: number;
  inside: readonly MiniItem[];
  nameOf(id: string): string;
  /** A few words on what a container holds, or null. */
  holds(entity: EntityNode): string | null;
}

/** What is printed on a closed area, or null for one that prints as any other part does. */
export function lidPrints(o: LidPrintsInput): Print[] | null {
  const says = str(o.params, "says", "");
  if (says !== "models" && says !== "areas") return null;
  const [w, h, d] = o.size as [number, number, number];
  const [cx, cy, cz] = o.center as [number, number, number];
  const out: Print[] = [];
  const print = (key: string, text: string, x: number, z: number, height: number, width: number, more: Partial<Print> = {}) => {
    if (!text || height < 0.05 || width <= height) return;
    out.push({ kind: "print", key: `mark:${o.id}:${key}`, ref: { type: "entity", id: o.id }, at: [cx + x, cy + h / 2 + 0.014, cz + z], text, height, width, color: INK, opacity: 0.95 * o.fade, ...more } as Print);
  };

  if (says === "models") {
    const title = Math.min(1.1, Math.max(0.2, Math.min(w, d) * 0.12), d * 0.5);
    print("name", o.name.toUpperCase(), -w / 2 + 0.12, -d / 2 + title * 0.62, title, w - 0.24, { bold: true, names: "title", room: d * 0.3 });
    return out;
  }

  // The closed board: its name along the back edge, and each area's name and count where the area will stand.
  // The name stands beside the board, on the backdrop, so it takes the theme's ink.
  const title = Math.min(1.1, d * 0.15);
  print("name", o.name, -w / 2 + 0.22, -d / 2 - title * 0.75, title, w, { bold: true, names: "title", color: o.world.theme.tokens.ink ?? INK });
  const areas = o.inside.filter((i) => i.h <= 0 && i.id && o.world.entities.get(i.id)?.parent === o.id);
  areas.forEach((area, k) => {
    const name = o.nameOf(area.id!);
    const pad = Math.min(0.45, area.w * 0.07);
    const [left, width] = [area.x - area.w / 2 + pad, area.w - pad * 2];
    const put = (text: string, r: number, x: number, z: number, height: number, room: number, more: Partial<Print> = {}) => print(`a${k}:${r}`, text, x, z, height, room, { bold: true, lineOf: `${o.id}:a${k}`, ...more });
    // A small area spends all its room on its name.
    let { lines, size } = biggest(name, width, area.d * 0.8);
    const counted = size >= w * SMALL_AREA;
    if (!counted) ({ lines, size } = biggest(name, width, area.d * 0.8, 0));
    // A narrow, deep area carries its name along its side when that prints it much larger.
    const side = biggest(name, area.d - pad * 2, width, 0);
    if (!counted && side.size > size * 1.4) {
      side.lines.forEach((text, r) => put(text, r, area.x + (r - (side.lines.length - 1) / 2) * side.size, area.z + area.d / 2 - pad, side.size, area.d - pad * 2, { turned: true }));
      return;
    }
    const top = area.z - (size * (lines.length + (counted ? 0.8 : 0))) / 2 + size / 2;
    lines.forEach((text, r) => put(text, r, left, top + r * size, size, width));
    if (counted) print(`a${k}:holds`, o.holds(o.world.entities.get(area.id!)!) ?? "", left, top + (lines.length - 0.08) * size, Math.max(size * 0.55, Math.min(size, 0.62)), width, { color: DIM });
  });
  return out;
}

/** A name over one, two or three lines, whichever prints it largest in `w` by `d`, with `under` of a line kept free below it. */
export function biggest(name: string, w: number, d: number, under = 0.8): { lines: string[]; size: number } {
  const ways = [1, 2, 3].map((n) => {
    const lines = overLines(name, n);
    const longest = Math.max(4, Math.max(...lines.map((t) => t.length)) * 0.6);
    return { lines, size: Math.min(d / (lines.length + under), w / longest, 1.7) };
  });
  return ways.sort((a, b) => b.size - a.size || a.lines.length - b.lines.length)[0]!;
}

/** Words over at most `n` lines of about the same length. A word is never cut. */
function overLines(text: string, n: number): string[] {
  const words = text.split(/\s+/);
  if (n <= 1 || words.length < 2) return [text];
  for (let most = Math.max(Math.ceil(text.length / n), ...words.map((t) => t.length)); ; most++) {
    const out = [words[0]!];
    for (const word of words.slice(1)) {
      const last = out[out.length - 1]!;
      if (last.length + 1 + word.length <= most) out[out.length - 1] = `${last} ${word}`;
      else out.push(word);
    }
    if (out.length <= n) return out;
  }
}
