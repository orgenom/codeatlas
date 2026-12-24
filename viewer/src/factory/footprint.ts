// The held plan: opening a hall moves nothing.
//
// The same idea as the circuit's small boards (circuit/footprint.ts), and the same placer (circuit/small.ts): docks down
// the left where work arrives, trucks down the right where it leaves. The map is laid out once with everything open, and
// the outline each container has there is the outline it always has. Closed, it is a building that fills that outline,
// with a model of what is inside where it will stand; open, it is never smaller (`LayoutNode.hold`). Each container's
// arrangement depends only on its children's sizes and links, and those do not change, so opening a building reveals its
// machines where the model showed them.
import type { World } from "../atlas/world";
import { CHASSIS } from "../circuit/chassis";
import { guardBand, layoutSmall } from "../circuit/footprint";
import { SMALL } from "../circuit/small";
import { boardKey } from "../view/board";
import { type Dress, type Footprints, heldPlans, measureOpen, themeId } from "../layout/held";
import { setChosenAspect, type LayoutInput, type Placement } from "../layout/types";
import { railRule } from "../view/rails";
import { FACTORY } from "./knobs";

/** Room between neighbours. */
export const PLAN = { gap: 0.45 };

export const layoutFactory = (input: LayoutInput): Placement => layoutSmall(input, PLAN.gap);

export type { Footprints } from "../layout/held";

const held = heldPlans();
const aspects = new WeakMap<World, { key: string; aspect: number }>();

/** Each container's outline when everything is open. Null while it is being worked out. */
export function footprints(world: World, dress: Dress): Footprints | null {
  // Boards are laid out with the circuit's small-map placer, and miniatures wear the active theme's colours.
  const key = `${world.entities.size}|${world.revision}|${railRule()}|${themeId(world.theme)}|${FACTORY.mains}|${JSON.stringify(SMALL)}|${JSON.stringify(CHASSIS)}|${boardKey()}`;
  const cached = aspects.get(world);
  if (cached?.key === key) setChosenAspect(world, cached.aspect);
  return held.footprints(world, key, () => {
    // Guarded like the circuit: a hall that comes out a thin strip is laid out again squarer.
    const { plan, aspect } = guardBand(world, (at) => measureOpen(world, (input) => layoutSmall(input, PLAN.gap, at), dress));
    aspects.set(world, { key, aspect });
    setChosenAspect(world, aspect);
    return plan;
  });
}

/** What stands inside a container when everything is open, relative to its centre. Empty until `footprints` ran. */
export const insideOf = held.insideOf;
