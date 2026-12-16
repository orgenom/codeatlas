// Builds what a layout strategy needs from the world and what is visible.
import { isAside } from "./aside";
import type { World } from "../atlas/world";
import { getChosenAspect, type LayoutInput, type LayoutNode, type Tree, type Vec3 } from "../layout/types";
import { SMALL } from "../circuit/small";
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

/** Layer group index per entity id (direct member first, else majority of descendants). */
function bandsOf(world: World): Map<string, number> {
  const layers = [...world.groups.values()]
    .filter((g) => g.raw.kind === "layer")
    .sort((a, b) => (a.raw.order ?? 0) - (b.raw.order ?? 0) || a.id.localeCompare(b.id));
  const direct = new Map<string, number>();
  layers.forEach((g, idx) => {
    for (const m of g.members) if (!direct.has(m)) direct.set(m, idx);
  });
  if (!layers.length) return direct;
  const out = new Map<string, number>(direct);
  for (const entity of world.entities.values()) {
    if (out.has(entity.id) || !entity.children.length) continue;
    const counts = new Map<number, number>();
    for (const id of world.descendants(entity.id)) {
      const band = direct.get(id);
      if (band != null) counts.set(band, (counts.get(band) ?? 0) + 1);
    }
    let best: number | undefined;
    let bestCount = 0;
    for (const [band, count] of counts) {
      if (count > bestCount || (count === bestCount && (best == null || band < best))) {
        best = band;
        bestCount = count;
      }
    }
    if (best != null) out.set(entity.id, best);
  }
  return out;
}

const sides = new WeakMap<World, { size: number; value: Map<string, number> }>();

/**
 * Which side of its container each thing leans to, from -1 to 1 (`LayoutNode.side`): the share of
 * what it holds, itself included, that is an outside service, less the share that is a person or an
 * entry point. Calls leave a board on the right and work arrives on the left, so a board holding an
 * outside service leans right even when the service is one part of five.
 */
export function sidesOf(world: World): Map<string, number> {
  const cached = sides.get(world);
  if (cached && cached.size === world.entities.size) return cached.value;
  const own = (id: string): number => {
    const raw = world.entities.get(id)?.raw;
    if (!raw) return 0;
    if (raw.kind === "external_service") return 1;
    if (raw.kind === "actor" || raw.kind === "interface" || (raw.tags ?? []).includes("entry-point")) return -1;
    return 0;
  };
  const value = new Map<string, number>();
  for (const entity of world.entities.values()) {
    const ids = [entity.id, ...world.descendants(entity.id)];
    const sum = ids.reduce((acc, id) => acc + own(id), 0);
    if (sum) value.set(entity.id, sum / ids.length);
  }
  sides.set(world, { size: world.entities.size, value });
  return value;
}

export function buildLayoutInput(
  world: World,
  visible: Visible,
  options: { seed: number; pinned: Map<string, Vec3>; lookOf?: (id: string) => EntityLook },
): LayoutInput {
  const bands = bandsOf(world);
  const side = sidesOf(world);
  const node = (id: string): LayoutNode => {
    const entity = world.entities.get(id)!;
    const v = visible.get(id)!;
    const look = options.lookOf?.(id) ?? entity.look;
    const padding = look.expanded.params.padding;
    const plate = look.expanded.params.thickness;
    const mount = look.params.mount;
    const rawLayout = entity.raw.layout;
    const rawArch = rawLayout?.archetype;
    const arch =
      rawArch === "block" && entity.raw.kind === "repository" && !SMALL.blockAtRoots ? "flow" : rawArch;
    return {
      id,
      size: shapeSize(world, id, look),
      expanded: v.expanded,
      children: v.children.map(node),
      arrangement: rawLayout?.arrangement ?? arch ?? null,
      hinted: rawLayout?.arrangement ? true : undefined,
      importance: Number(rawLayout?.importance ?? 0.5),
      padding: typeof padding === "number" ? padding : 0.5,
      plate: typeof plate === "number" ? plate : undefined,
      mount: typeof mount === "string" ? mount : undefined,
      hold: look.params.hold === true ? true : undefined,
      name: entity.raw.name,
      band: bands.get(id),
      rows: rawLayout?.rows ?? undefined,
      side: side.get(id),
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
    aspect: world.docs[0]?.atlas.layout?.aspect ?? getChosenAspect(world) ?? undefined,
  };
}
