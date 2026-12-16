// The part every strategy shares: measure the tree bottom up, then place it
// top down. A strategy only supplies arrangements (how one container's
// children sit) and says whether things float or stand on a plate.
import { hash, mulberry32 } from "./random";
import {
  add,
  bounds,
  type Arrangement,
  type Item,
  type LayoutInput,
  type LayoutNode,
  type Placement,
  type Vec3,
} from "./types";

export interface EngineOptions {
  mode: "space" | "ground";
  arrangements: Record<string, Arrangement>;
  /**
   * Arrangements for names an atlas gave as its own hint (`layout.arrangement`), where they should be placed
   * differently from the computed archetype of the same name. Missing: `arrangements` serves both.
   */
  hinted?: Record<string, Arrangement>;
  /** Used when a container names no arrangement, or one this strategy lacks. */
  fallback: string;
  /** How the root entities sit relative to each other. */
  rootArrangement: string;
  gap: number;
}

const NO_BIAS = new Map<string, number>();

/** Thickness of the plate things stand on in ground mode. */
export const PLATE = 0.12;

interface Measured {
  node: LayoutNode;
  size: Vec3;
  children: Measured[];
  locals: Vec3[];
}

export function runLayout(input: LayoutInput, options: EngineOptions): Placement {
  const ground = options.mode === "ground";

  const arrange = (
    containerId: string,
    name: string | null,
    children: Measured[],
    rows?: number,
    hinted = false,
  ): Vec3[] => {
    const arrangement =
      (hinted && name ? options.hinted?.[name] : undefined) ??
      options.arrangements[name ?? options.fallback] ??
      options.arrangements[options.fallback]!;
    const items: Item[] = children.map((c) => ({
      id: c.node.id,
      size: c.size,
      importance: c.node.importance,
      mount: c.node.mount,
      name: c.node.name,
      band: c.node.band,
      side: c.node.side,
    }));
    const locals = arrangement(items, {
      links: input.affinities.get(containerId) ?? [],
      flows: input.flows?.get(containerId) ?? [],
      bias: input.bias ?? NO_BIAS,
      random: mulberry32(input.seed ^ hash(containerId)),
      gap: options.gap,
      rows,
      aspect: input.aspect,
    });
    let pinned = false;
    children.forEach((child, i) => {
      const pin = input.pinned.get(child.node.id);
      if (pin) {
        locals[i] = [...pin];
        pinned = true;
      }
      // On the ground a thing's height never floats it: its base sits on the plate.
      if (ground) locals[i] = [locals[i]![0], child.size[1] / 2, locals[i]![2]];
    });
    // Centre the children on the container, unless a person has pinned one.
    // Re-centring would move the pinned child away from where it was dropped.
    if (!pinned && children.length) {
      const [min, max] = bounds(children.map((c, i) => ({ center: locals[i]!, size: c.size })));
      const shift: Vec3 = [-(min[0] + max[0]) / 2, ground ? 0 : -(min[1] + max[1]) / 2, -(min[2] + max[2]) / 2];
      for (let i = 0; i < locals.length; i++) locals[i] = add(locals[i]!, shift);
    }
    return locals;
  };

  const measure = (node: LayoutNode): Measured => {
    if (!node.expanded || node.children.length === 0) {
      return { node, size: node.size, children: [], locals: [] };
    }
    const children = node.children.map(measure);
    const locals = arrange(node.id, node.arrangement, children, node.rows, node.hinted);
    const [min, max] = bounds(children.map((c, i) => ({ center: locals[i]!, size: c.size })));
    const pad = node.padding;
    // A symmetric box around the origin keeps the centre stable when children are pinned.
    // A container that holds its outline (`hold`) is never smaller across the ground than its closed shape.
    const half = (i: number) => Math.max(Math.abs(min[i]!), Math.abs(max[i]!)) + pad;
    const across = (i: number) => (node.hold ? Math.max(half(i), node.size[i]! / 2) : half(i));
    if (ground) {
      const plate = node.plate ?? PLATE;
      const height = max[1] + plate;
      const lift = -height / 2 + plate; // Children stand on top of the plate.
      for (let i = 0; i < locals.length; i++) locals[i] = add(locals[i]!, [0, lift, 0]);
      return { node, size: [across(0) * 2, height, across(2) * 2], children, locals };
    }
    return { node, size: [half(0) * 2, half(1) * 2, half(2) * 2], children, locals };
  };

  const placement: Placement = new Map();
  const place = (m: Measured, center: Vec3, local: Vec3, parent: string | null) => {
    placement.set(m.node.id, {
      id: m.node.id,
      parent,
      expanded: m.children.length > 0,
      center,
      size: m.size,
      local,
    });
    m.children.forEach((child, i) => place(child, add(center, m.locals[i]!), m.locals[i]!, m.node.id));
  };

  const roots = input.roots.map(measure);
  const rootLocals = arrange("", options.rootArrangement, roots);
  roots.forEach((root, i) => place(root, rootLocals[i]!, rootLocals[i]!, null));
  return placement;
}
