// Part marks: where the small things a part carries sit on it, so they never stand between the reader and
// the part's face. Three kinds (round 22 review: "it makes it hard to see the thing from the front"):
//
//   notes   one tile per note (view/marks.ts, kind `pip`), coloured by aspect
//   levers  a decision's points lever (structures/marksLayers.ts, kind `switch`)
//   lamps   a lifecycle's states (structures/marksLayers.ts, kind `lamp`)
//
// The notes fly as pennants from a mast at the back corner, the lever stands at the other one and the lamps are set
// in a row on the board behind, so the front stays clear. The camera's default side is +z, so the front edge is
// z = +d/2 and the back edge z = -d/2; a part's box is centred on its place.
//
// Placement is plain data, worked out here so tests need no browser.
import type { Vec3 } from "../layout/types";
import { knobs } from "../knobs";

/** What ships, and the live object the layers read: a tuner changes it in place and calls `debug().retune()`. */
export const PART_MARK_PICKED = {
  /** How near the camera must come before notes show, as a share of the distance they were drawn for. */
  near: 1,
};
export const PART_MARK: typeof PART_MARK_PICKED = { ...PART_MARK_PICKED };
knobs.register("part-marks", PART_MARK as unknown as Record<string, unknown>);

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

/**
 * Where each of a part's `count` notes sits; `size` is the part's box. Every note has a place of its own, so a click
 * on any pennant reads that note.
 *
 * A thin pole at the back-left corner carries one pennant per note, flying away from the part. The pole stands on
 * the board, not on the box's roof: a special part's design is often lower than its box, and a pole starting at the
 * roof would float over it.
 */
export function notePlaces(count: number, [w, h, d]: Vec3): NotePlace[] {
  const x = -w / 2 + 0.06;
  const z = -d / 2 + 0.06;
  const tall = 0.18 + count * 0.09;
  const out: NotePlace[] = [{ index: 0, offset: [x, -h / 2, z], size: [0.025, h + tall, 0.025], form: "post", frame: true }];
  for (let index = 0; index < count; index++) out.push({ index, offset: [x - 0.075, h / 2 + tall - 0.06 - index * 0.09, z], size: [0.13, 0.065, 0.015] });
  return out;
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
export function leverPieces([w, h, d]: Vec3, slot: number, ways: number, angle: number, lean: (i: number) => number): LeverPiece[] {
  const [x, y, z] = [w / 2 - 0.2 - slot * 0.34, h / 2, -d / 2 + 0.14];
  const stick = 0.36;
  const out: LeverPiece[] = [{ part: "base", offset: [x, y + 0.025, z], size: [0.3, 0.05, 0.14] }];
  for (let i = 0; i < ways; i++) out.push({ part: "notch", way: i, offset: [x - Math.sin(lean(i)) * 0.3, y + 0.06, z], size: [0.03, 0.025, 0.1] });
  out.push({ part: "stick", offset: [x, y + 0.05, z], size: [0.035, stick, 0.035], form: "post", turn: [0, 0, angle] });
  out.push({ part: "knob", offset: [x - Math.sin(angle) * stick, y + 0.05 + Math.cos(angle) * stick, z], size: [0.08, 0.08, 0.08] });
  return out;
}

/** One lamp's place, relative to the part's centre, and its size. */
export interface LampPlace {
  offset: Vec3;
  size: Vec3;
}

export const LAMP = 0.15;

/** Where each of `n` lamps sits on a closed part: a row on the board behind it, left to right. `tall` comes from the state (the lit one is taller). */
export function lampPlace([w, h, d]: Vec3, n: number, index: number, tall: number): LampPlace {
  const pitch = Math.min(LAMP * 1.8, (w - 0.1) / Math.max(1, n));
  return { offset: [(index - (n - 1) / 2) * pitch, -h / 2 + tall / 2, -d / 2 - LAMP], size: [Math.min(LAMP, pitch * 0.8), tall, LAMP] };
}
