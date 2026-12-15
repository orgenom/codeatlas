// Variety: the choices that make one map look different from the next without
// telling a different story.
//
// Shape library round 21 gave every module a part for what it is for, but a
// module whose role nobody wrote still drew as the same chip, every board took
// the next mask colour in line, and every poured zone was the same hatch. This
// round adds base package families, board and zone finishes, and the four roles
// the lazy pipeline names but the viewer had no part for.
//
// Every choice still reads a fact the atlas holds: a package family says how
// many things a module talks to (or what it is written in), a zone's floor
// pattern says what stands on it, and a board's mask colour keeps boards apart.
// Nothing here is picked at random; a map with the same facts draws the same
// way every time.
//
// `VARIETY` is what the circuit draws with. The tuner page drives the same
// object through the `knobs` registry (as the factory's `FACTORY` does).
import type { EntityNode, World } from "../atlas/world";

/** The family a plain module's package is drawn as. `gull` is the chip of shape library round 21. */
export type Family = "gull" | "sop" | "qfn" | "bga";
/** The pattern poured into an open area. */
export type ZoneFloor = "hatch" | "grid" | "dots" | "dashes" | "plain";

const SCRIPTED = new Set(["python", "javascript", "typescript", "ruby", "php", "lua", "shell", "bash", "sh", "elixir", "erlang", "perl", "r"]);
const COMPILED = new Set(["c", "c++", "cpp", "rust", "go", "golang", "java", "c#", "csharp", "kotlin", "swift", "zig", "gdscript", "objective-c", "scala", "haskell", "ocaml"]);
const DATA = new Set(["sql", "html", "css", "json", "yaml", "toml", "graphql", "protobuf", "xml"]);

/** The choices the round proposes. */
export const SUGGESTED = {
  /** How a plain module's package family is chosen: by how many things it `links`, by its `tech`, or `today` (one chip). */
  package: "links" as "links" | "tech" | "today",
  /** Gold fiducials in the corners a board keeps: the marks a pick-and-place machine reads. Off draws none. */
  fiducial: true,
  /** An open area's floor: `auto` by what stands on it, one pattern for every area, or `plain`. */
  zone: "auto" as "auto" | ZoneFloor,
  /** Stitch a poured area to the board with a row of small gold vias round its edge. */
  stitch: true,
  /** A board's solder mask colour: `hash` from its name (stable between maps), or by `index` among its siblings (today). */
  masks: "hash" as "hash" | "index",
  /** The four parts the lazy pipeline's roles had none for: core, library, driver and storage. */
  roleParts: true,
};
export type Variety = typeof SUGGESTED;

/** How the circuit looked before this round: one chip, hidden fiducials, one hatch. */
export const TODAY: Variety = {
  package: "today",
  fiducial: false,
  zone: "hatch",
  stitch: false,
  masks: "index",
  roleParts: false,
};

/** The knobs the circuit draws with (the page's suggestions, until the maintainer picks others). */
export const PICKED: Variety = { ...SUGGESTED };
export const VARIETY: Variety = { ...PICKED };

/** One string that changes whenever a knob does, for caches. */
export const varietyKey = (): string => JSON.stringify(VARIETY);

/** A small stable number from a name, so one board keeps its colour between maps and sessions. */
export function hashName(text: string): number {
  let sum = 2166136261;
  for (let i = 0; i < text.length; i++) sum = Math.imul(sum ^ text.charCodeAt(i), 16777619);
  return sum >>> 0;
}

/** Which of a palette's colours a board takes: hashed from its name (stable between maps), or its place among its siblings. */
export function maskIndex(entity: EntityNode, siblings: readonly string[], paletteSize: number): number {
  const place = Math.max(0, siblings.indexOf(entity.id));
  return VARIETY.masks === "hash" ? hashName(entity.raw.name) % Math.max(1, paletteSize) : place % Math.max(1, paletteSize);
}

/** How many different things outside it a module sends to or takes from. */
export function linksOf(entity: EntityNode, world: World): number {
  const out = new Set<string>();
  for (const rel of world.relationshipsOf(entity.id)) {
    const other = rel.from === entity.id ? rel.to : rel.from;
    if (other !== entity.id) out.add(other);
  }
  return out.size;
}

function techFamily(entity: EntityNode): Family | null {
  const tech = (entity.raw.tech ?? [])[0]?.toLowerCase();
  if (!tech) return null;
  if (SCRIPTED.has(tech)) return "sop";
  if (COMPILED.has(tech)) return "gull";
  if (DATA.has(tech)) return "qfn";
  return null;
}

/**
 * The package a plain module is drawn as. With `links`, a part with few
 * connections is a two-sided small-outline package, a busier one a quad
 * gull-wing, and a part many things talk to a ball grid under the body. With
 * `tech`, the package says what it is written in. `today` keeps one chip.
 */
export function packageFamily(entity: EntityNode, world: World): Family {
  if (VARIETY.package === "today") return "gull";
  if (VARIETY.package === "tech") return techFamily(entity) ?? "gull";
  const n = linksOf(entity, world);
  return n <= 2 ? "sop" : n <= 6 ? "gull" : "bga";
}

const SERVICE = new Set(["tests", "tooling", "ci"]);
const STORES = new Set(["datastore", "table", "asset_set"]);
const OUTSIDE = new Set(["external_service", "interface"]);

/**
 * The floor pattern of an open area, from what stands on it: test and tooling
 * areas are dotted (probe pads), storerooms are ruled (shelves), rooms of
 * outside things are dashed (cables), and everything else is the copper hatch.
 */
export function zonePattern(entity: EntityNode, world: World): ZoneFloor {
  if (VARIETY.zone !== "auto") return VARIETY.zone;
  let service = false;
  let store = false;
  let outside = false;
  for (const id of world.descendants(entity.id)) {
    const child = world.entities.get(id);
    if (!child) continue;
    if ((child.raw.tags ?? []).some((tag) => SERVICE.has(tag))) service = true;
    if (STORES.has(child.raw.kind)) store = true;
    if (OUTSIDE.has(child.raw.kind)) outside = true;
  }
  if (service) return "dots";
  if (store) return "grid";
  if (outside) return "dashes";
  return "hatch";
}
