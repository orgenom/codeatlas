// Skins: a layout's own way of drawing things. The atlas says what a thing is
// and its style rules give it a shape, a colour and a size. A layout with an
// idiom of its own (a circuit board, say) names a skin, and the skin swaps
// each look for one in that idiom after everything else has been decided.
//
// A skin only maps looks to looks. It never reads the scene, so it can be
// tested without a browser, and a plugin adds one the same way core does.
import type { MiniItem } from "../shapes/mini";
import type { EntityNode, GroupNode, World } from "../atlas/world";
import { Registry } from "../registry";
import type { Bundle } from "../view/edges";
import type { EntityLook, Look } from "./looks";

export interface Skin {
  /** The look of an entity, closed (`look`) and open (`look.expanded`). */
  entity?(look: EntityLook, entity: EntityNode, world: World): EntityLook;
  /** The look of a drawn link: one or more relationships of one kind between two things. */
  edge?(look: Look, bundle: Bundle, world: World): Look;
  /** The look of a group drawn by a lens. */
  group?(look: Look, group: GroupNode, world: World): Look;
  /** What a closed container shows of its inside, where it stands from the container's middle: those are named close in (compose.ts `within`). */
  inside?(look: Look, entity: EntityNode, world: World): readonly MiniItem[];
}

export const skins = new Registry<Skin>("skin");
