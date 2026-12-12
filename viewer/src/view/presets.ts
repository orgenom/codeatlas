// Views: named sets of Show choices the reader can jump between. A few are
// built in (registered below; a plugin may register more), and the reader's
// own are kept in the browser per atlas (ui/show.ts).
//
// A view only touches what the Show tray controls: what is hidden, which
// overlays are on, which boundaries are drawn, how many names, and which part
// is isolated. Where the reader is (open, selection, camera) is left alone.
import type { World } from "../atlas/world";
import { Registry } from "../registry";
import { DEFAULT_SHOW, HISTORY_ALL, type ViewState } from "./state";

export type ViewChoices = Pick<ViewState, "hide" | "show" | "lenses" | "labels" | "isolate">;

export interface ViewPreset {
  label: string;
  /** One line for the tooltip: what the view leaves in and out. */
  title: string;
  /** The choices to apply, from the current ones. */
  apply(current: ViewChoices, world: World): Partial<ViewChoices>;
}

export const presets = new Registry<ViewPreset>("view preset");

/** Marks that move or repeat along belts: busy from afar. */
const BUSY_MARKS = ["load", "spark", "crate"];
/** Overlays that paint over the structure. */
const PAINT = ["health", "live", "realtime", "decisions", "homes", HISTORY_ALL];

const without = (set: ReadonlySet<string>, drop: string[]) => new Set([...set].filter((k) => !drop.includes(k)));

presets.register("default", {
  label: "Default",
  title: "As the map opens: the parts and their links, no overlays.",
  apply: () => ({ hide: new Set(), show: new Set(DEFAULT_SHOW), isolate: null, labels: "few" }),
});

presets.register("calm", {
  label: "Calm",
  title: "Structure and proven links only: no unproven links, moving marks or painted overlays.",
  apply: (c) => ({
    hide: new Set([...c.hide, "edge:inferred", ...BUSY_MARKS.map((k) => `mark:${k}`)]),
    show: without(c.show, PAINT),
  }),
});

presets.register("structure", {
  label: "Structure",
  title: "Only the parts and their floors: no links, marks, starts or overlays.",
  apply: (c, world) => ({
    hide: new Set([...c.hide, "starts", "edge:inferred", ...relationshipKinds(world).map((k) => `edge:${k}`), ...ALL_MARKS.map((k) => `mark:${k}`)]),
    show: without(c.show, [...PAINT, "history", "rise"]),
  }),
});

presets.register("everything", {
  label: "Everything",
  title: "Nothing hidden, and every history arc, not only the selection's.",
  apply: (c) => ({ hide: new Set(), isolate: null, show: new Set([...c.show, "history", HISTORY_ALL]) }),
});

/** Every mark kind the core draws (view/marks.ts and the structure layers). */
export const ALL_MARKS = ["pip", "crate", "gate", "port", "hatch", "lamp", "switch", "load", "spark"];

function relationshipKinds(world: World): string[] {
  return [...new Set(world.relationships.map((r) => r.raw.kind))];
}

// -- the reader's own views ---------------------------------------------------------

export interface SavedView {
  name: string;
  hide: string[];
  show: string[];
  lenses: string[];
  labels: ViewState["labels"];
  isolate: string | null;
}

export const snapshot = (name: string, s: ViewChoices): SavedView => ({
  name,
  hide: [...s.hide],
  show: [...s.show],
  lenses: [...s.lenses],
  labels: s.labels,
  isolate: s.isolate,
});

export const restore = (v: SavedView): ViewChoices => ({
  hide: new Set(v.hide),
  show: new Set(v.show),
  lenses: new Set(v.lenses),
  labels: v.labels,
  isolate: v.isolate,
});

/** Saved views live in the browser, one list per atlas title. */
export function savedViews(atlas: string): SavedView[] {
  try {
    const list = JSON.parse(localStorage.getItem(storeKey(atlas)) ?? "[]") as unknown;
    return Array.isArray(list) ? (list.filter((v) => v && typeof v.name === "string" && Array.isArray(v.hide)) as SavedView[]) : [];
  } catch {
    return [];
  }
}

export function saveViews(atlas: string, views: SavedView[]): void {
  try {
    localStorage.setItem(storeKey(atlas), JSON.stringify(views));
  } catch {
    // Private windows may refuse; the view still applies for now.
  }
}

const storeKey = (atlas: string) => `codeatlas.views.${atlas}`;
