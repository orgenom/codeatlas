// Where to start reading. A production line is only obvious if you can see
// where it begins, so the scene marks its starting points.
//
// A starting point is where a flow begins: the explorer wrote flows to say
// "this is how a thing happens", and each has a first step. An atlas without
// flows falls back to the few things that send work on but that nothing feeds.
import type { World } from "../atlas/world";

export interface Start {
  /** The entity work starts at. */
  id: string;
  /** Names of the flows that begin here, for the hover card and the panel. Empty for a fallback start. */
  flows: string[];
}

const cache = new WeakMap<World, { size: number; value: Start[] }>();

/** Most fallback starts shown, so a loosely linked atlas is not covered in markers. */
const FALLBACK_LIMIT = 3;

export function findStarts(world: World): Start[] {
  const cached = cache.get(world);
  if (cached && cached.size === world.entities.size) return cached.value;

  const byEntity = new Map<string, string[]>();
  for (const flow of world.flows) {
    const first = flow.steps[0]?.at;
    if (!first || !world.entities.has(first)) continue;
    const name = flow.raw.name;
    byEntity.set(first, [...(byEntity.get(first) ?? []), name]);
  }
  let value: Start[] = [...byEntity].map(([id, flows]) => ({ id, flows }));

  if (!value.length) {
    const sends = new Map<string, number>();
    const fed = new Set<string>();
    for (const rel of world.relationships) {
      if (!(rel.raw.directed ?? true)) continue;
      sends.set(rel.from, (sends.get(rel.from) ?? 0) + 1);
      fed.add(rel.to);
    }
    value = [...sends]
      .filter(([id]) => !fed.has(id))
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .slice(0, FALLBACK_LIMIT)
      .map(([id]) => ({ id, flows: [] }));
  }
  cache.set(world, { size: world.entities.size, value });
  return value;
}
