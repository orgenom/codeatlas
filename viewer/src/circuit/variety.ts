// Variety: what makes one circuit map look different from the next without telling a different story.
//
// Every choice reads a fact the atlas holds: a plain module's package says how many things it talks to, and an open
// area's floor pattern says what stands on it. Nothing is picked at random; a map with the same facts draws the same
// way every time.
import type { EntityNode, World } from "../atlas/world";

/** The family a plain module's package is drawn as. */
export type Family = "gull" | "sop" | "bga";
/** The pattern poured into an open area. */
export type ZoneFloor = "hatch" | "grid" | "dots" | "dashes";

/** How many different things outside it a module sends to or takes from. */
export function linksOf(entity: EntityNode, world: World): number {
  const out = new Set<string>();
  for (const rel of world.relationshipsOf(entity.id)) {
    const other = rel.from === entity.id ? rel.to : rel.from;
    if (other !== entity.id) out.add(other);
  }
  return out.size;
}

/**
 * The package a plain module is drawn as: a part with few connections is a two-sided small-outline package, a
 * busier one a quad gull-wing, and a part many things talk to a ball grid under the body.
 */
export function packageFamily(entity: EntityNode, world: World): Family {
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
