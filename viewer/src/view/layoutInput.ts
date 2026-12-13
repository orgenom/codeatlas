// Builds what a layout strategy needs from the world and what is visible.
import { isAside } from "./aside";
import type { World } from "../atlas/world";
import type { LayoutInput, LayoutNode, Tree, Vec3 } from "../layout/types";
import { shapes, type NodeShape } from "../shapes";
import { computeAffinities, computeFlows } from "./affinity";
import { railRule } from "./rails";
import type { EntityLook, Look } from "../style/looks";
import type { Visible } from "./visible";

type Links = { affinities: ReturnType<typeof computeAffinities>; flows: ReturnType<typeof computeFlows> };
const linkCache = new WeakMap<World, { size: number; rails: number; value: Links }>();

/** Affinities and flows depend only on the world, so they are worked out once per world. */
function links(world: World): Links {
  const cached = linkCache.get(world);
  if (cached && cached.size === world.entities.size && cached.rails === railRule()) return cached.value;
  const value = { affinities: computeAffinities(world), flows: computeFlows(world) };
  linkCache.set(world, { size: world.entities.size, rails: railRule(), value });
  return value;
}

const NONE: readonly never[] = [];
const trees = new WeakMap<World, Tree>();

/** The whole tree of a world, on screen or not. One object per world, so strategies can key a cache on it. */
export function treeOf(world: World): Tree {
  let tree = trees.get(world);
  if (!tree) {
    tree = {
      get roots() {
        return world.roots;
      },
      children: (id) => world.entities.get(id)?.children ?? NONE,
      near: (container) => links(world).affinities.get(container) ?? NONE,
      name: (id) => world.entities.get(id)?.raw.name ?? id,
      aside: (id) => isAside(world, id),
    };
    trees.set(world, tree);
  }
  return tree;
}

/** Size of an entity's own shape, from its builder. */
export function shapeSize(world: World, id: string, look: Look = world.entities.get(id)!.look): Vec3 {
  const shape = shapes.get(look.shape) as NodeShape | undefined;
  return shape?.category === "node" ? shape.bounds(look.params) : [1, 1, 1];
}

export function buildLayoutInput(
  world: World,
  visible: Visible,
  options: { seed: number; pinned: Map<string, Vec3>; lookOf?: (id: string) => EntityLook },
): LayoutInput {
  const node = (id: string): LayoutNode => {
    const entity = world.entities.get(id)!;
    const v = visible.get(id)!;
    const look = options.lookOf?.(id) ?? entity.look;
    const padding = look.expanded.params.padding;
    const plate = look.expanded.params.thickness;
    const mount = look.params.mount;
    return {
      id,
      size: shapeSize(world, id, look),
      expanded: v.expanded,
      children: v.children.map(node),
      arrangement: entity.raw.layout?.arrangement ?? null,
      importance: Number(entity.raw.layout?.importance ?? 0.5),
      padding: typeof padding === "number" ? padding : 0.5,
      plate: typeof plate === "number" ? plate : undefined,
      mount: typeof mount === "string" ? mount : undefined,
      hold: look.params.hold === true ? true : undefined,
    };
  };
  const { affinities, flows } = links(world);
  return {
    roots: world.roots.filter((id) => visible.has(id)).map(node),
    affinities,
    flows: flows.links,
    bias: flows.bias,
    seed: options.seed,
    tree: treeOf(world),
    pinned: options.pinned,
  };
}
