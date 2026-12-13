// View state: everything about how the atlas is being looked at, and nothing
// about the atlas itself. Controls write here, and the app re-renders from it.
// It is also what the address bar and the sidecar's `view` block save.
import type { Trace } from "./filter";

/** Layers that are on until the reader says otherwise: none, so the map opens plain and the reader turns on what they want (Chris, 2026-12-12). */
export const DEFAULT_SHOW: string[] = [];

/** Put a layer in, or take it out of, what a fresh view shows: a role pick, a reset and a shared link all start from this. */
export function showByDefault(name: string, on: boolean): void {
  const at = DEFAULT_SHOW.indexOf(name);
  if (on && at < 0) DEFAULT_SHOW.push(name);
  if (!on && at >= 0) DEFAULT_SHOW.splice(at, 1);
}
/** A `show` entry that draws every history arc, not only those of what is in focus. */
export const HISTORY_ALL = "history:all";

/** What is selected: an entity, a bundled edge, or a group. */
export type Selection =
  | { type: "entity"; id: string }
  | { type: "edge"; key: string }
  | { type: "group"; id: string }
  | null;

export interface ViewState {
  open: Set<string>;
  /** Hide entities finer than this tier. Null shows everything that is open. */
  tierCap: number | null;
  /** Group kinds whose enclosures are drawn. */
  lenses: Set<string>;
  selection: Selection;
  /** 0 is assembled, 1 is fully pulled apart. */
  flow: { id: string; step: number } | null;
  playing: boolean;
  strategy: string;
  theme: string;
  labels: "few" | "more" | "off";
  edges: "all" | "focus";
  motion: boolean;
  /** What the mouse and keys do. A name in the camera scheme registry. */
  camera: string;
  /** How sharp the scene is drawn. `auto` gives up resolution when frames come slowly. */
  quality: "auto" | "sharp" | "fast";
  /** Show the frame rate and what a frame costs. */
  stats: boolean;
  panel: boolean;
  outline: boolean;
  /** Which fact drives each channel. `atlas` leaves it as the atlas's own style rules have it. */
  colorBy: string;
  sizeBy: string;
  baseBy: string;
  /** A query such as `kind:module risks>0`. What matches stays solid. */
  filter: string;
  /** Follow links up or down from one thing. */
  trace: Trace | null;
  /** Extra layers drawn over the map. Names in the layer registry (view/layers.ts). */
  show: Set<string>;
  /**
   * Kinds of drawn things the reader switched off (view/visibility.ts): `edge:<kind>`,
   * `edge:inferred`, `mark:<kind>`, `layer:<name>`, `starts`, `enclosures`, `root:<id>`.
   */
  hide: Set<string>;
  /** Show only this top-level part (a repository or board) and what it contains. */
  isolate: string | null;
  /** Every name and value shown at once. On while the info key is held. */
  info: boolean;
  /** The date the map shows, in unix seconds, when the time scrubber has moved off now. Null is now. */
  time: number | null;
  /** The station pulled apart into its files and symbols, if any. See xray/. */
  xray: string | null;
  /** The role lens the reader looks through (team/lens.ts), or null for none. */
  role: string | null;
}


export type Listener = (state: ViewState, changed: ReadonlySet<keyof ViewState>) => void;

export class Store {
  private listeners = new Set<Listener>();
  private pending = new Set<keyof ViewState>();
  private scheduled = false;

  constructor(public state: ViewState) {}

  /** Change some keys. Listeners run once per turn, with every key that changed. */
  set(patch: Partial<ViewState>): void {
    for (const key of Object.keys(patch) as (keyof ViewState)[]) {
      if (this.state[key] === patch[key]) continue;
      (this.state as unknown as Record<string, unknown>)[key] = patch[key];
      this.pending.add(key);
    }
    if (this.pending.size && !this.scheduled) {
      this.scheduled = true;
      queueMicrotask(() => this.flush());
    }
  }

  flush(): void {
    this.scheduled = false;
    if (!this.pending.size) return;
    const changed = this.pending;
    this.pending = new Set();
    for (const listener of [...this.listeners]) listener(this.state, changed);
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export function initialState(overrides: Partial<ViewState> = {}): ViewState {
  return {
    open: new Set(),
    tierCap: null,
    lenses: new Set(),
    selection: null,
    flow: null,
    playing: false,
    strategy: "circuit",
    theme: "dark",
    labels: "few",
    edges: "all",
    motion: true,
    camera: "free",
    quality: "auto",
    stats: false,
    panel: true,
    outline: false,
    colorBy: "atlas",
    sizeBy: "atlas",
    baseBy: "atlas",
    filter: "",
    trace: null,
    info: false,
    time: null,
    xray: null,
    role: null,
    show: new Set(DEFAULT_SHOW),
    hide: new Set(),
    isolate: null,
    ...overrides,
  };
}
