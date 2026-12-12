// Level of detail: which entities are on screen. Two independent controls feed
// it. `open` is the set of containers the reader has opened, and `tierCap` is
// the "show down to" control, which hides everything finer than a tier however
// deep a branch happens to be.
import type { World } from "../atlas/world";

export interface VisibleNode {
  id: string;
  /** Drawn as an open enclosure with its children inside, not as one shape. */
  expanded: boolean;
  parent: string | null;
  children: string[];
  depth: number;
}

export type Visible = Map<string, VisibleNode>;

function withinCap(world: World, id: string, tierCap: number | null): boolean {
  const tier = world.entities.get(id)?.tier;
  return tierCap == null || tier == null || tier <= tierCap;
}

export function computeVisible(world: World, open: ReadonlySet<string>, tierCap: number | null): Visible {
  const visible: Visible = new Map();
  const visit = (id: string, parent: string | null, depth: number) => {
    const node = world.entities.get(id)!;
    const children = open.has(id) ? node.children.filter((c) => withinCap(world, c, tierCap)) : [];
    visible.set(id, { id, expanded: children.length > 0, parent, children, depth });
    for (const child of children) visit(child, id, depth + 1);
  };
  for (const root of world.roots) if (withinCap(world, root, tierCap)) visit(root, null, 0);
  return visible;
}

/** The entity itself if it is on screen, otherwise its nearest ancestor that is. */
export function nearestVisible(world: World, visible: Visible, id: string): string | null {
  for (let at: string | null | undefined = id; at; at = world.entities.get(at)?.parent) {
    if (visible.has(at)) return at;
  }
  return null;
}

/**
 * What to open on first load: containers are opened breadth first, most
 * important first, until opening another would put more than `budget` shapes on
 * screen. A small atlas opens fully, a large one stops at a readable level.
 */
export function defaultOpen(world: World, budget = 40): Set<string> {
  const open = new Set<string>();
  let shown = world.roots.length;
  const importance = (id: string) => Number(world.entities.get(id)?.raw.layout?.importance ?? 0.5);
  let frontier = [...world.roots];
  while (frontier.length) {
    const next: string[] = [];
    for (const id of [...frontier].sort((a, b) => importance(b) - importance(a))) {
      const children = world.entities.get(id)?.children ?? [];
      if (!children.length) continue;
      // Opening replaces one shape with its children.
      if (shown - 1 + children.length > budget) continue;
      open.add(id);
      shown += children.length - 1;
      next.push(...children);
    }
    frontier = next;
  }
  return open;
}

/** Open every ancestor of an entity, so it becomes visible. */
export function reveal(world: World, open: ReadonlySet<string>, id: string): Set<string> {
  return new Set([...open, ...world.ancestors(id)]);
}

/** How many levels of containers the atlas has. 0 means nothing can be opened. */
export function levels(world: World): number {
  let deepest = 0;
  for (const node of world.entities.values()) {
    if (node.children.length) deepest = Math.max(deepest, world.ancestors(node.id).length + 1);
  }
  return deepest;
}

/**
 * Exploding the scene: every container down to `level` is opened, so level 0 is
 * the closed system, 1 shows what is inside the top containers, and so on.
 */
export function openToLevel(world: World, level: number): Set<string> {
  const open = new Set<string>();
  for (const node of world.entities.values()) {
    if (node.children.length && world.ancestors(node.id).length < level) open.add(node.id);
  }
  return open;
}

/** The level the scene is exploded to: the deepest level at which every container above it is open. */
export function openLevel(world: World, open: ReadonlySet<string>): number {
  const total = levels(world);
  for (let level = 1; level <= total; level++) {
    for (const node of world.entities.values()) {
      if (node.children.length && world.ancestors(node.id).length === level - 1 && !open.has(node.id)) return level - 1;
    }
  }
  return total;
}
