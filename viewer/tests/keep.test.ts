// compose keeps its latest results per kind (layouts, link bundles, routes), so stepping back to a
// level seen before does not work it out again. Pinned down here: each kind keeps its own latest
// ones, and info mode names a bounded number of things however many are on show.
import { describe, expect, it } from "vitest";
import { synthAtlas } from "../bench/synth";
import { loadAtlas } from "../src/atlas/load";
import { World } from "../src/atlas/world";
import "../src/layout/strategies";
import { compose, INFO_NAMES, type LayoutCache } from "../src/view/compose";
import { initialState } from "../src/view/state";
import { ctx } from "./helpers";

const world = new World(ctx);
world.addDoc(loadAtlas(synthAtlas(900)).atlas!);
const containers = [...world.entities.values()].filter((e) => e.children.length).map((e) => e.id);

describe("what compose keeps", () => {
  it("keeps the latest of each kind, and no more", () => {
    const cache: LayoutCache = { version: 0 };
    expect(containers.length).toBeGreaterThan(24);
    const states = Array.from({ length: 24 }, (_, i) => initialState({ strategy: "circuit", open: new Set(containers.slice(0, i + 1)) }));
    for (const state of states) compose(world, state, { seed: 1, pinned: new Map(), cache });
    const kinds = new Map<string, number>();
    for (const key of cache.recent!.keys()) kinds.set(key.slice(0, key.indexOf("|")), (kinds.get(key.slice(0, key.indexOf("|"))) ?? 0) + 1);
    expect(kinds.get("layout")).toBe(16);
    expect(kinds.get("bundles")).toBe(16);
    for (const n of kinds.values()) expect(n).toBeLessThanOrEqual(16);
    // The latest state is still there: composing it again lays nothing out.
    const layouts = [...cache.recent!].filter(([k]) => k.startsWith("layout|")).map(([, v]) => v);
    const again = compose(world, states[23]!, { seed: 1, pinned: new Map(), cache });
    expect(layouts).toContain(again.layout);
    // The first one was pushed out.
    const first = compose(world, states[0]!, { seed: 1, pinned: new Map(), cache });
    expect(layouts).not.toContain(first.layout);
  }, 15_000);

  it("names at most INFO_NAMES things in info mode", () => {
    const open = new Set(containers);
    const frame = compose(world, initialState({ strategy: "circuit", open, info: true }), { seed: 1, pinned: new Map(), cache: { version: 0 } });
    expect(frame.nodes.length).toBeGreaterThan(INFO_NAMES);
    expect(frame.nodes.filter((n) => n.label).length).toBe(INFO_NAMES);
    const few = compose(world, initialState({ strategy: "circuit", open: new Set(), info: true }), { seed: 1, pinned: new Map(), cache: { version: 0 } });
    expect(few.nodes.filter((n) => n.label).length).toBe(few.nodes.length);
  });
});
