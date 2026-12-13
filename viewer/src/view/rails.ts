// Rails: the few things almost everything links to.
//
// On a circuit board the nets that reach every part (power, ground) are never
// drawn as wires: a plane carries them and each part taps it. A big codebase
// has the same thing. In the Linux kernel the thirty most included headers
// take a third of all links, and drawn as wires they hide every other link.
//
// A rail is still on the map, as a part of its own, and still counts in the
// numbers. What changes is that links to it are not drawn as wires and do not
// pull things together in a layout. Picking a thing shows its own links to
// rails again (view/edges.ts `detailEdges`).
//
// A small map has no rails by this rule (a thing must be linked from RAIL_MIN
// others), but its layout may ask for a lower bar: see `smallRails`.
import type { World } from "../atlas/world";

/** At most this many rails, the most linked-to first. */
export const RAIL_COUNT = 30;
/** How many different things must link to something before it can be a rail. */
export const RAIL_MIN = 200;

/** A map with fewer things than this is small: it has rails only if its layout asks for them. */
export const SMALL_UNDER = 2000;
let smallFrom = 0;

/**
 * On a small map, something `from` others link to is a rail too. 0: small maps
 * have no rails. The layout in use says which (`Strategy.smallRails`), and
 * compose passes it on before anything asks for rails.
 */
export function smallRails(from: number): void {
  smallFrom = from;
}

/** The rule now in force for small maps, for caches that depend on which things are rails. */
export const railRule = (): number => smallFrom;

const cache = new WeakMap<World, { stamp: string; rails: Map<string, number> }>();

/** Each rail with how many things link to it, most first. */
export function railsOf(world: World, count = RAIL_COUNT, least = RAIL_MIN): Map<string, number> {
  if (smallFrom > 0 && least === RAIL_MIN && world.entities.size < SMALL_UNDER) least = smallFrom;
  const stamp = `${world.relationships.length}|${world.entities.size}|${count}|${least}`;
  const kept = cache.get(world);
  if (kept?.stamp === stamp) return kept.rails;
  const users = new Map<string, number>();
  {
    const seen = new Set<string>();
    for (const rel of world.relationships) {
      if (rel.from === rel.to) continue;
      const pair = `${rel.from}\n${rel.to}`;
      if (seen.has(pair)) continue;
      seen.add(pair);
      users.set(rel.to, (users.get(rel.to) ?? 0) + 1);
    }
  }
  const rails = new Map(
    [...users]
      .filter(([id, n]) => n >= least && !world.entities.get(id)?.children.length)
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .slice(0, count),
  );
  cache.set(world, { stamp, rails });
  return rails;
}

/** Whether a relationship ends on a rail, so it is a tap and not a wire. */
export function isTap(world: World, rel: { from: string; to: string }): boolean {
  return railsOf(world).has(rel.to);
}

const taps = new WeakMap<World, Map<string, string[]>>();

/** The things that link to a rail. Empty for anything that is not a rail. */
export function railUsers(world: World, rail: string): readonly string[] {
  if (!railsOf(world).has(rail)) return [];
  let by = taps.get(world);
  if (!by) taps.set(world, (by = new Map()));
  let users = by.get(rail);
  if (!users) {
    const seen = new Set<string>();
    for (const rel of world.relationships) if (rel.to === rail && rel.from !== rail) seen.add(rel.from);
    by.set(rail, (users = [...seen]));
  }
  return users;
}
