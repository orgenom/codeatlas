// The outline keeps only the rows in view on the page (ui/outlineRows.ts). Pinned down here: the
// rows are the tree as it was drawn before, and the rows put on the page always cover what shows.
import { describe, expect, it } from "vitest";
import { World } from "../src/atlas/world";
import { OUTLINE_ALL, OUTLINE_ROW, OUTLINE_SPARE, outlineRows, outlineWindow } from "../src/ui/outlineRows";
import { levels, openToLevel } from "../src/view/visible";
import { atlas, ctx } from "./helpers";

const world = new World(ctx);
world.addDoc(atlas("examples/otel-demo/otel-demo.atlas.json"));

describe("the outline's rows", () => {
  it("are the roots alone when nothing is open", () => {
    expect(outlineRows(world, new Set())).toEqual(world.roots.map((id) => ({ id, depth: 0 })));
  });

  it("unfold what is open, parents before children, each at its depth", () => {
    for (let level = 1; level <= levels(world); level++) {
      const open = openToLevel(world, level);
      // The tree as nested lists drew it: a thing, then its children if it is open.
      const nested: { id: string; depth: number }[] = [];
      const item = (id: string): void => {
        nested.push({ id, depth: world.ancestors(id).length });
        if (open.has(id)) world.entities.get(id)!.children.forEach(item);
      };
      world.roots.forEach(item);
      expect(outlineRows(world, open)).toEqual(nested);
    }
    // Everything open: every entity has a row.
    expect(outlineRows(world, openToLevel(world, levels(world))).length).toBe(world.entities.size);
  });

  it("skips what is open under something shut", () => {
    const deep = [...world.entities.values()].find((e) => e.children.length && e.parent)!;
    expect(outlineRows(world, new Set([deep.id])).some((r) => world.ancestors(r.id).includes(deep.id))).toBe(false);
  });
});

describe("the rows put on the page", () => {
  it("are all of them on a small map", () => {
    expect(outlineWindow(OUTLINE_ALL, 5000, 800)).toEqual({ first: 0, end: OUTLINE_ALL });
    expect(outlineWindow(0, 0, 800)).toEqual({ first: 0, end: 0 });
  });

  it("cover what shows, with rows to spare, wherever a long outline is scrolled", () => {
    const count = 14_000;
    const tall = 800;
    for (const top of [0, 1, OUTLINE_ROW * 40 + 7, count * OUTLINE_ROW - tall, count * OUTLINE_ROW + 9000]) {
      const { first, end } = outlineWindow(count, top, tall);
      const from = Math.min(top, count * OUTLINE_ROW - tall);
      expect(first * OUTLINE_ROW).toBeLessThanOrEqual(from);
      expect(end * OUTLINE_ROW).toBeGreaterThanOrEqual(Math.min(count * OUTLINE_ROW, from + tall));
      expect(first).toBeGreaterThanOrEqual(0);
      expect(end).toBeLessThanOrEqual(count);
      expect(end - first).toBeLessThanOrEqual(Math.ceil(tall / OUTLINE_ROW) + 2 * OUTLINE_SPARE + 1);
    }
  });
});
