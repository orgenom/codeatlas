// A huge map has more links than can be routed, marked and walked each frame.
// Past a budget they are merged upward, and what the reader picks gets its own
// links back. Pinned down here: the budget holds, no link is lost from the
// count, a small map is untouched, and a click does not reroute the map.
import { describe, expect, it } from "vitest";
import { synthAtlas } from "../bench/synth";
import { loadAtlas } from "../src/atlas/load";
import { World } from "../src/atlas/world";
import "../src/layout/strategies";
import { compose, type LayoutCache } from "../src/view/compose";
import { bundleEdges, detailEdges, withinBudget } from "../src/view/edges";
import { initialState } from "../src/view/state";
import { computeVisible, levels, openToLevel } from "../src/view/visible";
import { ctx } from "./helpers";

function world(modules: number): World {
  const loaded = loadAtlas(synthAtlas(modules));
  const w = new World(ctx);
  w.addDoc(loaded.atlas!);
  return w;
}

describe("the link budget", () => {
  const w = world(600);
  const open = openToLevel(w, levels(w));
  const visible = computeVisible(w, open, null);
  const fine = bundleEdges(w, visible);

  it("leaves a map that fits exactly as it was", () => {
    expect(withinBudget(w, visible, fine, fine.length)).toBe(fine);
  });

  it("merges upward until the links fit, and loses none from the count", () => {
    const budget = Math.floor(fine.length / 4);
    const merged = withinBudget(w, visible, fine, budget);
    expect(merged.length).toBeLessThanOrEqual(budget);
    expect(merged.length).toBeGreaterThan(0);
    expect(merged.some((b) => b.merged)).toBe(true);
    // Every end is still something on screen, and no link joins a thing to itself or to what holds it.
    for (const b of merged) {
      expect(visible.has(b.a) && visible.has(b.b)).toBe(true);
      expect(b.a).not.toBe(b.b);
      expect(w.isAncestor(b.a, b.b) || w.isAncestor(b.b, b.a)).toBe(false);
    }
    // A link is dropped only when both its ends fall inside one merged container.
    const kept = new Set(merged.flatMap((b) => b.rels));
    const all = new Set(fine.flatMap((b) => b.rels));
    expect(kept.size).toBeLessThanOrEqual(all.size);
    for (const rel of kept) expect(all.has(rel)).toBe(true);
    // Links that were not merged are the very same objects, so the scene sees nothing changed.
    const before = new Map(fine.map((b) => [b.key, b]));
    for (const b of merged) if (!b.merged) expect(b).toBe(before.get(b.key));
  });

  it("gives a picked thing its own links back", () => {
    const merged = withinBudget(w, visible, fine, Math.floor(fine.length / 4));
    const known = new Set(merged.map((b) => b.key));
    const lost = fine.find((b) => !known.has(b.key))!;
    const own = detailEdges(w, visible, lost.a, known);
    expect(own.some((b) => b.key === lost.key)).toBe(true);
    for (const b of own) {
      expect(b.a === lost.a || b.b === lost.a).toBe(true);
      expect(known.has(b.key)).toBe(false);
      expect(b.detail).toBe(true);
    }
  });
});

describe("a click on a map with merged links", () => {
  const w = world(4000);
  const cache: LayoutCache = { version: 0 };
  const open = openToLevel(w, levels(w));
  const at = (selection: string | null) =>
    compose(w, initialState({ open, selection: selection ? { type: "entity", id: selection } : null }), { seed: 1, pinned: new Map(), cache });
  const plain = at(null);

  it("draws no more links than the budget", () => {
    expect(plain.bundles.some((b) => b.merged)).toBe(true);
    expect(plain.edges.length).toBeLessThanOrEqual(2500);
  });

  it("adds the picked thing's links and keeps every other route", () => {
    const fine = bundleEdges(w, computeVisible(w, open, null));
    const known = new Set(plain.bundles.map((b) => b.key));
    const pick = fine.find((b) => !known.has(b.key))!.a;
    const focused = at(pick);
    const own = focused.edges.filter((e) => e.detail);
    expect(own.length).toBeGreaterThan(0);
    for (const e of own) expect(e.glass).toBe(false);
    const paths = new Map(plain.edges.map((e) => [e.key, e.path]));
    for (const e of focused.edges) if (!e.detail) expect(e.path).toBe(paths.get(e.key));
    expect(focused.trunks).toBe(plain.trunks);
  });
});
