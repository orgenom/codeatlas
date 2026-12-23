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
import { PLATE, runLayout } from "../layout/engine";
import { layoutColumns } from "../layout/columns";
import { BOARD, boardKey } from "../view/board";
import { type Dress, type Footprints, heldPlans, measureOpen, themeId } from "../layout/held";
import { row } from "../layout/arrangements";
import { setChosenAspect, type LayoutInput, type Placement } from "../layout/types";
import { treeOf } from "../view/layoutInput";
import { railRule } from "../view/rails";
import { pcb, pcbOf } from "./arrange";
import { planOf } from "./floorplan";
import { CHASSIS } from "./chassis";
import { SMALL } from "./small";
import { VARIETY } from "./variety";

const BLOCK = pcbOf("block");
const BANDS = pcbOf("bands");
const STRIP = pcbOf("strip");
const GRID = pcbOf("grid");

/**
 * A small map on the circuit: in columns (layout/columns.ts), or, with `BOARD.place` at `flow` or parts that have
 * outgrown the columns, as `layoutSmall` places it. `aspect` is given while the map is measured.
 */
export function layoutBoard(input: LayoutInput, aspect?: number): Placement {
  if (BOARD.place === "columns") {
    const placed = layoutColumns(input, {
      gap: SMALL.gap,
      aspect: aspect ?? input.aspect ?? SMALL.aspect,
      key: `${JSON.stringify(SMALL)}|${JSON.stringify(VARIETY)}`,
      plate: PLATE,
      measuring: aspect != null,
    });
    if (placed) return placed;
  }
  return layoutSmall(input, SMALL.gap, aspect);
}

/** Boards and zones by the board arrangement, archetypes honoured from assemble. The factory's flow plan uses it too. */
export function layoutSmall(input: LayoutInput, gap = SMALL.gap, aspect?: number): Placement {
  const withAspect = aspect != null ? { ...input, aspect } : input;
  return runLayout(withAspect, {
    mode: "ground",
    arrangements: {
      grid: GRID,
      free: pcb,
      ring: BLOCK,
      pcb,
      flow: pcb,
      block: BLOCK,
      bands: BANDS,
      layers: BANDS,
      strip: STRIP,
      row,
    },
    // An atlas's own ring, grid or layers hint is placed as before round 22 unless `SMALL.hints` asks for the new placers.
    hinted: SMALL.hints === "flow" ? { grid: pcb, free: pcb, ring: pcb, layers: row } : undefined,
    fallback: "pcb",
    rootArrangement: "pcb",
    gap,
  });
}

export type { Footprints, Interiors } from "../layout/held";

const held = heldPlans();
const aspectCache = new WeakMap<World, { key: string; aspect: number }>();
const BAND_CANDIDATES = [1.3, 2.0, 1.0, 2.6] as const;

const ratioOf = (outline: readonly [number, number]): number =>
  outline[1] > 1e-6 ? outline[0] / outline[1] : 1;

/**
 * The outline every container of a small map has when everything is open, by entity id. Null on a big
 * map (the floorplan decides there), when `SMALL.hold` is off, and while it is being worked out.
 * `dress` is the skin's own way of drawing a thing: sizes are measured on the parts as drawn.
 */
export function footprints(world: World, dress: Dress): Footprints | null {
  if (!SMALL.hold) {
    setChosenAspect(world, undefined);
    return null;
  }
  // Every knob that changes a part's size or a board's placing is in the key, so a tuner page's change is measured
  // again; so is the theme, whose colours the miniatures under a closed lid are painted in.
  const key = `${world.entities.size}|${railRule()}|${themeId(world.theme)}|${JSON.stringify(SMALL)}|${JSON.stringify(VARIETY)}|${JSON.stringify(CHASSIS)}|${boardKey()}`;
  const cachedAspect = aspectCache.get(world);
  if (cachedAspect && cachedAspect.key === key) setChosenAspect(world, cachedAspect.aspect);
  return held.footprints(world, key, () => {
    if (planOf(treeOf(world))) return null;
    const { plan, aspect: best } = guardBand(world, (aspect) => measureOpen(world, (inp) => layoutBoard(inp, aspect), dress));
    aspectCache.set(world, { key, aspect: best });
    setChosenAspect(world, best);
    return plan;
  });
}

/**
 * Lay a small map out open at the aspect the atlas pins, or else at `SMALL.aspect`, and when its outline comes out
 * a thin strip or a tall tower (outside `SMALL.bandMin`..`SMALL.bandMax`) try `BAND_CANDIDATES` in turn and keep
 * the first that is in band. The circuit and the factory's flow plan both use it.
 */
export function guardBand<P extends { outline: readonly [number, number] }>(world: World, measure: (aspect: number) => P): { plan: P; aspect: number } {
  const pinnedAspect = world.docs[0]?.atlas.layout?.aspect;
  const baseAspect = pinnedAspect ?? SMALL.aspect;
  let best = baseAspect;
  let plan = measure(baseAspect);
  const inBand = (r: number) => r >= SMALL.bandMin && r <= SMALL.bandMax;
  if (pinnedAspect == null && SMALL.bandGuard && !inBand(ratioOf(plan.outline))) {
    for (const candidate of BAND_CANDIDATES) {
      const tried = measure(candidate);
      if (inBand(ratioOf(tried.outline))) {
        best = candidate;
        plan = tried;
        break;
      }
    }
  }
  return { plan, aspect: best };
}

/** The aspect chosen by the band guard for this world, or SMALL.aspect when unguarded/default. */
export function chosenAspect(world: World): number {
  return aspectCache.get(world)?.aspect ?? world.docs[0]?.atlas.layout?.aspect ?? SMALL.aspect;
}

/** What stands inside a container of a small map when everything is open. Empty until `footprints` has run for this world. */
export const interiorOf = held.insideOf;
