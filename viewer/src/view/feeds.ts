// Look feeds: data that changes while the map is open (live traffic, say)
// set the params of the shapes that are already drawn. A drum's tank takes its
// fill level, a port light its call rate. A feed runs after the atlas's style
// rules, the facets and the layout's skin, once per entity per frame.
//
// A feed must change a param only when its number really moves (round it), as
// the scene rebuilds a shape whenever its params differ from the last frame.
import type { EntityNode, World } from "../atlas/world";
import { Registry } from "../registry";
import type { EntityLook } from "../style/looks";
import type { ViewState } from "./state";

export type LookFeed = (look: EntityLook, entity: EntityNode, world: World, state: ViewState) => EntityLook;

export const lookFeeds = new Registry<LookFeed>("look feed");

export function feed(look: EntityLook, entity: EntityNode, world: World, state: ViewState): EntityLook {
  for (const [, f] of lookFeeds.entries()) look = f(look, entity, world, state);
  return look;
}
