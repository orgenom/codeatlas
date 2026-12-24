// A story as a filter: what it touches, and the map's filter while it is open.
import type { World } from "../../atlas/world";
import type { Api } from "../../ui/api";
import { facets } from "../../view/facets";
import type { ViewState } from "../../view/state";
import { reachOrder, storiesOf } from "../model";

// One facet per story: the order in which the story first reaches each thing.
// It is what keeps the story's footprint solid while the rest turns to glass,
// and it is on offer under Colour like any other fact.
const facetWorlds = new WeakMap<World, Map<number, Map<string, number>>>();

export function storyFacet(index: number): string {
  const name = `story${index + 1}`;
  if (!facets.has(name)) {
    facets.register(name, {
      label: `Story ${index + 1}: order reached`,
      kind: "number",
      meaning: "When this story first gets here. 1 is where it begins.",
      value: (entity, world) => {
        let perWorld = facetWorlds.get(world);
        if (!perWorld) facetWorlds.set(world, (perWorld = new Map()));
        let order = perWorld.get(index);
        if (!order) {
          const story = storiesOf(world)[index];
          perWorld.set(index, (order = story ? reachOrder(world, story) : new Map()));
        }
        return order.get(entity.id) ?? null;
      },
    });
  }
  return name;
}

/** While a story is open the map's filter is the story's: it keeps what the story touches solid. The reader's own comes back after. */
export class LentFilter {
  /** What the filter was before a story took it over, and what the story set it to. */
  private lent: { filter: string; mine: string } | null = null;

  constructor(
    private readonly api: Api,
    private readonly write: (patch: Partial<ViewState>) => void,
  ) {}

  /** `index`: which of the atlas's stories. */
  take(index: number): void {
    const mine = `${storyFacet(index)}>=1`;
    if (this.lent?.mine === mine) return;
    this.lent = { filter: this.lent?.filter ?? this.api.store.state.filter, mine };
    this.write({ filter: mine });
  }

  giveBack(): void {
    if (!this.lent) return;
    const { filter, mine } = this.lent;
    this.lent = null;
    // Changed by hand meanwhile: that stands.
    this.write(this.api.store.state.filter === mine ? { filter } : {});
  }
}
