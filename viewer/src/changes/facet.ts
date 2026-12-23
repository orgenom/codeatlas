// The change on the map as a fact about each part, so it can colour the map, the legend
// explains it, and `change:affected` in Find keeps only those parts solid.
import type { World } from "../atlas/world";
import { facets, type Facet } from "../view/facets";
import { MARKS, changesOn, markOf } from "./model";

/** The facet's name, which is also its filter key. */
export const CHANGE = "change";

const change: Facet = {
  label: "Changes",
  kind: "category",
  meaning: "What a branch or a pull request changed, and the parts that use or test it.",
  empty: "No change is on the map. Pick one under Changes.",
  order: (value) => MARKS.findIndex(([name]) => name === value),
  quietGround: true,
  sourceLine: (world) => changesOn(world)?.title ?? null,
  value: (entity, world) => markOf(world, entity.id),
};
facets.register(CHANGE, change);

/** Give each mark its own colour. A facet's colours go by rank among the values there are, so the list must have no gaps. */
export function paint(world: World): void {
  const there = new Set([...world.entities.keys()].map((id) => markOf(world, id)));
  change.palette = MARKS.filter(([name]) => there.has(name)).map(([, token]) => token);
}
