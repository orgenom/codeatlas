// What a first-time reader sees at Fit, in one place (round 22, "first view").
//
// The rule stays "almost no text until you ask" (hovering counts as asking), but the few names the
// first view does show must be readable. So: a small, ranked set of landmarks that always get a name,
// region titles sized for the far view, and no print at a size nobody can read.
//
// Each knob is a row on the tuner page. `TODAY` is how the first view was before this round, so the
// page can show it beside every option and the map draws exactly as it did while a knob holds its
// today value. `PICKED` is what the map draws with. `FIRST` is the live object everything reads; a
// tuner (or a test) changes it in place and calls `debug().retune()`.
//
// Sizes are CSS pixels. The working floors come from the research cross-check: 12 px for any label
// meant to be read, 14 to 16 px for region and landmark names, 18 to 24 px for the title.
import { knobs } from "../knobs";

export const TODAY = {
  /** How many things always get a readable name at Fit, ranked by `landmarkScore` (view/landmarks.ts). 0: none (today: the 12 most important parts and 8 shallowest areas get pins). */
  landmarks: 0,
  /** Print smaller than this many CSS pixels at the current view is not drawn; it comes back as you zoom in. 0: every print is drawn (today). */
  floor: 0,
  /** A region's title (zone, lid, board, bay, building) grows to at least this many CSS pixels at the Fit distance, where it has room. 0: scene size only (today). */
  titles: 0,
  /** Opening on load: `breadth` (today) opens breadth first by importance; `salient` first opens what hides entry points, datastores, outside services or people. */
  open: "breadth" as "breadth" | "salient",
  /** How many shapes the first view may hold: `fixed` (today, 40), or `screen`, from the free screen area (a phone shows fewer, a big screen more). Where things stand does not change with it (only `upright` does that). */
  budget: "fixed" as "fixed" | "screen",
  /** On a planned board (2,000+ parts), whether zones open by zooming while the camera rests at Fit. `true` (today): the first Fit opens thousands of tiny cells. */
  zoomAtFit: true,
  /** Links between regions are drawn at least this many CSS pixels wide at Fit. 0: their own width (today). */
  trace: 0,
  /** Links inside one area thinner than a pixel at the current view: `drawn` (today) or `hidden` until you zoom in. */
  hairlines: "drawn" as "drawn" | "hidden",
  /** A datastore on the circuit is drawn at least this share of the median part's footprint. 0: its own size (today). */
  stores: 0,
  /** An outside service's truck on the factory floor is at most this many times the median part's footprint. 0: no cap (today). */
  trucks: 0,
  /** Which starts get the "Start" pin when no flow is chosen: the most `flows` (today) or the most `important`. */
  starts: "flows" as "flows" | "important",
  /** The layout an embedded map (`?embed=1`) opens in when the link names none: the `atlas`'s own (today) or always `circuit`. */
  embedLayout: "atlas" as "atlas" | "circuit",
  /** The model under a closed lid: in its parts' `colour`s (today), or one `quiet` tone so it does not read as real parts. */
  minis: "colour" as "colour" | "quiet",
  /** Board solder masks: `all` colours (today, one of them red) or `calm`, with the red swapped for a slate, since red means something is wrong. */
  masks: "all" as "all" | "calm",
  /** The top-left line: `title` alone (today, the description only as a tooltip), `line` (title and description on one line, up to 60 characters), or `counts` (the line and a counts line under it). */
  header: "title" as "title" | "line" | "counts",
  /** An embedded map shows the header too (one line, under its corner control). */
  embedHeader: false,
  /** At most one first-view name per this many square CSS pixels of screen, the first in rank kept (at least 6). 0: no cap (today). A 736 × 480 embed keeps 8. */
  room: 0,
  /** Closer in than Fit, a part at least this many CSS pixels wide has its name when its own print does not read. 0: only the first view's names, however close. */
  near: 0,
  /** On a phone held upright, the circuit's board is planned this wide for its depth, so it fills the screen instead of a strip of it. 0: the shape every screen gets. */
  upright: 0,
  /** On a phone (not embedded): the title keeps its room, the depth control comes first in the bar, and the mini-map is off below 600 px. */
  phone: false,
};

export type FirstView = typeof TODAY;

/** What the map draws with (round 22). Depth by screen picked on the smart tuner (2026-12-16); tilt stays 50. */
export const PICKED: FirstView = {
  landmarks: 8,
  floor: 12,
  titles: 14,
  open: "salient",
  budget: "screen",
  zoomAtFit: false,
  trace: 2,
  hairlines: "hidden",
  stores: 1,
  trucks: 2,
  starts: "important",
  embedLayout: "circuit",
  minis: "quiet",
  masks: "calm",
  header: "counts",
  embedHeader: true,
  room: 40000,
  near: 40,
  upright: 0.5,
  phone: true,
};

/** The knobs everything reads: the picks, until a tuner changes them in place. */
export const FIRST: FirstView = { ...PICKED };
knobs.register("first-view", FIRST as unknown as Record<string, unknown>);

/**
 * The `label` a skin gives a thing that prints its own name on itself: "never" (today: no pin, ever) or,
 * with landmarks or region titles on, "print": a pin only while the print is too small to read.
 */
export function printedLabel(): "never" | "print" {
  return FIRST.landmarks > 0 || FIRST.titles > 0 ? "print" : "never";
}

/** Shapes the first view may hold, by the `budget` knob. Today's fixed 40. */
export const DEPTH_BUDGET = 40;

/**
 * The layout a map opens in, or null for the default (circuit). The address (`?layout=`) wins, then the
 * layout last picked for this atlas (its sidecar), then the atlas's own `layout.strategy`, except in an
 * embed while `embedLayout` is `circuit`: a published frame opens in the layout that names its parts.
 */
export function openingLayout(o: { atlas?: string | null; saved?: string | null; asked?: string | null; embedded: boolean; has(name: string): boolean }, mode: FirstView["embedLayout"] = FIRST.embedLayout): string | null {
  if (o.asked && o.has(o.asked)) return o.asked;
  if (o.saved && o.has(o.saved)) return o.saved;
  if (o.atlas && o.has(o.atlas) && !(o.embedded && mode === "circuit")) return o.atlas;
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

/** Put the knobs the page's style sheet reads on <html> as classes. Cheap: called with every redraw of the chrome. */
export function applyFirstView(root: HTMLElement | null = typeof document === "undefined" ? null : document.documentElement): void {
  if (!root) return;
  root.classList.toggle("first-legible", FIRST.landmarks > 0 || FIRST.titles > 0);
  root.classList.toggle("first-phone", FIRST.phone);
  root.classList.toggle("first-embed-header", FIRST.embedHeader && FIRST.header !== "title");
}

/** Free screen per shape, in square CSS pixels: a part ~24 px across with the board, links and names around it. A 1366 × 768 laptop gets today's 40. */
export const SCREEN_PER_SHAPE = 24000;

/**
 * The shape budget for the free part of the screen, in CSS pixels, between 12 (a phone) and 60 (a big
 * screen). With `budget: "fixed"`, today's 40. Only what is opened depends on it, never where things stand.
 */
export function depthBudget(width: number, height: number, mode: FirstView["budget"] = FIRST.budget): number {
  if (mode === "fixed" || !(width > 0 && height > 0)) return DEPTH_BUDGET;
  return Math.round(Math.max(12, Math.min(60, (width * height) / SCREEN_PER_SHAPE)));
}
