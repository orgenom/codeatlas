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
import type { World } from "../atlas/world";
import { runLayout } from "../layout/engine";
import { type Dress, type Footprints, heldPlans, measureOpen } from "../layout/held";
import { row } from "../layout/arrangements";
import type { LayoutInput, Placement } from "../layout/types";
import { treeOf } from "../view/layoutInput";
import { railRule } from "../view/rails";
import { pcb } from "./arrange";
import { planOf } from "./floorplan";
import { CHASSIS } from "./chassis";
import { SMALL } from "./small";
import { VARIETY } from "./variety";

/** The small-map layout: boards and zones by the board arrangement, an order the atlas gave kept as a row. */
export function layoutSmall(input: LayoutInput, gap = SMALL.gap): Placement {
  return runLayout(input, {
    mode: "ground",
    // As in the factory, an order the atlas gave is kept, and everything else is placed by how work passes.
    arrangements: { grid: pcb, free: pcb, ring: pcb, pcb, row, layers: row },
    fallback: "pcb",
    rootArrangement: "pcb",
    gap,
  });
}

export type { Footprints, Interiors } from "../layout/held";

const held = heldPlans();

/**
 * The outline every container of a small map has when everything is open, by entity id. Null on a big
 * map (the floorplan decides there), when `SMALL.hold` is off, and while it is being worked out.
 * `dress` is the skin's own way of drawing a thing: sizes are measured on the parts as drawn.
 */
const themes = new WeakMap<object, number>();
let themeCount = 0;
/** A number per theme object: a new theme (or the same one with an atlas's own colours) is a new number. */
function themeId(theme: object): number {
  let id = themes.get(theme);
  if (id == null) themes.set(theme, (id = ++themeCount));
  return id;
}

export function footprints(world: World, dress: Dress): Footprints | null {
  if (!SMALL.hold) return null;
  // Every knob that changes a part's size or a board's placing is in the key, so a tuner page's change is measured
  // again; so is the theme, whose colours the miniatures under a closed lid are painted in.
  const key = `${world.entities.size}|${railRule()}|${themeId(world.theme)}|${JSON.stringify(SMALL)}|${JSON.stringify(VARIETY)}|${JSON.stringify(CHASSIS)}`;
  return held.footprints(world, key, () => (planOf(treeOf(world)) ? null : measureOpen(world, layoutSmall, dress)));
}

/** What stands inside a container of a small map when everything is open. Empty until `footprints` has run for this world. */
export const interiorOf = held.insideOf;
