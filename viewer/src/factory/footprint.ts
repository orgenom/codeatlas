// The held plan (`FACTORY.plan` `cells` or `flow`): opening a hall moves nothing.
//
// The same idea as the circuit's small boards (circuit/footprint.ts): the map
// is laid out once with everything open, and the outline each container has
// there is the outline it always has. Closed, it is a building that fills that
// outline, with a model of what is inside where it will stand; open, it is
// never smaller (`LayoutNode.hold`). Each container's arrangement depends only
// on its children's sizes and links, and those do not change, so opening a
// building reveals its machines where the model showed them.
import type { World } from "../atlas/world";
import { CHASSIS } from "../circuit/chassis";
import { guardBand, layoutSmall } from "../circuit/footprint";
import { SMALL } from "../circuit/small";
import { boardKey } from "../view/board";
import { runLayout } from "../layout/engine";
import { type Dress, type Footprints, heldPlans, measureOpen, themeId } from "../layout/held";
import { line } from "../layout/line";
import { row } from "../layout/arrangements";
import { setChosenAspect, type LayoutInput, type Placement } from "../layout/types";
import { railRule } from "../view/rails";
import { FACTORY, factoryKey } from "./knobs";

/** Room between neighbours. The held plan is tighter: belts keep to the aisles (factory/route). */
export const PLAN = { lineGap: 0.7, cellGap: 0.45 };

export function layoutFactory(input: LayoutInput): Placement {
  // The board placer the circuit uses on small maps (circuit/small.ts): docks down the left, trucks down the right.
  if (FACTORY.plan === "flow") return layoutSmall(input, PLAN.cellGap);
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

export type { Footprints } from "../layout/held";

const held = heldPlans();
const aspects = new WeakMap<World, { key: string; aspect: number }>();

/** Each container's outline when everything is open. Null unless the plan is held, and while it is being worked out. */
export function footprints(world: World, dress: Dress): Footprints | null {
  if (FACTORY.plan === "line") return null;
  // The flow plan lays boards out with the circuit's small-map placer, and miniatures wear the active theme's colours.
  const key = `${world.entities.size}|${world.revision}|${railRule()}|${themeId(world.theme)}|${factoryKey()}|${JSON.stringify(SMALL)}|${JSON.stringify(CHASSIS)}|${boardKey()}`;
  // The flow plan is guarded like the circuit: a hall that comes out a thin strip is laid out again squarer.
  const flowPlan = FACTORY.plan === "flow";
  const cached = aspects.get(world);
  if (flowPlan && cached?.key === key) setChosenAspect(world, cached.aspect);
  return held.footprints(world, key, () => {
    if (!flowPlan) return measureOpen(world, layoutFactory, dress);
    const { plan, aspect } = guardBand(world, (at) => measureOpen(world, (inp) => layoutSmall(inp, PLAN.cellGap, at), dress));
    aspects.set(world, { key, aspect });
    setChosenAspect(world, aspect);
    return plan;
  });
}

/** What stands inside a container when everything is open, relative to its centre. Empty until `footprints` ran. */
export const insideOf = held.insideOf;
