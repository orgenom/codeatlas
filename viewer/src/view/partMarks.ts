// Part marks: where the small things a part carries sit on it, so they never stand between the reader and
// the part's face. Three kinds (round 22 review: "it makes it hard to see the thing from the front"):
//
//   notes   one tile per note (view/marks.ts, kind `pip`), coloured by aspect
//   levers  a decision's points lever (structures/marksLayers.ts, kind `switch`)
//   lamps   a lifecycle's states (structures/marksLayers.ts, kind `lamp`)
//
// Today the notes line the front edge of the roof, the lever stands tall at the back corner and the lamps
// float in a ring over the roof: on a hero part, which is smaller than its box, all three hang in front of
// or over the model. Every other choice keeps the front clear. The camera's default side is +z, so the
// front edge is z = +d/2 and the back edge z = -d/2; a part's box is centred on its place.
//
// Placement is plain data, worked out here so tests need no browser. A tuner page changes PART_MARK in
// place and calls `debug().retune()`.
import type { Vec3 } from "../layout/types";
import { knobs } from "../knobs";

export type NoteStyle = "roof" | "back" | "spine" | "bars" | "leds" | "mast" | "halo" | "side";
export type LeverStyle = "lever" | "short" | "flat" | "floor" | "side";
export type LampStyle = "halo" | "low" | "back" | "floor" | "skirt";

export const PART_MARK_TODAY = {
  /** Where note tiles sit: today's roof front, or one of the places that keep the front clear. */
  notes: "roof" as NoteStyle,
  /** How a decision's lever stands. */
  levers: "lever" as LeverStyle,
  /** Where a lifecycle's lamps sit. */
  lamps: "halo" as LampStyle,
  /** How near the camera must come before notes show, as a share of today's distance (1 = today). */
  near: 1,
};
export type PartMarkKnobs = typeof PART_MARK_TODAY;

/** What the round suggests: a stack at the back corner, a lever that stays below the model's head, lamps along the back. */
export const PART_MARK_SUGGESTED: PartMarkKnobs = { notes: "spine", levers: "short", lamps: "back", near: 1 };

/** The review's picks on the smart tuner (2026-12-16): pennants on a mast, today's lever, lamps in a row on the board behind. */
export const PART_MARK_PICKED: PartMarkKnobs = { ...PART_MARK_TODAY, notes: "mast", lamps: "floor" };
export const PART_MARK: PartMarkKnobs = { ...PART_MARK_PICKED };

knobs.register("part-marks", PART_MARK as unknown as Record<string, unknown>);

/** A note tile's footprint and the gap between tiles. */
export const PIP = 0.13;
export const PIP_GAP = 0.05;

/** One note's place on its part: where, how big, and (for a mast's pole) its form. */
export interface NotePlace {
  /** Which note (its index in the part's notes); the pole of a mast carries the first. */
  index: number;
  offset: Vec3;
  size: Vec3;
  form?: "box" | "post";
  /** True for a piece that is not a note itself (a mast's pole), drawn in the part's ink. */
  frame?: boolean;
}

/** The order aspects stand in, for the styles that group notes by aspect. */
const ASPECT_ORDER = ["why", "how", "when", "rule", "risk", "history"];

/** Tiles in rows of `perRow`, each row centred on 0; index -> [across, row]. */
function grid(count: number, perRow: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / perRow);
    const inRow = Math.min(perRow, count - row * perRow);
    out.push([(i % perRow) - (inRow - 1) / 2, row]);
  }
  return out;
}

/**
 * Where each of a part's notes sits for a style. `aspects` are the notes' aspects in order; `size` is the
 * part's box. Every style gives every note one place, so a click on any tile still reads that note.
 */
export function notePlaces(style: NoteStyle, aspects: readonly (string | undefined)[], size: Vec3): NotePlace[] {
  const [w, h, d] = size;
  const n = aspects.length;
  const pitch = PIP + PIP_GAP;
  const top = h / 2;
  const tile: Vec3 = [PIP, 0.05, PIP];
  const perWidth = Math.max(1, Math.floor((w + PIP_GAP) / pitch));
  switch (style) {
    case "back":
      // Today's tiles moved to the back edge of the roof, rows running forward.
      return grid(n, perWidth).map(([a, row], index) => ({ index, offset: [a * pitch, top + 0.035, -d / 2 + PIP / 2 + row * pitch], size: tile }));
    case "spine": {
      // A stack of thin slabs at the back-right corner, like a pile of index cards; a second pile past twelve.
      const slab: Vec3 = [0.16, 0.04, 0.16];
      return aspects.map((_, index) => {
        const pile = Math.floor(index / 12);
        const at = index % 12;
        return { index, offset: [w / 2 - 0.1 - pile * 0.2, top + 0.03 + at * 0.055, -d / 2 + 0.1], size: slab };
      });
    }
    case "bars": {
      // One column per aspect along the back edge, a segment per note: a tiny bar chart of what is written.
      const columns = new Map<string, number[]>();
      aspects.forEach((aspect, index) => {
        const key = aspect ?? "";
        columns.set(key, [...(columns.get(key) ?? []), index]);
      });
      const keys = [...columns.keys()].sort((a, b) => (ASPECT_ORDER.indexOf(a) + 99) % 99 - (ASPECT_ORDER.indexOf(b) + 99) % 99);
      const out: NotePlace[] = [];
      const step = 0.13;
      keys.forEach((key, c) => {
        const x = (c - (keys.length - 1) / 2) * step;
        columns.get(key)!.forEach((index, k) => out.push({ index, offset: [x, top + 0.03 + k * 0.055, -d / 2 + 0.08], size: [0.1, 0.045, 0.1] }));
      });
      return out.sort((a, b) => a.index - b.index);
    }
    case "leds": {
      // Lights set flush in the board just behind the part: nothing stands above it at all.
      const led = 0.09;
      const ledPitch = led + 0.04;
      const per = Math.max(1, Math.floor((w + 0.04) / ledPitch));
      return grid(n, per).map(([a, row], index) => ({ index, offset: [a * ledPitch, -h / 2 + 0.012, -d / 2 - 0.08 - row * ledPitch], size: [led, 0.02, led] }));
    }
    case "mast": {
      // A thin pole at the back-left corner with one pennant per note, flying away from the part. The pole stands
      // on the board, not on the box's roof: a special part's design is often lower than its box, and a pole
      // starting at the roof would float over it.
      const x = -w / 2 + 0.06;
      const z = -d / 2 + 0.06;
      const tall = 0.18 + n * 0.09;
      const out: NotePlace[] = [{ index: 0, offset: [x, -h / 2, z], size: [0.025, h + tall, 0.025], form: "post", frame: true }];
      aspects.forEach((_, index) => out.push({ index, offset: [x - 0.075, top + tall - 0.06 - index * 0.09, z], size: [0.13, 0.065, 0.015] }));
      return out;
    }
    case "halo": {
      // A thin strip floating well over the part, like a hologram read from above.
      return grid(n, Math.max(perWidth, 4)).map(([a, row], index) => ({ index, offset: [a * pitch, top + 0.6, -row * pitch], size: [PIP, 0.02, PIP] }));
    }
    case "side": {
      // Tiles laid flat on the right-hand wall, from the back, top row first.
      const perCol = Math.max(1, Math.floor((h - 0.04 + PIP_GAP) / pitch));
      return aspects.map((_, index) => {
        const col = Math.floor(index / perCol);
        const row = index % perCol;
        return { index, offset: [w / 2 + 0.026, top - 0.02 - PIP / 2 - row * pitch, -d / 2 + PIP / 2 + 0.04 + col * pitch], size: [0.05, PIP, PIP] };
      });
    }
    default:
      // Today: rows along the front edge of the roof.
      return grid(n, perWidth).map(([a, row], index) => ({ index, offset: [a * pitch, top + 0.035, d / 2 - PIP / 2 - row * pitch], size: tile }));
  }
}

/** One piece of a decision's lever, relative to the part's centre. */
export interface LeverPiece {
  part: "base" | "notch" | "stick" | "knob";
  /** For a notch: which way on it stands for. */
  way?: number;
  offset: Vec3;
  size: Vec3;
  form?: "post";
  turn?: Vec3;
}

/**
 * The pieces of one lever: a base, a notch per way on, a stick leaning toward the way taken (`angle`) and
 * its knob. `slot` counts the levers already on this part.
 */
export function leverPieces(style: LeverStyle, size: Vec3, slot: number, ways: number, angle: number, lean: (i: number) => number): LeverPiece[] {
  const [w, h, d] = size;
  let [x, y, z] = [w / 2 - 0.2 - slot * 0.34, h / 2, -d / 2 + 0.14];
  if (style === "floor") [x, y, z] = [w / 2 - 0.2 - slot * 0.34, -h / 2, -d / 2 - 0.12];
  if (style === "side") [x, y, z] = [w / 2 + 0.2, -h / 2, -d / 2 + 0.14 + slot * 0.34];
  const stick = style === "short" ? 0.18 : style === "flat" ? 0 : 0.36;
  const knob = style === "short" ? 0.06 : 0.08;
  const out: LeverPiece[] = [{ part: "base", offset: [x, y + 0.025, z], size: style === "flat" ? [0.36, 0.04, 0.16] : [0.3, 0.05, 0.14] }];
  for (let i = 0; i < ways; i++) {
    const nx = x - Math.sin(lean(i)) * (style === "flat" ? 0.34 : 0.3);
    // Flat: the notches are the whole sign, so they are taller and the taken one is lit by the caller.
    out.push({ part: "notch", way: i, offset: [nx, y + (style === "flat" ? 0.06 : 0.06), z], size: style === "flat" ? [0.05, 0.04, 0.12] : [0.03, 0.025, 0.1] });
  }
  if (stick > 0) {
    out.push({ part: "stick", offset: [x, y + 0.05, z], size: [0.035, stick, 0.035], form: "post", turn: [0, 0, angle] });
    out.push({ part: "knob", offset: [x - Math.sin(angle) * stick, y + 0.05 + Math.cos(angle) * stick, z], size: [knob, knob, knob] });
  }
  return out;
}

/** One lamp's place, relative to the part's centre: where, how it is turned, and its length along the ring or row. */
export interface LampPlace {
  offset: Vec3;
  turn: Vec3;
  size: Vec3;
}

export const LAMP = 0.15;

/**
 * Where each of `n` lamps sits on a closed part. `tall` and `thick` come from the state (the lit one is
 * bigger). Ring styles run clockwise seen from above starting at the front; row styles run left to right.
 */
export function lampPlace(style: LampStyle, size: Vec3, n: number, index: number, tall: number): LampPlace {
  const [w, h, d] = size;
  const thick = tall > 0.1 ? 0.07 : 0.04;
  if (style === "back" || style === "floor") {
    const pitch = Math.min(LAMP * 1.8, (w - 0.1) / Math.max(1, n));
    const x = (index - (n - 1) / 2) * pitch;
    const y = style === "back" ? h / 2 + tall / 2 : -h / 2 + tall / 2;
    const z = style === "back" ? -d / 2 + LAMP : -d / 2 - LAMP;
    return { offset: [x, y, z], turn: [0, 0, 0], size: [Math.min(LAMP, pitch * 0.8), tall, LAMP] };
  }
  const step = (Math.PI * 2) / n;
  const angle = (index + 0.5) * step;
  const radius = style === "skirt" ? Math.hypot(w, d) / 2 + 0.12 : Math.max(LAMP * 1.5, Math.min(w, d) * 0.5);
  const y = style === "low" ? h / 2 + 0.05 : style === "skirt" ? -h / 2 + 0.03 : h / 2 + 0.32;
  const chord = Math.max(0.04, 2 * radius * Math.sin(step / 2) - (n > 1 ? 0.07 : 0));
  return {
    offset: [Math.sin(angle) * radius * Math.cos(step / 2), y, Math.cos(angle) * radius * Math.cos(step / 2)],
    turn: [0, angle, 0],
    size: [n > 1 ? chord : radius * 2, style === "skirt" ? 0.03 : thick, thick],
  };
}
