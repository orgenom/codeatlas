// The per-thing counts (notes, links in and out, flows) are worked out in one
// pass. This checks them against the plain definition: a container counts
// what is inside it, a link counts where exactly one end is inside.
import { describe, expect, it } from "vitest";
import { synthAtlas } from "../bench/synth";
import { loadAtlas } from "../src/atlas/load";
import { World } from "../src/atlas/world";
import { counts } from "../src/view/facets";
import { ctx, tinyWorld } from "./helpers";

function plain(world: World) {
  const out = new Map<string, { notes: number; evidence: number; fanIn: number; fanOut: number; flows: number; byAspect: [string, number][] }>();
  for (const entity of world.entities.values()) {
    const inside = new Set([entity.id, ...world.descendants(entity.id)]);
    const c = { notes: 0, evidence: 0, fanIn: 0, fanOut: 0, flows: 0, byAspect: new Map<string, number>() };
    for (const id of inside) {
      const raw = world.entities.get(id)!.raw;
      for (const note of raw.notes ?? []) {
        c.notes++;
        c.byAspect.set(note.aspect, (c.byAspect.get(note.aspect) ?? 0) + 1);
        c.evidence += note.evidence?.length ?? 0;
      }
      c.evidence += raw.source?.length ?? 0;
    }
    for (const rel of world.relationships) {
      const [from, to] = [inside.has(rel.from), inside.has(rel.to)];
      if (from && !to) c.fanOut++;
      if (to && !from) c.fanIn++;
    }
    c.flows = world.flows.filter((f) => f.steps.some((s) => inside.has(s.at))).length;
    out.set(entity.id, { ...c, byAspect: [...c.byAspect].sort() });
  }
  return out;
}

function synth(): World {
  const world = new World(ctx);
  world.addDoc(loadAtlas(synthAtlas(300)).atlas!);
  return world;
}

const worlds: [string, () => World][] = [
  ["a synthetic map", synth],
  ["the tiny example", () => tinyWorld()],
];

describe("counts per thing", () => {
  for (const [label, make] of worlds) {
    it(`match the plain definition on ${label}`, () => {
      const world = make();
      const want = plain(world);
      const got = counts(world);
      expect(got.size).toBe(want.size);
      for (const [id, c] of got) expect({ ...c, byAspect: [...c.byAspect].sort() }, id).toEqual(want.get(id));
    });
  }
});
