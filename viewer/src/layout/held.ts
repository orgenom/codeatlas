// A held plan: a map laid out once with everything open, so opening a container moves nothing.
//
// The engine sizes a container from what is inside it, so a closed container is
// small and an open one is as big as its parts: every explode step would make
// containers grow and push their neighbours away. A layout that holds its plan
// lays the map out once with every container open and keeps the outline each one
// has there (`LayoutNode.hold`), and what stands inside it, for a closed
// container to draw as a model. The circuit's small boards (circuit/footprint.ts)
// and the factory's held plan (factory/footprint.ts) are both this; each brings
// its own layout, its own way of drawing a part and its own cache key.
import type { EntityNode, World } from "../atlas/world";
import type { MiniItem } from "../shapes/mini";
import type { EntityLook } from "../style/looks";
import { buildLayoutInput } from "../view/layoutInput";
import { computeVisible } from "../view/visible";
import { bounds, type LayoutInput, type Placement } from "./types";

/** Each open container's outline, width and depth, by entity id. */
export type Footprints = Map<string, readonly [w: number, d: number]>;
/** What stands inside each container when everything is open, relative to its centre: parts, and areas as outlines (h 0). */
export type Interiors = Map<string, MiniItem[]>;
/** A layout's own way of drawing a thing: sizes are measured on the parts as drawn. */
export type Dress = (look: EntityLook, entity: EntityNode, world: World) => EntityLook;

const themeIds = new WeakMap<object, number>();
let themeCount = 0;

/** A number per theme object: a new theme (or the same one with an atlas's own colours) is a new number. */
export function themeId(theme: object): number {
  let id = themeIds.get(theme);
  if (id == null) themeIds.set(theme, (id = ++themeCount));
  return id;
}

/** Most things kept per container. The biggest are kept: the model is to be read at a glance. */
const INSIDE_MAX = 90;

/** Lay `world` out with every container open, and measure every outline and what stands inside it. */
export function measureOpen(
  world: World,
  layout: (input: LayoutInput) => Placement,
  dress: Dress,
): { sizes: Footprints; inside: Interiors; outline: readonly [number, number] } {
  const open = new Set<string>();
  for (const entity of world.entities.values()) if (entity.children.length) open.add(entity.id);
  const looks = new Map<string, EntityLook>();
  const lookOf = (id: string) => {
    let look = looks.get(id);
    if (!look) looks.set(id, (look = dress(world.entities.get(id)!.look, world.entities.get(id)!, world)));
    return look;
  };
  const placement = layout(buildLayoutInput(world, computeVisible(world, open, null), { seed: 1, pinned: new Map(), lookOf }));
  const sizes: Footprints = new Map();
  const inside: Interiors = new Map();
  const roots = [...placement.values()].filter((p) => p.parent === null);
  const [min, max] = bounds(roots);
  const outline: readonly [number, number] = [max[0] - min[0], max[2] - min[2]];
  for (const placed of placement.values()) if (placed.expanded) sizes.set(placed.id, [Math.round(placed.size[0] * 1000) / 1000, Math.round(placed.size[2] * 1000) / 1000]);
  for (const placed of placement.values()) {
    const color = String(lookOf(placed.id).params.color ?? "#888888");
    for (let at = placed.parent; at; at = placement.get(at)?.parent ?? null) {
      const holder = placement.get(at);
      if (!holder) break;
      const list = inside.get(at) ?? [];
      list.push({ x: placed.center[0] - holder.center[0], z: placed.center[2] - holder.center[2], w: placed.size[0], d: placed.size[2], h: placed.expanded ? 0 : placed.size[1], color: /^#[0-9a-f]{6}$/i.test(color) ? color : "#888888", id: placed.id });
      inside.set(at, list);
    }
  }
  for (const [id, list] of inside) if (list.length > INSIDE_MAX) inside.set(id, list.sort((a, b) => b.w * b.d - a.w * a.d).slice(0, INSIDE_MAX));
  return { sizes, inside, outline };
}

/**
 * One layout's held plans, kept per world until its key changes. `measure` returns null when the plan is not held
 * for this world (a big map, say). While a plan is being measured the layout it calls sees none, so it lays out freely.
 */
export function heldPlans() {
  const cache = new WeakMap<World, { key: string; sizes: Footprints | null; inside: Interiors }>();
  const busy = new WeakSet<World>();
  return {
    footprints(world: World, key: string, measure: () => { sizes: Footprints; inside: Interiors } | null): Footprints | null {
      if (busy.has(world)) return null;
      const kept = cache.get(world);
      if (kept && kept.key === key) return kept.sizes;
      busy.add(world);
      let held: { sizes: Footprints; inside: Interiors } | null;
      try {
        held = measure();
      } finally {
        busy.delete(world);
      }
      cache.set(world, { key, sizes: held?.sizes ?? null, inside: held?.inside ?? new Map() });
      return held?.sizes ?? null;
    },
    /** What stands inside a container when everything is open. Empty until `footprints` has run for this world. */
    insideOf(world: World, id: string): MiniItem[] {
      return cache.get(world)?.inside.get(id) ?? [];
    },
  };
}
