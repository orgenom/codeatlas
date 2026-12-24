// What the view can show legibly: plain arithmetic the scene runs when the camera comes to rest
// (scene/SceneView.ts `legible`), kept free of the renderer so it can be tested.
//
// Print lies on the board, so how big it looks depends on where the camera is. Three rules use that:
//   - print that would show smaller than the floor is left out, and comes back as you zoom in;
//   - a region's title grows to a readable size at the Fit distance, where it has room;
//   - links between regions are drawn at least a couple of pixels wide at Fit, and a link inside
//     one area that would be thinner than a pixel is left out until you zoom in.
// The camera decides; where things stand never changes.
import type { Vec3 } from "../layout/types";
import type { Visible } from "../view/visible";

/** A point on the page, in CSS pixels, or not on it (behind the camera). */
export type Project = (point: Vec3) => { x: number; y: number; ok: boolean };

/** The print atlas draws a line 44 px high with 32 px glyphs (scene/prints.ts), so a line's font size is 32/44 of its height. */
export const GLYPH = 32 / 44;

/** The font size, in CSS pixels, a print of `height` scene units standing at `at` shows from where `project` looks. 0 when it is not in front. */
export function printPx(project: Project, at: Vec3, height: number, turned = false): number {
  const half = height / 2;
  const a = project(turned ? [at[0] - half, at[1], at[2]] : [at[0], at[1], at[2] - half]);
  const b = project(turned ? [at[0] + half, at[1], at[2]] : [at[0], at[1], at[2] + half]);
  if (!a.ok || !b.ok) return 0;
  return Math.hypot(a.x - b.x, a.y - b.y) * GLYPH;
}

/**
 * How tall a region's title is drawn: its own height, or taller so it shows at least `wantPx` at the
 * Fit view, never past `room` (the space the region keeps clear for it). `fitPx` is what the title
 * shows at Fit at its own height. Print grows in proportion, so one measure is enough.
 */
export function titleHeight(height: number, fitPx: number, wantPx: number, room: number | undefined): number {
  if (!(wantPx > 0) || !(fitPx > 0) || fitPx >= wantPx) return height;
  const grown = height * (wantPx / fitPx);
  return Math.max(height, Math.min(grown, room ?? height));
}

/** A line of print as far as these rules care (scene/prints.ts `Print`). */
export interface PrintLine {
  key: string;
  at: Vec3;
  height: number;
  turned?: boolean;
  names?: "name" | "title";
  room?: number;
}

/**
 * One print at the current view: null when it would show smaller than `floor` CSS pixels (it comes back
 * as you zoom in), else the print as drawn, a region's title grown to `titles` pixels at the Fit view
 * where it has room (from its top edge down, so it stays in the strip its region keeps clear). `px` is
 * the size it shows at now. Only the map's own print is judged (keys `mark:` and `sign:`); a card's
 * labels in an X-ray are drawn as given.
 */
export function judgePrint<P extends PrintLine>(print: P, now: Project, fit: Project | null, knobs: { floor: number; titles: number }): { print: P; px: number; grown: boolean } | null {
  const map = print.key.startsWith("mark:") || print.key.startsWith("sign:");
  if (!map) return { print, px: printPx(now, print.at, print.height, print.turned), grown: false };
  let shown = print;
  let grown = false;
  if (print.names === "title" && knobs.titles > 0 && fit && !print.turned) {
    const height = titleHeight(print.height, printPx(fit, print.at, print.height), knobs.titles, print.room);
    if (height > print.height + 1e-4) {
      shown = { ...print, at: [print.at[0], print.at[1], print.at[2] + (height - print.height) / 2], height: +height.toFixed(3) };
      grown = true;
    }
  }
  const px = printPx(now, shown.at, shown.height, shown.turned);
  if (knobs.floor > 0 && px < knobs.floor) return null;
  return { print: shown, px, grown };
}

/** The lines that may show, of those that read: one of a name over several lines waits until all of that name's lines read. */
export function wholeNames<P extends { lineOf?: string }>(all: readonly P[], reads: P[]): P[] {
  const count = (lines: readonly P[]) => {
    const out = new Map<string, number>();
    for (const { lineOf } of lines) if (lineOf) out.set(lineOf, (out.get(lineOf) ?? 0) + 1);
    return out;
  };
  const [of, shown] = [count(all), count(reads)];
  return of.size ? reads.filter((p) => !p.lineOf || shown.get(p.lineOf) === of.get(p.lineOf)) : reads;
}

/** Something that may be named close in: how wide it shows, and where its middle is on the page. */
export interface NearThing {
  id: string;
  px: number;
  x: number;
  y: number;
  /** An open container: it needs three times the width, since what stands in it wants names too. */
  holds: boolean;
}

/** How much closer than Fit the camera has to be before parts are named for being near. */
export const NEARER = 1.25;

/**
 * What is named for being near, best first: everything in `free` at least `floor` pixels wide, the widest first.
 * `closer` is how many times closer than Fit the camera is; at Fit only the first view's names show.
 */
export function nearNames(things: Iterable<NearThing>, floor: number, closer: number, free: { left: number; top: number; right: number; bottom: number }): string[] {
  if (!(floor > 0) || closer < NEARER) return [];
  const out: NearThing[] = [];
  for (const t of things) if (t.px >= (t.holds ? floor * 3 : floor) && t.x > free.left && t.x < free.right && t.y > free.top && t.y < free.bottom) out.push(t);
  return out.sort((a, b) => b.px - a.px || (a.id < b.id ? -1 : 1)).map((t) => t.id);
}

/**
 * The region each thing on screen belongs to: its top area, the first container down from the top
 * that has siblings (as zone colours are chosen). Two ends in different regions make a link "between".
 */
export function regionsOf(visible: Visible): Map<string, string> {
  const out = new Map<string, string>();
  const roots = [...visible.values()].filter((v) => v.parent === null);
  const walk = (id: string, siblings: number, above: string | null) => {
    const region = above ?? (siblings > 1 ? id : null);
    out.set(id, region ?? id);
    const node = visible.get(id);
    for (const child of node?.children ?? []) walk(child, node!.children.length, region);
  };
  for (const root of roots) walk(root.id, roots.length, null);
  return out;
}

/** Lanes a bundle scale stands for, as circuit/trace.ts draws them. */
const lanes = (bundle: number) => Math.max(1, Math.min(5, Math.round(2 ** ((bundle - 1) / 0.45))));

/**
 * How wide a link is drawn, in scene units, for the shapes whose width is real geometry: a circuit
 * trace (lanes side by side) and a factory belt. Null for anything else (a plain line is one pixel).
 */
export function linkWidth(shape: string, width: number, bundle: number): number | null {
  if (shape === "trace") {
    const lane = 0.045 * width;
    return (lanes(bundle) - 1) * lane * 2.6 + lane;
  }
  if (shape === "roller" || shape === "overhead") return 0.12 * width * bundle;
  return null;
}

export interface LinkRule {
  /** Drawn width in scene units (linkWidth), or null when the width is not geometry. */
  width: number | null;
  /** The two ends are in different regions. */
  between: boolean;
  /** More than one relationship rides it (a bundle or a trunk). */
  bundled: boolean;
  /** Pixels one scene unit covers at the link, at the Fit view and at the current view. */
  fitPxPerUnit: number;
  nowPxPerUnit: number;
  /** Knobs: the floor for links between regions at Fit (px, 0 off), and whether sub-pixel links inside one area are left out. */
  trace: number;
  hairlines: "drawn" | "hidden";
}

/**
 * How a link is drawn at this view: `scale` multiplies its width (0 leaves it out) and `dim` its
 * opacity. A bundle or trunk between regions is widened to the floor at Fit; a single link between
 * regions under the floor is dimmed, not widened, so it does not read as a trunk; a link inside one
 * area thinner than a pixel at the current view is left out until you zoom in.
 */
export function linkRule(rule: LinkRule): { scale: number; dim: number } {
  if (rule.width == null || !(rule.width > 0)) return { scale: 1, dim: 1 };
  const fitPx = rule.width * rule.fitPxPerUnit;
  if (rule.between) {
    if (!(rule.trace > 0) || fitPx >= rule.trace || !(fitPx > 0)) return { scale: 1, dim: 1 };
    // In steps of a quarter, so links of about the same width share one drawn shape.
    return rule.bundled ? { scale: Math.ceil((rule.trace / fitPx) * 4) / 4, dim: 1 } : { scale: 1, dim: 0.6 };
  }
  if (rule.hairlines === "hidden" && rule.width * rule.nowPxPerUnit < 1) return { scale: 0, dim: 1 };
  return { scale: 1, dim: 1 };
}
