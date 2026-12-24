// Two levels of shape (round 22, decision 1; reports 08 H2, 12 R1, 15).
//
// People tell apart about six kinds of symbol at a glance, and shape is the weakest channel for a kind. The
// circuit draws over 30 part shapes and the factory as many machines, so at Fit every part draws as one of six
// families, told apart by where it stands as well as by its silhouette:
//
//   logic     code: a plain chip (circuit) or machine (factory), wherever it is in its area
//   store     where data lives: a memory carrier or a rack, along the front
//   entry     where work comes in: a pin header or a gatehouse, on the left
//   outside   a service run by someone else: a jack or a truck, on the right
//   person    someone who uses it: a standee or a worker, beside what they use
//   shared    something many parts lean on: a bus bar or a utility main, the spine
//
// What a part is for (test probes, a relay, an agent robot, a secure chip, the package family by its links) is a
// near-view variant: it still says a fact, and it shows once the reader zooms in past Fit and the part is big
// enough on screen to read (the scene decides, scene/SceneView.ts `detail`). Each part's far stand-in is worked
// out here, once per frame, from the thing's facts, so it can be tested without a browser.
import type { World } from "../atlas/world";
import { knobs } from "../knobs";
import type { Look } from "../style/looks";
import { designs } from "../shapes/designs";
import { BOARD } from "./board";
import { isSpecial } from "./standout";

export type Family = "logic" | "store" | "entry" | "outside" | "person" | "shared";

export const FAMILIES: readonly Family[] = ["logic", "store", "entry", "outside", "person", "shared"];

/**
 * When a part shows as itself. "How near" is how far the camera is from what it looks at, the same for every part, so
 * only zooming changes a part's level, never tilting or turning.
 */
export const FAMILY = {
  /** A part shows as itself only once the camera is this many times nearer than Fit put it. */
  zoomIn: 1.6,
  /** ...and its longest side is at least this many CSS pixels on screen. */
  nearPx: 36,
};
export type FamilyKnobs = typeof FAMILY;

knobs.register("families", FAMILY);

/** The family's own part, by skin. A skin missing here (a plugin's) draws every part as itself at every distance. */
export const FAMILY_BASE: Record<string, Record<Family, string>> = {
  circuit: { logic: "chip", store: "memory", entry: "header", outside: "jack", person: "standee", shared: "rail" },
  factory: { logic: "machine", store: "racks", entry: "gatehouse", outside: "truck", person: "worker", shared: "main" },
};

/** Parts that are not one thing but a holder of things (an on-board module, an array cell, a lid): never stood in for. */
export const HOLDERS = new Set(["module", "cell", "package", "glasslid", "card", "backplane", "board", "zone", "chassis", "shed", "building", "bay", "yard"]);

/** The family of a part, from what it is (its kind and tags) and, for the shared rail, how the layout drew it. */
export function familyOf(kind: string, tags: readonly string[], shape: string): Family {
  if (shape === "rail" || shape === "main") return "shared";
  if (kind === "actor") return "person";
  if (kind === "external_service") return "outside";
  if (kind === "datastore" || kind === "table" || kind === "broker") return "store";
  if (kind === "interface" || tags.includes("entry-point")) return "entry";
  return "logic";
}

/**
 * What a part draws as from afar: its family's own part in its own colour, or null when it already is that
 * part, holds other parts, or the skin has no families. The scene scales it into the part's own footprint, so
 * nothing moves when it flips.
 */
export function farLook(world: World, id: string, look: Look, skin: string | undefined): Look | null {
  const bases = skin ? FAMILY_BASE[skin] : undefined;
  if (!bases || HOLDERS.has(look.shape)) return null;
  const entity = world.entities.get(id);
  if (!entity) return null;
  // A special part drawn bigger than the rest is there to be known at a glance: it keeps its own shape from afar.
  if (BOARD.special > 1 && isSpecial(look.shape)) return null;
  const base = bases[familyOf(entity.raw.kind, entity.raw.tags ?? [], look.shape)];
  const far = designs.has(base);
  // A part that already is its family's part stands in for itself only when its far design is another drawing.
  if (base === look.shape) return far ? { shape: base, requested: null, params: { ...look.params, label: "never", animation: "none", far: true } } : null;
  const params = farParams(look.params);
  if (far) params.far = true;
  return { shape: base, requested: null, params };
}

/** The variant's own facts stay with the variant: the stand-in keeps only how it is coloured and finished. */
function farParams(params: Look["params"]): Look["params"] {
  const out: Look["params"] = {};
  for (const key of ["color", "opacity", "emphasis", "surface", "mount", "width", "depth", "height", "floors", "fill", "polish", "lens", "grow", "tall"]) {
    if (params[key] !== undefined) out[key] = params[key]!;
  }
  out.label = "never";
  out.animation = "none";
  return out;
}

/** Screen size of a part's longest side, in CSS pixels, for a camera `distance` away with a vertical `fov` (degrees) on a `height` px view. */
export function partPx(size: readonly number[], distance: number, fov: number, height: number): number {
  const longest = Math.max(size[0] ?? 0, size[1] ?? 0, size[2] ?? 0);
  return (longest * height) / (2 * Math.max(1e-6, distance) * Math.tan((fov * Math.PI) / 360));
}

/** How far past a line a part already drawn as itself may drift before it flips back, so zooming at the line never flickers. */
export const LEVEL_HOLD = 1.08;

/**
 * Whether a part draws as itself rather than its family: the camera at least `zoomIn` times
 * nearer than at Fit with the part at least `nearPx` on screen. `fitDistance` null (no Fit yet): only by size.
 * `wasNear`: the part is drawn as itself now, so it keeps that until it is clearly past the line (`LEVEL_HOLD`).
 */
export function showsVariant(distance: number, fitDistance: number | null, px: number, knobs: FamilyKnobs = FAMILY, wasNear = false): boolean {
  const hold = wasNear ? LEVEL_HOLD : 1;
  if (fitDistance != null && distance * knobs.zoomIn > fitDistance * hold + 1e-6) return false;
  return px * hold >= knobs.nearPx;
}
