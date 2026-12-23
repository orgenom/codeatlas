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
import { BOARD } from "./board";
import { isSpecial } from "./standout";

export type Family = "logic" | "store" | "entry" | "outside" | "person" | "shared";

export const FAMILIES: readonly Family[] = ["logic", "store", "entry", "outside", "person", "shared"];

export const FAMILY_TODAY = {
  /** Draw every part as its family at Fit and its own part only near. Off (today): every variant at every distance. */
  twoLevel: false,
  /** A part shows as itself only once the camera is this many times nearer than Fit put it. */
  zoomIn: 1.6,
  /** ...and its longest side is at least this many CSS pixels on screen. */
  nearPx: 36,
  /**
   * What "how near" is measured on. "part" (today): each part's own distance from the camera, so tilting or turning
   * the camera moves far parts past the line and they flip between design and stand-in. "view": how far the camera
   * is from what it looks at, the same for every part, so only zooming changes a part's level, never tilting.
   */
  levelBy: "part" as "part" | "view",
  /**
   * A link's kind pattern (reads dashed, writes in a colour, notifies with a ring...) shows only once the camera is
   * `zoomIn` times nearer than Fit; at Fit links are plain copper and belts. Off (today): patterns at every distance.
   */
  patternsNear: false,
  /**
   * Which design each family's own part draws in from afar (shapes/familyStyles.ts): "today" is the layout's own
   * part. One knob per part, by its shape name, so the circuit and the factory each pick their own.
   */
  chipStyle: "today" as string,
  memoryStyle: "today" as string,
  headerStyle: "today" as string,
  jackStyle: "today" as string,
  standeeStyle: "today" as string,
  railStyle: "today" as string,
  machineStyle: "today" as string,
  racksStyle: "today" as string,
  gatehouseStyle: "today" as string,
  truckStyle: "today" as string,
  workerStyle: "today" as string,
  mainStyle: "today" as string,
};
export type FamilyKnobs = typeof FAMILY_TODAY;

/** The review's picks on the smart tuner (2026-12-16). */
export const FAMILY_PICKED: FamilyKnobs = {
  ...FAMILY_TODAY,
  twoLevel: true,
  levelBy: "view",
  patternsNear: false,
  chipStyle: "qfp",
  memoryStyle: "cylinder",
  headerStyle: "chevrons",
  jackStyle: "rj45",
  railStyle: "ribbon",
  machineStyle: "mixer",
  racksStyle: "silos",
  gatehouseStyle: "ramp",
  mainStyle: "hookline",
};
export const FAMILY: FamilyKnobs = { ...FAMILY_PICKED };

knobs.register("families", FAMILY as unknown as Record<string, unknown>);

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
  const style = styleFor(base);
  if (base === look.shape) {
    // A part that already is its family's part stands in for itself only when a design is picked for it.
    if (style === "today") return null;
    return { shape: base, requested: null, params: { ...look.params, label: "never", animation: "none", famStyle: style } };
  }
  const params = farParams(look.params);
  if (style !== "today") params.famStyle = style;
  return { shape: base, requested: null, params };
}

/** The design picked for a family part (the `<shape>Style` knob), "today" when none is. */
export function styleFor(base: string, knobs: FamilyKnobs = FAMILY): string {
  const value = (knobs as unknown as Record<string, unknown>)[`${base}Style`];
  return typeof value === "string" && value ? value : "today";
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

/** Whether a link shows its kind pattern this far from the camera, when Fit puts it `fitDistance` away. */
export function showsPattern(distance: number, fitDistance: number | null, knobs: FamilyKnobs = FAMILY): boolean {
  if (!knobs.patternsNear || fitDistance == null) return true;
  return distance * knobs.zoomIn <= fitDistance + 1e-6;
}

/** How far past a line a part already drawn as itself may drift before it flips back, so zooming at the line never flickers. */
export const LEVEL_HOLD = 1.08;

/**
 * Whether a part draws as itself rather than its family: two levels off, or the camera at least `zoomIn` times
 * nearer than at Fit with the part at least `nearPx` on screen. `fitDistance` null (no Fit yet): only by size.
 * `wasNear`: the part is drawn as itself now, so it keeps that until it is clearly past the line (`LEVEL_HOLD`).
 */
export function showsVariant(distance: number, fitDistance: number | null, px: number, knobs: FamilyKnobs = FAMILY, wasNear = false): boolean {
  if (!knobs.twoLevel) return true;
  const hold = wasNear ? LEVEL_HOLD : 1;
  if (fitDistance != null && distance * knobs.zoomIn > fitDistance * hold + 1e-6) return false;
  return px * hold >= knobs.nearPx;
}
