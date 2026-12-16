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

/** Whether a reader looks for this first: where work enters, where data lives, what is outside, who uses it. */
export function isSalient(world: World, id: string): boolean {
  const raw = world.entities.get(id)?.raw;
  if (!raw) return false;
  return raw.kind === "datastore" || raw.kind === "external_service" || raw.kind === "actor" || (raw.tags ?? []).includes("entry-point");
}

/** The containers with something salient somewhere inside them (not counting themselves). */
export function holdingSalient(world: World): Set<string> {
  return world.keep("holding-salient", () => {
    const out = new Set<string>();
    for (const node of world.entities.values()) {
      if (!isSalient(world, node.id)) continue;
      for (const above of world.ancestors(node.id)) out.add(above);
    }
    return out;
  });
}

/**
 * What to open on first load: containers are opened breadth first, most
 * important first, until opening another would put more than `budget` shapes on
 * screen. A small atlas opens fully, a large one stops at a readable level.
 * With `salientFirst`, a first pass opens only containers that hide an entry point,
 * a datastore, an outside service or a person, so the first view shows them; the
 * usual pass then spends what is left of the budget.
 */
export function defaultOpen(world: World, budget = 40, salientFirst = false): Set<string> {
  const open = new Set<string>();
  let shown = world.roots.length;
  const importance = (id: string) => Number(world.entities.get(id)?.raw.layout?.importance ?? 0.5);
  const pass = (accept: (id: string) => boolean) => {
    let frontier = [...world.roots];
    while (frontier.length) {
      const next: string[] = [];
      for (const id of [...frontier].sort((a, b) => importance(b) - importance(a))) {
        const children = world.entities.get(id)?.children ?? [];
        if (!children.length) continue;
        if (open.has(id)) {
          next.push(...children);
          continue;
        }
        if (!accept(id)) continue;
        // Opening replaces one shape with its children.
        if (shown - 1 + children.length > budget) continue;
        open.add(id);
        shown += children.length - 1;
        next.push(...children);
      }
      frontier = next;
    }
  };
  if (salientFirst) {
    const holding = holdingSalient(world);
    pass((id) => holding.has(id));
  }
  pass(() => true);
  return open;
}

/** Open every ancestor of an entity, so it becomes visible. */
export function reveal(world: World, open: ReadonlySet<string>, id: string): Set<string> {
  return new Set([...open, ...world.ancestors(id)]);
}

/** How many levels of containers the atlas has. 0 means nothing can be opened. */
export function levels(world: World): number {
  return world.keep("levels", () => {
    let deepest = 0;
    for (const node of world.entities.values()) {
      if (node.children.length) deepest = Math.max(deepest, world.depth(node.id) + 1);
    }
    return deepest;
  });
}

const named = new WeakMap<World, { label: string; count: number }[]>();

/**
 * What each explode level shows, for the depth switch: "Areas 4 · Parts 24 · Inside 59" (UI study, round 13).
 * A level is named by the kind most of its things are, when one kind is at least half of them.
 */
export function levelNames(world: World): { label: string; count: number }[] {
  const known = named.get(world);
  if (known) return known;
  const total = levels(world);
  const depth = new Map<string, number>();
  for (const node of world.entities.values()) depth.set(node.id, world.depth(node.id));
  const out: { label: string; count: number }[] = [];
  for (let level = 0; level <= total; level++) {
    const kinds = new Map<string, number>();
    let count = 0;
    for (const node of world.entities.values()) {
      const d = depth.get(node.id)!;
      if (d === level || (d < level && !node.children.length)) count++;
      if (d === level) kinds.set(node.raw.kind, (kinds.get(node.raw.kind) ?? 0) + 1);
    }
    const atDepth = [...kinds.values()].reduce((a, b) => a + b, 0);
    const [[kind, n] = ["", 0], [, second] = ["", 0]] = [...kinds].sort((a, b) => b[1] - a[1]);
    const label = !kind
      ? level === 0 ? "Top" : level === total ? "Inside" : `Level ${level}`
      : n * 2 >= atDepth
        ? plural(kind)
        : // No kind is half the level, but one leads (a private map's second level: 21 packages among actors, stores and services):
          // name it by that one rather than by a number, which tells the reader nothing.
          n > second && n * 4 >= atDepth
          ? `${plural(kind)} & more`
          : level === 0 ? "Top" : level === total ? "Inside" : `Level ${level}`;
    // Packages inside packages: the second level of the same kind says where it is, so two buttons never share a name.
    const seen = out.some((o) => o.label === label);
    out.push({ label: seen ? `Inside ${label.toLowerCase()}` : label, count });
  }
  named.set(world, out);
  return out;
}

function plural(kind: string): string {
  const word = kind.replace(/[_-]/g, " ");
  const many = /(s|x|ch|sh)$/.test(word) ? `${word}es` : /[^aeiou]y$/.test(word) ? `${word.slice(0, -1)}ies` : `${word}s`;
  return many[0]!.toUpperCase() + many.slice(1);
}

/**
 * Exploding the scene: every container down to `level` is opened, so level 0 is
 * the closed system, 1 shows what is inside the top containers, and so on.
 */
export function openToLevel(world: World, level: number): Set<string> {
  const open = new Set<string>();
  for (const node of world.entities.values()) {
    if (node.children.length && world.depth(node.id) < level) open.add(node.id);
  }
  return open;
}

/** The level the scene is exploded to: the deepest level at which every container above it is open. */
export function openLevel(world: World, open: ReadonlySet<string>): number {
  // The shallowest container still shut says it: every level above it is open.
  let level = levels(world);
  for (const node of world.entities.values()) {
    if (node.children.length && !open.has(node.id)) level = Math.min(level, world.depth(node.id));
  }
  return level;
}
