// The sidecar: positions a person dragged, plus how they left the view. It is
// stored next to the atlas as `<name>.layout.json` and can be deleted at any
// time. Only dragged things are stored, so the rest of the layout stays computed.
import type { Vec3 } from "./types";

export interface Sidecar {
  layout_version: 1;
  /** Dragged positions, per strategy, relative to the parent's centre and keyed by entity id. */
  positions: Record<string, Record<string, Vec3>>;
  view?: Record<string, unknown>;
  /**
   * The board's width over depth that the band guard stepped to (circuit/footprint.ts `guardBand`) because the
   * default drew a strip or a tower. Read back as if the atlas pinned it, so the map keeps its shape, and carried
   * into the atlas's `layout.aspect` by the next re-run.
   */
  aspect?: number;
}

export function emptySidecar(): Sidecar {
  return { layout_version: 1, positions: {} };
}

function isVec3(value: unknown): value is Vec3 {
  return Array.isArray(value) && value.length === 3 && value.every((n) => Number.isFinite(n));
}

/** Read a sidecar from untrusted JSON. Anything malformed is dropped. */
export function readSidecar(value: unknown): Sidecar {
  const out = emptySidecar();
  if (typeof value !== "object" || value === null) return out;
  const raw = value as Record<string, unknown>;
  if (typeof raw.positions === "object" && raw.positions !== null) {
    for (const [strategy, pins] of Object.entries(raw.positions)) {
      if (typeof pins !== "object" || pins === null) continue;
      const kept: Record<string, Vec3> = {};
      for (const [id, position] of Object.entries(pins)) if (isVec3(position)) kept[id] = position;
      out.positions[strategy] = kept;
    }
  }
  if (typeof raw.view === "object" && raw.view !== null) out.view = raw.view as Record<string, unknown>;
  if (typeof raw.aspect === "number" && raw.aspect >= 0.2 && raw.aspect <= 6) out.aspect = raw.aspect;
  return out;
}

/**
 * Marks a saved layout as chosen since circuit became the default. Every save wrote
 * the layout along with the other settings, so a sidecar from before carries the old
 * default, "factory", whether or not anyone picked it.
 */
export const LAYOUTS_VERSION = 2;

/** The layout a sidecar's view asks for, or null where it holds none worth keeping. */
export function savedLayout(view: Record<string, unknown> | undefined): string | null {
  const strategy = view?.strategy;
  if (typeof strategy !== "string") return null;
  if (strategy === "factory" && view?.layouts !== LAYOUTS_VERSION) return null;
  return strategy;
}

/**
 * The view settings to write beside the atlas. `lent` holds what the address set for this visit (`?layout=`, `?stats=1`):
 * a link shows the map its own way and must not change how the next visit opens, so a lent setting is written as the
 * file had it, or not at all, until the reader changes that setting by hand (the app then takes it off the list).
 */
export function viewToSave<K extends string>(
  keys: readonly K[],
  state: Record<K, unknown>,
  lent: ReadonlySet<string>,
  before: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    if (!lent.has(key)) out[key] = state[key];
    else if (before && key in before) out[key] = before[key];
  }
  // A layout kept from the file keeps its mark too: an old "factory" with none was the old default, not a choice.
  if (!lent.has("strategy")) out.layouts = LAYOUTS_VERSION;
  else if (before?.layouts !== undefined) out.layouts = before.layouts;
  return out;
}

/** Whether an address points somewhere of its own (a layout, a place on the map): a link, which writes nothing by being opened. */
export function isLink(search: string, hash: string): boolean {
  return new URLSearchParams(search).has("layout") || hash.replace(/^#/, "").length > 0;
}

/** Pins for one strategy. Ids the atlas no longer has are ignored by the caller's lookup. */
export function pinsFor(sidecar: Sidecar, strategy: string): Map<string, Vec3> {
  return new Map(Object.entries(sidecar.positions[strategy] ?? {}));
}

export function setPin(sidecar: Sidecar, strategy: string, id: string, local: Vec3): void {
  const round = (n: number) => Math.round(n * 1000) / 1000;
  (sidecar.positions[strategy] ??= {})[id] = [round(local[0]), round(local[1]), round(local[2])];
}

export function clearPins(sidecar: Sidecar, strategy?: string): void {
  if (strategy) delete sidecar.positions[strategy];
  else sidecar.positions = {};
}

export function pinCount(sidecar: Sidecar): number {
  return Object.values(sidecar.positions).reduce((sum, pins) => sum + Object.keys(pins).length, 0);
}
