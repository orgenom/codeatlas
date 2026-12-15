// Which siblings should sit close together. Layout strategies use this to pull
// related things near each other. Three things create an affinity: a
// relationship between two things (or between anything inside them), a shared
// group, and an explicit `near` hint.
import type { World } from "../atlas/world";
import type { Affinity, Directed } from "../layout/types";
import { railsOf } from "./rails";

/**
 * Affinities between the children of every container, keyed by container id
 * ("" for the roots). It is computed over the whole world, not just what is
 * visible, so opening a container does not reshuffle its surroundings.
 */
export function computeAffinities(world: World): Map<string, Affinity[]> {
  const weights = new Map<string, Map<string, number>>();
  const bump = (container: string, a: string, b: string, weight: number) => {
    if (a === b) return;
    const key = a < b ? `${a}\n${b}` : `${b}\n${a}`;
    if (!weights.has(container)) weights.set(container, new Map());
    const map = weights.get(container)!;
    map.set(key, (map.get(key) ?? 0) + weight);
  };

  // The path from the root down to an entity, inclusive.
  const paths = new Map<string, string[]>();
  const pathOf = (id: string) => {
    let path = paths.get(id);
    if (!path) {
      path = [...world.ancestors(id).reverse(), id];
      paths.set(id, path);
    }
    return path;
  };
  // Two entities meet under their lowest common container, as the pair of
  // siblings there that contain them.
  const link = (x: string, y: string, weight: number) => {
    const [px, py] = [pathOf(x), pathOf(y)];
    let i = 0;
    while (i < px.length && i < py.length && px[i] === py[i]) i++;
    if (i >= px.length || i >= py.length) return; // One contains the other.
    bump(i === 0 ? "" : px[i - 1]!, px[i]!, py[i]!, weight);
  };

  // A link to a rail (view/rails.ts) says nothing about closeness: everything has one.
  const rails = railsOf(world);
  for (const rel of world.relationships) if (!rails.has(rel.to)) link(rel.from, rel.to, 1);
  for (const entity of world.entities.values()) {
    for (const near of entity.raw.layout?.near ?? []) {
      const target = world.docs[entity.doc]!.prefix + near;
      if (world.entities.has(target)) link(entity.id, target, 2);
    }
  }
  for (const group of world.groups.values()) {
    const members = group.members.slice(0, 12); // Large groups say little about closeness.
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) link(members[i]!, members[j]!, 0.4);
    }
  }

  const out = new Map<string, Affinity[]>();
  for (const [container, map] of weights) {
    out.set(
      container,
      [...map].sort(([a], [b]) => a.localeCompare(b)).map(([key, weight]) => {
        const [a, b] = key.split("\n") as [string, string];
        return { a, b, weight };
      }),
    );
  }
  return out;
}

export interface Flows {
  /** Direction of work between the children of each container, keyed by container id ("" for the roots). */
  links: Map<string, Directed[]>;
  /** Below zero: takes work in from outside its container. Above zero: hands work out. */
  bias: Map<string, number>;
}

/**
 * Which way work passes between siblings. A directed relationship passes work
 * from its `from` to its `to`. A flow passes it from each step to the next,
 * and counts for more, because a flow is the explorer saying "this is the
 * order things happen in". Like affinities, each link is lifted to the pair of
 * siblings under the lowest common container.
 */
export function computeFlows(world: World): Flows {
  const weights = new Map<string, Map<string, number>>();
  const bias = new Map<string, number>();
  const paths = new Map<string, string[]>();
  const pathOf = (id: string) => {
    let path = paths.get(id);
    if (!path) {
      path = [...world.ancestors(id).reverse(), id];
      paths.set(id, path);
    }
    return path;
  };
  const link = (x: string, y: string, weight: number) => {
    if (!world.entities.has(x) || !world.entities.has(y)) return;
    const [px, py] = [pathOf(x), pathOf(y)];
    let i = 0;
    while (i < px.length && i < py.length && px[i] === py[i]) i++;
    if (i >= px.length || i >= py.length) return;
    const container = i === 0 ? "" : px[i - 1]!;
    if (!weights.has(container)) weights.set(container, new Map());
    const map = weights.get(container)!;
    const key = `${px[i]}\n${py[i]}`;
    map.set(key, (map.get(key) ?? 0) + weight);
    // Everything deeper on the sending side hands work out of its container,
    // and everything deeper on the receiving side takes work in.
    for (let k = i + 1; k < px.length; k++) bias.set(px[k]!, (bias.get(px[k]!) ?? 0) + weight);
    for (let k = i + 1; k < py.length; k++) bias.set(py[k]!, (bias.get(py[k]!) ?? 0) - weight);
  };

  const rails = railsOf(world);
  for (const rel of world.relationships) {
    if ((rel.raw.directed ?? true) && !rails.has(rel.to)) link(rel.from, rel.to, 1);
  }
  for (const flow of world.flows) {
    for (let i = 1; i < flow.steps.length; i++) link(flow.steps[i - 1]!.at, flow.steps[i]!.at, 2);
  }

  const links = new Map<string, Directed[]>();
  for (const [container, map] of weights) {
    links.set(
      container,
      [...map].sort(([a], [b]) => a.localeCompare(b)).map(([key, weight]) => {
        const [from, to] = key.split("\n") as [string, string];
        return { from, to, weight };
      }),
    );
  }
  return { links, bias };
}
