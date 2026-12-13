// Fixed footprints on a small map: opening a zone does not move the board.
//
// The engine sizes a container from what is inside it, so a closed zone is one
// chip and an open one is as big as its parts: every step of the explode
// control makes zones grow, pushes their neighbours away and lays the board
// out again. The reader loses their place each time.
//
// On a big map the floorplan (circuit/floorplan.ts) settles this by budgeting
// every outline from the top down. A small map does not need a budget. It is
// cheap to lay out, so it is laid out once with everything open, and the size
// each container has there is the size it always has:
//
//   - closed, it is a package that fills that outline (the same part a closed
//     folder is on a big board), so it already takes the room it will need;
//   - open, it is never smaller than that outline (`LayoutNode.hold`), even
//     when a filter hides some of what is inside.
//
// The arrangement of a container depends only on the sizes of its children and
// the links between them, and neither changes now. So at every explode level
// each thing stands exactly where it stands when everything is open: opening
// reveals, and nothing moves.
import type { EntityNode, World } from "../atlas/world";
import { runLayout } from "../layout/engine";
import { row } from "../layout/arrangements";
import type { LayoutInput, Placement } from "../layout/types";
import type { EntityLook } from "../style/looks";
import { buildLayoutInput, treeOf } from "../view/layoutInput";
import { railRule } from "../view/rails";
import { computeVisible } from "../view/visible";
import { pcb } from "./arrange";
import { planOf } from "./floorplan";
import type { MiniItem } from "../shapes/mini";
import { SMALL } from "./small";

/** The small-map layout: boards and zones by the board arrangement, an order the atlas gave kept as a row. */
export function layoutSmall(input: LayoutInput): Placement {
  return runLayout(input, {
    mode: "ground",
    // As in the factory, an order the atlas gave is kept, and everything else is placed by how work passes.
    arrangements: { grid: pcb, free: pcb, ring: pcb, pcb, row, layers: row },
    fallback: "pcb",
    rootArrangement: "pcb",
    gap: SMALL.gap,
  });
}

export type Footprints = Map<string, readonly [w: number, d: number]>;

/** What stands inside each container when everything is open, relative to the container's centre: parts, and areas as outlines (h 0). */
export type Interiors = Map<string, MiniItem[]>;
/** Most things kept per container. The biggest are kept: the model is to be read at a glance. */
const INTERIOR_MAX = 90;

const cache = new WeakMap<World, { key: string; value: Footprints | null; inside: Interiors }>();
const busy = new WeakSet<World>();

/**
 * The outline every container of a small map has when everything is open, by entity id. Null on a big
 * map (the floorplan decides there), when `SMALL.hold` is off, and while it is being worked out.
 * `dress` is the skin's own way of drawing a thing: sizes are measured on the parts as drawn.
 */
export function footprints(world: World, dress: (look: EntityLook, entity: EntityNode, world: World) => EntityLook): Footprints | null {
  if (!SMALL.hold || busy.has(world)) return null;
  const key = `${world.entities.size}|${railRule()}|${JSON.stringify(SMALL)}`;
  const kept = cache.get(world);
  if (kept && kept.key === key) return kept.value;
  let value: Footprints | null = null;
  const inside: Interiors = new Map();
  if (!planOf(treeOf(world))) {
    busy.add(world);
    try {
      const open = new Set<string>();
      for (const entity of world.entities.values()) if (entity.children.length) open.add(entity.id);
      const visible = computeVisible(world, open, null);
      const looks = new Map<string, EntityLook>();
      const lookOf = (id: string) => {
        let look = looks.get(id);
        if (!look) looks.set(id, (look = dress(world.entities.get(id)!.look, world.entities.get(id)!, world)));
        return look;
      };
      const placement = layoutSmall(buildLayoutInput(world, visible, { seed: 1, pinned: new Map(), lookOf }));
      value = new Map();
      for (const placed of placement.values()) if (placed.expanded) value.set(placed.id, [Math.round(placed.size[0] * 1000) / 1000, Math.round(placed.size[2] * 1000) / 1000]);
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
      for (const [id, list] of inside) if (list.length > INTERIOR_MAX) inside.set(id, list.sort((a, b) => b.w * b.d - a.w * a.d).slice(0, INTERIOR_MAX));
    } finally {
      busy.delete(world);
    }
  }
  cache.set(world, { key, value, inside });
  return value;
}

/** What stands inside a container of a small map when everything is open. Empty until `footprints` has run for this world. */
export function interiorOf(world: World, id: string): MiniItem[] {
  return cache.get(world)?.inside.get(id) ?? [];
}
