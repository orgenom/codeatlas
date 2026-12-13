// Facts about how an atlas is put together (how deep a part sits, how many are inside it) are
// worked out once per world and kept (`World.keep`), where every press used to ask every part again.
// Pinned down here: the kept answers are the plain ones, and they are dropped when a document is merged in.
import { describe, expect, it } from "vitest";
import { loadAtlas } from "../src/atlas/load";
import type { Atlas } from "../src/atlas/types";
import { World } from "../src/atlas/world";
import { bundleEdges } from "../src/view/edges";
import { flowsOnBelts } from "../src/view/marks";
import { computeVisible, levels, openLevel, openToLevel } from "../src/view/visible";
import { ctx, readJson } from "./helpers";

const atlas = loadAtlas(readJson("examples/otel-demo/otel-demo.atlas.json")).atlas as Atlas;
const make = () => {
  const world = new World(ctx);
  world.addDoc(atlas);
  return world;
};

describe("facts kept per world", () => {
  it("depth and inside are the lengths of ancestors and descendants", () => {
    const world = make();
    for (const id of world.entities.keys()) {
      expect(world.depth(id)).toBe(world.ancestors(id).length);
      expect(world.inside(id)).toBe(world.descendants(id).length);
    }
    expect(world.depth("nobody")).toBe(0);
    expect(world.inside("nobody")).toBe(0);
  });

  it("works a fact out once, and again after a document is merged in", () => {
    const world = make();
    let made = 0;
    const ask = () => world.keep("probe", () => ++made);
    expect([ask(), ask()]).toEqual([1, 1]);
    const before = world.entities.size;
    const host = [...world.entities.values()].find((e) => !e.children.length)!;
    world.addDoc({ ...atlas, flows: [], groups: [] } as Atlas, { under: host.id });
    expect(world.entities.size).toBeGreaterThan(before);
    expect(ask()).toBe(2);
    // The merged parts are counted: the host now has the whole second document inside it.
    expect(world.inside(host.id)).toBe(world.descendants(host.id).length);
    expect(world.inside(host.id)).toBeGreaterThan(0);
    for (const id of world.descendants(host.id)) expect(world.depth(id)).toBe(world.ancestors(id).length);
  });

  it("the open level is the shallowest container still shut", () => {
    const world = make();
    const total = levels(world);
    // The rule as it was written before: level by level, every container above it open.
    const plain = (open: ReadonlySet<string>): number => {
      for (let level = 1; level <= total; level++) {
        for (const node of world.entities.values()) {
          if (node.children.length && world.ancestors(node.id).length === level - 1 && !open.has(node.id)) return level - 1;
        }
      }
      return total;
    };
    expect(total).toBeGreaterThan(1);
    for (let level = 0; level <= total; level++) {
      const open = openToLevel(world, level);
      expect(openLevel(world, open)).toBe(level);
      // With one container shut again, and with a deep one open by itself.
      for (const id of [...open].slice(0, 6)) {
        const less = new Set(open);
        less.delete(id);
        expect(openLevel(world, less)).toBe(plain(less));
      }
    }
    const deep = [...world.entities.values()].filter((e) => e.children.length && world.depth(e.id) > 0).map((e) => e.id);
    expect(openLevel(world, new Set(deep))).toBe(plain(new Set(deep)));
  });

  it("names the flows on each link as before", () => {
    const world = make();
    expect(world.flows.length).toBeGreaterThan(0);
    for (const level of [1, 2, 9]) {
      const visible = computeVisible(world, openToLevel(world, level), null);
      const bundles = bundleEdges(world, visible);
      // The rule as it was written before: every link of every bundle looked up.
      const byRel = new Map<number, string>();
      for (const b of bundles) for (const rel of b.rels) byRel.set(rel, b.key);
      const keys = new Set<string>();
      for (const flow of world.flows) for (const step of flow.steps) if (step.via != null && byRel.has(step.via)) keys.add(byRel.get(step.via)!);
      const got = flowsOnBelts(world, bundles, visible);
      expect(new Set(got.keys())).toEqual(keys);
      expect(keys.size).toBeGreaterThan(0);
    }
  });
});
