// Bundling runs over every link each time a zone opens, so it is written for speed. Pinned down
// here: it gives exactly what the plain way of writing it gives, in the same order.
import { describe, expect, it } from "vitest";
import { synthAtlas } from "../bench/synth";
import { loadAtlas } from "../src/atlas/load";
import { World } from "../src/atlas/world";
import "../src/layout/strategies";
import { throughDoor } from "../src/view/doors";
import { bundleEdges, type Bundle } from "../src/view/edges";
import { railsOf } from "../src/view/rails";
import { computeVisible, levels, nearestVisible, openToLevel, type Visible } from "../src/view/visible";
import { ctx } from "./helpers";

/** One link at a time, nothing remembered: the rule as it reads. */
function plain(world: World, visible: Visible): Bundle[] {
  const bundles = new Map<string, Bundle>();
  const rails = railsOf(world);
  for (const rel of world.relationships) {
    if (rails.has(rel.to)) continue;
    let a = nearestVisible(world, visible, rel.from);
    let b = nearestVisible(world, visible, rel.to);
    if (!a || !b || a === b) continue;
    if (world.isAncestor(a, b) || world.isAncestor(b, a)) continue;
    if (a === rel.from) a = throughDoor(world, visible, a, "out");
    if (b === rel.to) b = throughDoor(world, visible, b, "in");
    const key = `${a}|${b}|${rel.raw.kind}`;
    const bundle = bundles.get(key);
    if (bundle) bundle.rels.push(rel.index);
    else bundles.set(key, { key, a, b, kind: rel.raw.kind, rels: [rel.index], directed: rel.raw.directed ?? true, look: rel.look });
  }
  return [...bundles.values()];
}

describe("bundling links", () => {
  const loaded = loadAtlas(synthAtlas(900));
  const w = new World(ctx);
  w.addDoc(loaded.atlas!);

  it("matches the plain rule at every explode level", () => {
    for (let level = 0; level <= levels(w); level++) {
      const visible = computeVisible(w, openToLevel(w, level), null);
      expect(bundleEdges(w, visible)).toEqual(plain(w, visible));
    }
  });

  it("matches the plain rule with a scattered set of zones open", () => {
    const containers = [...w.entities.values()].filter((e) => e.children.length).map((e) => e.id);
    for (const step of [2, 3, 5]) {
      const open = new Set(containers.filter((_, i) => i % step === 0));
      const visible = computeVisible(w, open, null);
      const fast = bundleEdges(w, visible);
      expect(fast).toEqual(plain(w, visible));
      expect(fast.length).toBeGreaterThan(0);
    }
  });
});
