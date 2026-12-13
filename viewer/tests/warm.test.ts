// A zone opened by looking at it is composed in two halves, a frame apart (app.ts). Pinned down
// here: warming a state does the first half and keeps it, and composing afterwards gives the very
// frame composing alone would have given.
import { describe, expect, it } from "vitest";
import { synthAtlas } from "../bench/synth";
import { loadAtlas } from "../src/atlas/load";
import { World } from "../src/atlas/world";
import "../src/layout/strategies";
import { compose, warm, type LayoutCache } from "../src/view/compose";
import { initialState } from "../src/view/state";
import { levels, openToLevel } from "../src/view/visible";
import { ctx } from "./helpers";

describe("warming a state before composing it", () => {
  const loaded = loadAtlas(synthAtlas(300));
  const w = new World(ctx);
  w.addDoc(loaded.atlas!);
  const open = openToLevel(w, levels(w));
  const state = initialState({ strategy: "circuit", open });

  it("keeps the layout and the links, and gives no frame", () => {
    const cache: LayoutCache = { version: 0 };
    expect(warm(w, state, { seed: 1, pinned: new Map(), cache })).toBeUndefined();
    const kept = [...(cache.recent?.keys() ?? [])];
    expect(kept.some((k) => k.startsWith("layout|"))).toBe(true);
    expect(kept.some((k) => k.startsWith("bundles|"))).toBe(true);
    expect(cache.seen?.open).toBe(open);
  });

  it("leaves composing with nothing to lay out or bundle again, and the frame the same", () => {
    const cold = compose(w, state, { seed: 1, pinned: new Map(), cache: { version: 0 } });
    const cache: LayoutCache = { version: 0 };
    warm(w, state, { seed: 1, pinned: new Map(), cache });
    const layout = cache.layout;
    const bundles = [...cache.recent!].find(([k]) => k.startsWith("bundles|"))![1];
    const frame = compose(w, state, { seed: 1, pinned: new Map(), cache });
    expect(cache.layout).toBe(layout);
    expect([...cache.recent!].find(([k]) => k.startsWith("bundles|"))![1]).toBe(bundles);
    expect(frame.nodes.map((n) => [n.id, n.center, n.size])).toEqual(cold.nodes.map((n) => [n.id, n.center, n.size]));
    expect(frame.edges.map((e) => e.key)).toEqual(cold.edges.map((e) => e.key));
    expect(frame.bundles.map((b) => [b.key, b.rels])).toEqual(cold.bundles.map((b) => [b.key, b.rels]));
  });
});
