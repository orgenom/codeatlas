// The layout contract. Every strategy takes the same input and returns the
// same thing: a 3D box for each visible entity. Nothing after this stage knows
// which strategy ran, which is what makes layout a setting.
import { Registry } from "../registry";

export type Vec3 = [x: number, y: number, z: number];

export interface LayoutNode {
  id: string;
  /** Size of the entity's own shape. Used as is when the entity is not expanded. */
  size: Vec3;
  expanded: boolean;
  children: LayoutNode[];
  /** The atlas's `layout.arrangement` hint for this entity's children, or else its computed `layout.archetype`. */
  arrangement: string | null;
  /** `arrangement` is the atlas's own hint (`layout.arrangement`), not a computed archetype. See `EngineOptions.hinted`. */
  hinted?: boolean;
  importance: number;
  /** Space between an open enclosure's wall and its children. */
  padding: number;
  /** Thickness of the plate this entity's children stand on when it is open. Default: the engine's. */
  plate?: number;
  /** When the entity is open, it is never smaller than `size` across the ground, so a part hidden inside does not shrink it. */
  hold?: boolean;
  /** Where the entity wants to sit in its container, for arrangements that know the word. See `Item.mount`. */
  mount?: string;
  /** Display name, used by catalog grids that sort by name. */
  name?: string;
  /** Ordered layer band index when declared via `layer` groups. */
  band?: number;
  /** Pinned row count for wrapped flow or strip containers. */
  rows?: number;
  /** Which side of its container it leans to: below zero left (people, entry points), above zero right (outside services). See `Item.side`. */
  side?: number;
}

/** Two siblings that should sit close: they talk, share a group, or name each other in `near`. */
export interface Affinity {
  a: string;
  b: string;
  weight: number;
}

/** Work passes from one sibling to another: a relationship's direction, or the order of a flow's steps. */
export interface Directed {
  from: string;
  to: string;
  weight: number;
}

/**
 * The whole tree, including what is closed or hidden. A strategy that budgets
 * space needs it: how much room a closed folder gets must not depend on
 * whether it happens to be open. One object per world, so it can key a cache.
 */
export interface Tree {
  roots: readonly string[];
  /** Everything directly inside a thing, on screen or not. */
  children(id: string): readonly string[];
  /** Affinities between the children of a container ("" for the roots). */
  near(container: string): readonly Affinity[];
  /** A thing's name, for strategies that line up things of the same name. */
  name(id: string): string;
  /** Whether a thing stands beside the product (tools, tests, samples, docs), for strategies that set those apart. */
  aside?(id: string): boolean;
}

export interface LayoutInput {
  roots: LayoutNode[];
  /** Affinities between the children of each container, keyed by container id ("" for the roots). */
  affinities: Map<string, Affinity[]>;
  /** Which way work passes between the children of each container, keyed the same way. */
  flows?: Map<string, Directed[]>;
  /**
   * Where an entity sits in its container's line when nothing inside the
   * container says: below zero it takes work in from outside, above zero it
   * hands work out.
   */
  bias?: Map<string, number>;
  seed: number;
  /** The whole tree, for strategies that budget space. See `Tree`. */
  tree?: Tree;
  /** Positions a person dragged, relative to the parent's centre. They win over the strategy. */
  pinned: Map<string, Vec3>;
  /** Target board width-over-depth aspect from atlas layout or band guard. */
  aspect?: number;
}

export interface Placed {
  id: string;
  parent: string | null;
  expanded: boolean;
  /** Centre in world space. */
  center: Vec3;
  /** Full extent of the box around the entity, or around its enclosure when expanded. */
  size: Vec3;
  /** Centre relative to the parent's centre. This is what the sidecar stores. */
  local: Vec3;
}

export type Placement = Map<string, Placed>;

export interface Item {
  id: string;
  size: Vec3;
  importance: number;
  /**
   * A place in the container the look asks for, such as `in` (the edge work
   * arrives at). Only arrangements that know the word act on it.
   */
  mount?: string;
  /** Display name for name-ordered grids. */
  name?: string;
  /** Ordered layer band index when declared via `layer` groups. */
  band?: number;
  /**
   * Which side of the container it leans to, from -1 to 1: below zero the
   * left, where work arrives (it holds people or entry points), above zero
   * the right, where calls leave (it holds outside services).
   */
  side?: number;
}

export interface ArrangeContext {
  links: Affinity[];
  /** Direction of work between the items. Empty when the strategy does not ask for it. */
  flows: Directed[];
  /** Entry or exit leaning per item id. See `LayoutInput.bias`. */
  bias: Map<string, number>;
  /** Deterministic random numbers in [0, 1), seeded per container. */
  random: () => number;
  gap: number;
  /** Pinned row count if supplied by the container's layout hints. */
  rows?: number;
  /** Target width-over-depth aspect if supplied by atlas layout or band guard. */
  aspect?: number;
}

const chosenAspects = new WeakMap<object, number>();
export const getChosenAspect = (world: object): number | undefined => chosenAspects.get(world);
export const setChosenAspect = (world: object, aspect: number | undefined): void => {
  if (aspect == null) chosenAspects.delete(world);
  else chosenAspects.set(world, aspect);
};

/** Places the children of one container. Returns one centre per item, in the same order. */
export type Arrangement = (items: Item[], ctx: ArrangeContext) => Vec3[];

/**
 * Arrangements by name, for a strategy to pick up: the built-ins (cloud, grid, ring, row, rows, stack, the
 * factory's line, the circuit's pcb) and any a plugin adds. A strategy still says which it uses for which
 * container (`runLayout`'s `arrangements`); this is where it finds them.
 */
export const arrangements = new Registry<Arrangement>("arrangement");

export interface Strategy {
  label: string;
  description: string;
  /** `space` floats freely. `ground` stands things on plates. Enclosure builders read this. */
  mode: "space" | "ground";
  /** A good direction to look from, for the first camera position. */
  viewFrom: Vec3;
  /** How links are drawn between things. A name in the router registry. Default `direct`. */
  routing?: string;
  /**
   * Numbers the router takes over its own (layout/grid.ts `GridRules`: turn, shared, bundle, foreign...).
   * Read each time routes are worked out, so a layout can change them.
   */
  routeRules?: Record<string, number>;
  /** Draw a floor grid under the scene. Only meaningful in `ground` mode. */
  floor?: boolean;
  /**
   * Redraw the atlas in this layout's own idiom: a name in the skin registry
   * (style/skins.ts). A skin swaps shapes after the atlas's style rules have
   * run, so colour, size and emphasis still come from the atlas.
   */
  skin?: string;
  /**
   * On a small map, a thing this many others link to becomes a rail: its links
   * are not drawn as wires (view/rails.ts). Left out, small maps have no rails.
   */
  smallRails?: number;
  /** Draw a lone root's enclosure too. Without it a single root is left out, as it only frames the scene. */
  frameRoot?: boolean;
  /**
   * A last look at the frame once everything is placed and routed, for a layout that draws something to
   * suit what ended up where (a board cut round what it carries). It may give a thing new params; it
   * moves nothing. `routed` is false while routes are still being worked out.
   */
  fit?(frame: Fitting): void;
  layout(input: LayoutInput): Placement;
}

/** What `Strategy.fit` sees: each drawn thing's box and look, and each link's route. */
export interface Fitting {
  /** A strategy may also name more of them (`label`), or read whether a thing is see-through and how it looks. */
  nodes: { id: string; center: Vec3; size: Vec3; label?: boolean; glass?: boolean; look?: { params: Record<string, string | number | boolean> } }[];
  enclosures: { id: string; type: string; center: Vec3; size: Vec3; look: { shape: string; requested: string | null; params: Record<string, string | number | boolean> } }[];
  edges: { path: Vec3[] | null }[];
  routed: boolean;
}

export const strategies = new Registry<Strategy>("layout strategy");

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

/** Smallest box around a set of boxes, as [min, max]. */
export function bounds(boxes: { center: Vec3; size: Vec3 }[]): [Vec3, Vec3] {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const box of boxes) {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i]!, box.center[i]! - box.size[i]! / 2);
      max[i] = Math.max(max[i]!, box.center[i]! + box.size[i]! / 2);
    }
  }
  return boxes.length ? [min, max] : [[0, 0, 0], [0, 0, 0]];
}
