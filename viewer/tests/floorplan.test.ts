// The floorplan: a big board is budgeted from the top down, so its size does
// not depend on what is open, and the most linked-to things are rails.
import { describe, expect, it } from "vitest";
import { synthAtlas } from "../bench/synth";
import { loadAtlas } from "../src/atlas/load";
import { World } from "../src/atlas/world";
import "../src/circuit";
import { FLOORPLAN_FROM, PLAN, planOf } from "../src/circuit/floorplan";
import "../src/layout/strategies";
import { strategies, type Placement } from "../src/layout/types";
import { skins } from "../src/style/skins";
import { bundleEdges, detailEdges } from "../src/view/edges";
import { buildLayoutInput, treeOf } from "../src/view/layoutInput";
import { RAIL_MIN, railsOf } from "../src/view/rails";
import { computeVisible, levels, openToLevel } from "../src/view/visible";
import { ctx, tinyWorld } from "./helpers";

function synthWorld(modules: number, hub = 0): World {
  const atlas = synthAtlas(modules) as unknown as { entities: { id: string; kind: string }[]; relationships: Record<string, unknown>[] };
  // A hub: one module that `hub` others depend on, the way every driver includes module.h.
  const mods = atlas.entities.filter((e) => e.kind === "module");
  for (let i = 1; i <= hub; i++) atlas.relationships.push({ id: `hub${i}`, kind: "depends_on", from: mods[i]!.id, to: mods[0]!.id });
  const loaded = loadAtlas(atlas);
  const world = new World(ctx);
  world.addDoc(loaded.atlas!);
  return world;
}

function layoutAt(world: World, level: number): Placement {
  const skin = skins.get("circuit")!;
  const lookOf = (id: string) => skin.entity!(world.entities.get(id)!.look, world.entities.get(id)!, world);
  const visible = computeVisible(world, openToLevel(world, level), null);
  return strategies.get("circuit")!.layout(buildLayoutInput(world, visible, { seed: 7, pinned: new Map(), lookOf }));
}

describe("the floorplan", () => {
  it("leaves a small map to the line arrangement", () => {
    expect(planOf(treeOf(tinyWorld()))).toBeNull();
    expect(planOf(treeOf(synthWorld(FLOORPLAN_FROM - 500)))).toBeNull();
  });

  it("gives a big map one outline that does not depend on what is open", () => {
    const world = synthWorld(4000);
    const plan = planOf(treeOf(world))!;
    expect(plan).not.toBeNull();
    const deep = levels(world);
    const sizes = new Set<string>();
    const seen = new Map<string, string>();
    for (let level = 1; level <= deep; level++) {
      const placement = layoutAt(world, level);
      const top = [...placement.values()].find((p) => !p.parent)!;
      sizes.add(`${top.size[0].toFixed(2)}x${top.size[2].toFixed(2)}`);
      // Every container is where it was at the level before, open or closed.
      for (const p of placement.values()) {
        if (!world.entities.get(p.id)!.children.length) continue;
        const at = `${p.center[0].toFixed(2)},${p.center[2].toFixed(2)}`;
        if (seen.has(p.id)) expect(at, p.id).toBe(seen.get(p.id));
        seen.set(p.id, at);
      }
    }
    expect(sizes.size).toBe(1);
  });

  it("covers about the share of the board it was asked for, where the line arrangement covered a fraction of a percent", () => {
    const world = synthWorld(4000);
    const placement = layoutAt(world, 9);
    const top = [...placement.values()].find((p) => !p.parent)!;
    let chips = 0;
    for (const p of placement.values()) if (!p.expanded) chips += p.size[0] * p.size[2];
    const cover = chips / (top.size[0] * top.size[2]);
    expect(cover).toBeGreaterThan(PLAN.share * 0.6);
    expect(cover).toBeLessThan(PLAN.share * 1.6);
  });

  it("keeps every thing inside its container and keeps sibling zones apart", () => {
    const world = synthWorld(4000);
    const placement = layoutAt(world, 9);
    const kids = new Map<string, string[]>();
    for (const p of placement.values()) {
      if (!p.parent) continue;
      const q = placement.get(p.parent)!;
      expect(Math.abs(p.center[0] - q.center[0]) + p.size[0] / 2, p.id).toBeLessThanOrEqual(q.size[0] / 2 + 0.01);
      expect(Math.abs(p.center[2] - q.center[2]) + p.size[2] / 2, p.id).toBeLessThanOrEqual(q.size[2] / 2 + 0.01);
      if (p.expanded) kids.set(p.parent, [...(kids.get(p.parent) ?? []), p.id]);
    }
    for (const list of kids.values()) {
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const [a, b] = [placement.get(list[i]!)!, placement.get(list[j]!)!];
          const apart = Math.abs(a.center[0] - b.center[0]) >= (a.size[0] + b.size[0]) / 2 - 0.01 || Math.abs(a.center[2] - b.center[2]) >= (a.size[2] + b.size[2]) / 2 - 0.01;
          expect(apart, `${a.id} and ${b.id}`).toBe(true);
        }
      }
    }
  });

  it("draws a closed folder as a package that fills the folder's outline", () => {
    const world = synthWorld(4000);
    const plan = planOf(treeOf(world))!;
    const placement = layoutAt(world, 2);
    const closed = [...placement.values()].filter((p) => !p.expanded && world.entities.get(p.id)!.children.length);
    expect(closed.length).toBeGreaterThan(0);
    for (const p of closed) {
      const outline = plan.rect.get(p.id)!;
      expect(skins.get("circuit")!.entity!(world.entities.get(p.id)!.look, world.entities.get(p.id)!, world).shape).toBe("package");
      expect(p.size[0]).toBeGreaterThan(outline.w * 0.8);
      expect(p.size[0]).toBeLessThanOrEqual(outline.w);
      expect(p.size[2]).toBeLessThanOrEqual(outline.d);
    }
  });
});

describe("rails", () => {
  it("has none on a small map, or without something that many things link to", () => {
    expect(railsOf(tinyWorld()).size).toBe(0);
    expect(railsOf(synthWorld(3000)).size).toBe(0);
  });

  it("makes the thing everything links to a rail, drawn as one and not wired", () => {
    const world = synthWorld(3000, RAIL_MIN + 50);
    const rails = railsOf(world);
    expect(rails.size).toBe(1);
    const [id, users] = [...rails][0]!;
    expect(users).toBeGreaterThanOrEqual(RAIL_MIN);
    expect(skins.get("circuit")!.entity!(world.entities.get(id)!.look, world.entities.get(id)!, world).shape).toBe("rail");
    const visible = computeVisible(world, openToLevel(world, 9), null);
    const wires = bundleEdges(world, visible);
    expect(wires.some((b) => b.b === id)).toBe(false);
    // A thing that uses the rail gets that link back when it is picked.
    const user = world.relationships.find((r) => r.to === id)!.from;
    expect(detailEdges(world, visible, user, new Set(wires.map((b) => b.key))).some((b) => b.b === id)).toBe(true);
    // Picking the rail itself does not fan out hundreds of wires.
    expect(detailEdges(world, visible, id, new Set()).filter((b) => b.b === id).length).toBe(0);
  });
});
