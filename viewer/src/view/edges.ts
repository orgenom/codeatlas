// Edges at the current level of detail. Each relationship is written once, at
// the most precise level the explorer knew. Here it is lifted to the nearest
// visible ancestors of its two ends, then relationships that land on the same
// pair with the same kind are bundled into one drawable edge with a count.
// A relationship whose ends collapse onto one shape is hidden.
import type { World } from "../atlas/world";
import type { Look } from "../style/looks";
import { nearestVisible, type Visible } from "./visible";

export interface Bundle {
  key: string;
  a: string;
  b: string;
  kind: string;
  /** Indexes into `world.relationships`. */
  rels: number[];
  directed: boolean;
  look: Look;
}

export function bundleEdges(world: World, visible: Visible): Bundle[] {
  const bundles = new Map<string, Bundle>();
  for (const rel of world.relationships) {
    const a = nearestVisible(world, visible, rel.from);
    const b = nearestVisible(world, visible, rel.to);
    if (!a || !b || a === b) continue;
    // One end sits inside the other's open enclosure: nothing useful to draw.
    if (world.isAncestor(a, b) || world.isAncestor(b, a)) continue;
    const key = `${a}|${b}|${rel.raw.kind}`;
    const bundle = bundles.get(key);
    if (bundle) {
      bundle.rels.push(rel.index);
    } else {
      bundles.set(key, {
        key,
        a,
        b,
        kind: rel.raw.kind,
        rels: [rel.index],
        directed: rel.raw.directed ?? true,
        look: rel.look,
      });
    }
  }
  return [...bundles.values()];
}

/** How much thicker a bundle is drawn than a single relationship. */
export function bundleScale(count: number): number {
  return 1 + Math.log2(Math.max(1, count)) * 0.45;
}
