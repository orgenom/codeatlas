// What a first-time reader sees at Fit, in one place (round 22, "first view").
//
// The rule stays "almost no text until you ask" (hovering counts as asking), but the few names the
// first view does show must be readable. So: a small, ranked set of landmarks that always get a name,
// region titles sized for the far view, and no print at a size nobody can read.
//
// Each amount is a row on the tuner page. `PICKED` is what the map draws with; `FIRST` is the live object
// everything reads, and a tuner (or a test) changes it in place and calls `debug().retune()`.
//
// Sizes are CSS pixels. The working floors come from the research cross-check: 12 px for any label
// meant to be read, 14 to 16 px for region and landmark names, 18 to 24 px for the title.
import { knobs } from "../knobs";

export const PICKED = {
  /** How many things always get a readable name at Fit, ranked by `landmarkScore` (view/landmarks.ts). 0: the 12 most important parts and 8 shallowest areas get pins instead. */
  landmarks: 8,
  /** Print smaller than this many CSS pixels at the current view is not drawn; it comes back as you zoom in. 0: every print is drawn. */
  floor: 12,
  /** A region's title (zone, lid, board, bay, building) grows to at least this many CSS pixels at the Fit distance, where it has room. 0: scene size only. */
  titles: 14,
  /** Links between regions are drawn at least this many CSS pixels wide at Fit. 0: their own width. */
  trace: 2,
  /** A datastore on the circuit is drawn at least this share of the median part's footprint. 0: its own size. */
  stores: 1,
  /** An outside service's truck on the factory floor is at most this many times the median part's footprint. 0: no cap. */
  trucks: 2,
  /** At most one first-view name per this many square CSS pixels of screen, the first in rank kept (at least 6). 0: no cap. A 736 × 480 embed keeps 8. */
  room: 40000,
  /** Closer in than Fit, a part at least this many CSS pixels wide has its name when its own print does not read. 0: only the first view's names, however close. */
  near: 40,
  /** On a phone held upright, the circuit's board is planned this wide for its depth, so it fills the screen instead of a strip of it. 0: the shape every screen gets. */
  upright: 0.5,
};

export type FirstView = typeof PICKED;

/** The knobs everything reads: the picks, until a tuner changes them in place. */
export const FIRST: FirstView = { ...PICKED };
knobs.register("first-view", FIRST as unknown as Record<string, unknown>);

/**
 * The `label` a skin gives a thing that prints its own name on itself: "print", a pin only while the print is
 * too small to read, or "never" with landmarks and region titles both off.
 */
export function printedLabel(): "never" | "print" {
  return FIRST.landmarks > 0 || FIRST.titles > 0 ? "print" : "never";
}

/** Shapes the first view holds while the size of the screen is not known. */
export const DEPTH_BUDGET = 40;

/**
 * The layout a map opens in, or null for the default (circuit). The address (`?layout=`) wins, then the
 * layout last picked for this atlas (its sidecar), then the atlas's own `layout.strategy`, except in an
 * embed: a published frame opens in the layout that names its parts.
 */
export function openingLayout(o: { atlas?: string | null; saved?: string | null; asked?: string | null; embedded: boolean; has(name: string): boolean }): string | null {
  if (o.asked && o.has(o.asked)) return o.asked;
  if (o.saved && o.has(o.saved)) return o.saved;
  if (o.atlas && o.has(o.atlas) && !o.embedded) return o.atlas;
  return null;
}

/**
 * The board shape a map opens in on a phone held upright (`FIRST.upright`), or null to keep the shape every screen
 * gets: on any other screen, or when things on this map were dragged into place on the shared board.
 */
export function uprightAspect(o: { phone: boolean; width: number; height: number; dragged: number }, aspect: number = FIRST.upright): number | null {
  if (!aspect || !o.phone || o.dragged || o.height < o.width * 1.2) return null;
  return aspect;
}

/** Longest header line shown; the rest is in its tooltip. */
export const HEADER_CHARS = 60;

/**
 * The header's one line: the title, then the description after a dot, cut with … to `max` characters.
 * `full` is the whole of it, for the tooltip. A description that only repeats the title is left out.
 */
export function headerLine(title: string, description: string | null | undefined, max = HEADER_CHARS): { title: string; rest: string; full: string } {
  const about = (description ?? "").replace(/\s+/g, " ").trim();
  const full = about && about.toLowerCase() !== title.toLowerCase() ? `${title} · ${about}` : title;
  if (full.length <= max) return { title, rest: full.slice(title.length), full };
  if (title.length >= max - 1) return { title: `${title.slice(0, max - 1).trimEnd()}…`, rest: "", full };
  const room = max - title.length - 1;
  const cut = full.slice(title.length, title.length + room);
  // Cut at a word where one is near, so the line does not end in half a word.
  const space = cut.lastIndexOf(" ");
  const kept = space > room * 0.6 ? cut.slice(0, space) : cut;
  return { title, rest: `${kept.replace(/[\s·,;:]+$/, "")}…`, full };
}

/** The counts line under the header: "95 parts · 9 entry points · 7 datastores · 2 outside". Kinds there are none of are left out. */
export function countsLine(entities: Iterable<{ kind: string; tags?: readonly string[] | null; leaf: boolean }>): string {
  let [parts, entries, stores, outside] = [0, 0, 0, 0];
  for (const e of entities) {
    if (e.leaf) parts++;
    if ((e.tags ?? []).includes("entry-point")) entries++;
    if (e.kind === "datastore") stores++;
    if (e.kind === "external_service") outside++;
  }
  const n = (count: number, one: string, many: string) => (count ? `${count.toLocaleString("en")} ${count === 1 ? one : many}` : null);
  return [n(parts, "part", "parts"), n(entries, "entry point", "entry points"), n(stores, "datastore", "datastores"), outside ? `${outside} outside` : null].filter(Boolean).join(" · ");
}

/** Put what the page's style sheet reads of the knobs on <html> as a class. Cheap: called with every redraw of the chrome. */
export function applyFirstView(root: HTMLElement | null = typeof document === "undefined" ? null : document.documentElement): void {
  root?.classList.toggle("first-legible", printedLabel() === "print");
}

/** Free screen per shape, in square CSS pixels: a part ~24 px across with the board, links and names around it. A 1366 × 768 laptop gets 40. */
export const SCREEN_PER_SHAPE = 24000;

/**
 * The shape budget for the free part of the screen, in CSS pixels, between 12 (a phone) and 60 (a big
 * screen). Only what is opened depends on it, never where things stand.
 */
export function depthBudget(width: number, height: number): number {
  if (!(width > 0 && height > 0)) return DEPTH_BUDGET;
  return Math.round(Math.max(12, Math.min(60, (width * height) / SCREEN_PER_SHAPE)));
}
