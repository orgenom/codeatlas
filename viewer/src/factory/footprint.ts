// The held plan (`FACTORY.plan` `cells` or `flow`): opening a hall moves nothing.
//
// The same idea as the circuit's small boards (circuit/footprint.ts): the map
// is laid out once with everything open, and the outline each container has
// there is the outline it always has. Closed, it is a building that fills that
// outline, with a model of what is inside where it will stand; open, it is
// never smaller (`LayoutNode.hold`). Each container's arrangement depends only
// on its children's sizes and links, and those do not change, so opening a
// building reveals its machines where the model showed them.
import type { EntityNode, World } from "../atlas/world";
import { runLayout } from "../layout/engine";
import { line } from "../layout/line";
import { pcb } from "../circuit/arrange";
import { row } from "../layout/arrangements";
import type { LayoutInput, Placement } from "../layout/types";
import type { MiniItem } from "../shapes/mini";
import type { EntityLook } from "../style/looks";
import { buildLayoutInput } from "../view/layoutInput";
import { railRule } from "../view/rails";
import { computeVisible } from "../view/visible";
import { FACTORY, factoryKey } from "./knobs";

/** Room between neighbours. The held plan is tighter: belts keep to the aisles (factory/route). */
export const PLAN = { lineGap: 0.7, cellGap: 0.45 };

export function layoutFactory(input: LayoutInput): Placement {
  // The board placer the circuit uses on small maps (circuit/small.ts): docks down the left, trucks down the right.
  if (FACTORY.plan === "flow") return runLayout(input, { mode: "ground", arrangements: { grid: pcb, free: pcb, ring: pcb, pcb, row, layers: row }, fallback: "pcb", rootArrangement: "pcb", gap: PLAN.cellGap });
  return runLayout(input, {
    mode: "ground",
    // Everything becomes a line unless the atlas gave an order of its own:
    // `row` and `layers` are already sequences, so they run down the line as
    // listed. `ring`, `grid` and `free` say nothing about order.
    arrangements: { grid: line, free: line, ring: line, line, row, layers: row },
    fallback: "line",
    rootArrangement: "line",
    gap: FACTORY.plan === "cells" ? PLAN.cellGap : PLAN.lineGap,
  });
}

export type Footprints = Map<string, readonly [w: number, d: number]>;
const INSIDE_MAX = 90;

const cache = new WeakMap<World, { key: string; sizes: Footprints | null; inside: Map<string, MiniItem[]> }>();
const busy = new WeakSet<World>();

/** Each container's outline when everything is open. Null unless the plan is held, and while it is being worked out. */
export function footprints(world: World, dress: (look: EntityLook, entity: EntityNode, world: World) => EntityLook): Footprints | null {
  if (FACTORY.plan === "line" || busy.has(world)) return null;
  const key = `${world.entities.size}|${world.revision}|${railRule()}|${factoryKey()}`;
  const kept = cache.get(world);
  if (kept && kept.key === key) return kept.sizes;
  const sizes: Footprints = new Map();
  const inside = new Map<string, MiniItem[]>();
  busy.add(world);
  try {
    const open = new Set<string>();
    for (const entity of world.entities.values()) if (entity.children.length) open.add(entity.id);
    const looks = new Map<string, EntityLook>();
    const lookOf = (id: string) => {
      let look = looks.get(id);
      if (!look) looks.set(id, (look = dress(world.entities.get(id)!.look, world.entities.get(id)!, world)));
      return look;
    };
    const placement = layoutFactory(buildLayoutInput(world, computeVisible(world, open, null), { seed: 1, pinned: new Map(), lookOf }));
    for (const placed of placement.values()) if (placed.expanded) sizes.set(placed.id, [Math.round(placed.size[0] * 1000) / 1000, Math.round(placed.size[2] * 1000) / 1000]);
    for (const placed of placement.values()) {
      const color = String(lookOf(placed.id).params.color ?? "#888888");
      for (let at = placed.parent; at; at = placement.get(at)?.parent ?? null) {
        const holder = placement.get(at);
        if (!holder) break;
        const list = inside.get(at) ?? [];
        list.push({ x: placed.center[0] - holder.center[0], z: placed.center[2] - holder.center[2], w: placed.size[0], d: placed.size[2], h: placed.expanded ? 0 : placed.size[1], color: /^#[0-9a-f]{6}$/i.test(color) ? color : "#888888" });
        inside.set(at, list);
      }
    }
    for (const [id, list] of inside) if (list.length > INSIDE_MAX) inside.set(id, list.sort((a, b) => b.w * b.d - a.w * a.d).slice(0, INSIDE_MAX));
  } finally {
    busy.delete(world);
  }
  cache.set(world, { key, sizes, inside });
  return sizes;
}

/** What stands inside a container when everything is open, relative to its centre. Empty until `footprints` ran. */
export function insideOf(world: World, id: string): MiniItem[] {
  return cache.get(world)?.inside.get(id) ?? [];
}
