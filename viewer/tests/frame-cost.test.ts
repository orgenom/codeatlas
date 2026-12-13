// What keeps a big map quick, pinned down so it cannot quietly go: a click
// builds a new frame, and that frame must be made of the same looks and the
// same marks as the last one, so the scene has nothing to rebuild. And what is
// near the camera must be found from a grid, not by walking the whole map.
import { describe, expect, it } from "vitest";
import { synthAtlas } from "../bench/synth";
import { loadAtlas } from "../src/atlas/load";
import { World } from "../src/atlas/world";
import "../src/layout/strategies";
import { FloorGrid } from "../src/scene/floorGrid";
import { compose, type LayoutCache } from "../src/view/compose";
import { initialState } from "../src/view/state";
import { levels, openToLevel } from "../src/view/visible";
import { ctx } from "./helpers";

function world(modules: number): World {
  const loaded = loadAtlas(synthAtlas(modules));
  const w = new World(ctx);
  w.addDoc(loaded.atlas!);
  return w;
}

for (const strategy of ["circuit", "factory"]) {
  describe(`a click on the ${strategy} map`, () => {
    const w = world(300);
    const cache: LayoutCache = { version: 0 };
    const open = openToLevel(w, levels(w));
    const at = (selection: string | null) =>
      compose(w, initialState({ strategy, open, selection: selection ? { type: "entity", id: selection } : null }), { seed: 1, pinned: new Map(), cache });
    const plain = at(null);
    const first = plain.nodes[3]!.id;
    const focused = at(first);
    const other = at(plain.nodes[40]!.id);

    it("keeps every look the same object, so the scene sees at a glance that nothing changed", () => {
      const before = new Map(plain.nodes.map((n) => [n.id, n.look]));
      for (const node of [...focused.nodes, ...other.nodes]) expect(node.look).toBe(before.get(node.id));
      const links = new Map(plain.edges.map((e) => [e.key, e.look]));
      for (const edge of focused.edges) expect(edge.look).toBe(links.get(edge.key));
    });

    it("keeps the same routes and the same trunks", () => {
      const paths = new Map(plain.edges.map((e) => [e.key, e.path]));
      for (const edge of focused.edges) expect(edge.path).toBe(paths.get(edge.key));
      expect(focused.trunks).toBe(plain.trunks);
    });

    it("hands out the same marks again, with only their focus changed", () => {
      expect(focused.marks.length).toBe(other.marks.length);
      // This world has no notes or flows, so its only marks are a factory's doors. A board has none of those: a link
      // ends on a leg the trace draws (circuit/trace.ts).
      if (strategy === "circuit") return expect(focused.marks.length).toBe(0);
      expect(focused.marks.length).toBeGreaterThan(100);
      for (let i = 0; i < focused.marks.length; i++) expect(other.marks[i]).toBe(focused.marks[i]);
      // And the focus did change: with a selection, most marks belong to things out of focus.
      expect(other.marks.filter((m) => m.glass).length).toBeGreaterThan(other.marks.length / 2);
      expect(at(null).marks.every((m) => !m.glass)).toBe(true);
    });
  });
}

describe("the grid that finds what is near the camera", () => {
  it("offers everything within reach, and little else", () => {
    const grid = new FloorGrid<number>(48, 400);
    const things: { x: number; z: number; reach: number }[] = [];
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 20000; i++) {
      const thing = { x: random() * 4000 - 2000, z: random() * 4000 - 2000, reach: 20 + random() * 80 };
      things.push(thing);
      grid.add(i, thing.x, thing.z, thing.reach);
    }
    grid.add(20000, 1900, 1900, Infinity); // Something that shows from anywhere.
    const offered = new Set<number>();
    grid.near(100, -250, (i) => offered.add(i));
    things.forEach((thing, i) => {
      if (Math.hypot(thing.x - 100, thing.z + 250) < thing.reach) expect(offered.has(i)).toBe(true);
    });
    expect(offered.has(20000)).toBe(true);
    // A walk of the whole map would offer all 20,000.
    expect(offered.size).toBeLessThan(400);
  });
});
