// With motion on and no live data, a map stands still once it has settled: nothing loops for ever on made-up
// timing (start chevrons, factory crates and loads, gate booms, sorter trays, turntables, orb moons). This is the
// unit-level half of SceneView's `animated`: no mark moves on its own and no built part has a tick that runs
// without live data. viewer/scripts/perf.mjs checks the drawn half (`rendersPerSecondStillMotionOn`, budget 0).
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import type { Atlas } from "../src/atlas/types";
import { World } from "../src/atlas/world";
import "../src/layout/strategies";
import "../src/structures";
import "../src/factory";
import "../src/circuit";
import { OWN_GAUGE } from "../src/live/layer";
import { livelyMark, loopsAlone } from "../src/scene/still";
import { buildContext, shapes, type NodeShape } from "../src/shapes";
import { compose } from "../src/view/compose";
import { initialState } from "../src/view/state";
import { defaultOpen, levels, openToLevel } from "../src/view/visible";
import { atlas, ctx } from "./helpers";

const ATLASES = ["examples/tiny/tiny.atlas.json", "examples/otel-demo/otel-demo.atlas.json", "src/codeatlas/showcase/codeatlas.atlas.json"];

function restless(object: THREE.Object3D): string[] {
  const out: string[] = [];
  object.traverse((o) => {
    if (loopsAlone(o.userData.tick)) out.push(o.name || o.type);
  });
  return out;
}

describe("a still map with motion on and no live data", () => {
  for (const file of ATLASES) {
    for (const strategy of ["circuit", "factory"]) {
      it(`${file.split("/").pop()} in ${strategy}: no mark moves and no part loops on its own`, () => {
        const world = new World(ctx);
        world.addDoc(atlas(file) as Atlas);
        const build = buildContext(ctx.theme, "ground");
        for (const open of [defaultOpen(world), openToLevel(world, levels(world))]) {
          const frame = compose(world, initialState({ strategy, open, motion: true }), { seed: 1, pinned: new Map() });
          const moving = frame.marks.filter(livelyMark).map((m) => `${m.kind} on ${"edge" in m.on ? m.on.edge : m.on.node}`);
          expect(moving, "marks that move").toEqual([]);
          const looping: string[] = [];
          for (const node of frame.nodes) {
            if (node.look.params.animation && node.look.params.animation !== "none") continue; // the atlas asked for it
            const shape = shapes.get(node.look.shape) as NodeShape | undefined;
            if (!shape || shape.category !== "node") continue;
            if (restless(shape.build(node.look.params, build)).length) looping.push(`${node.id} (${node.look.shape})`);
          }
          expect(looping, "parts that loop with no live data").toEqual([]);
        }
      });
    }
  }

  it("a sorter, a turntable and an orb's moons move once live data gives a rate", () => {
    const build = buildContext(ctx.theme, "ground");
    const loops = (name: string, params: Record<string, unknown>) => restless((shapes.get(name) as NodeShape).build(params, build)).length > 0;
    expect(loops("sorter", { speed: 0 })).toBe(false);
    expect(loops("sorter", { speed: 2 })).toBe(true);
    expect(loops("hub", {})).toBe(false);
    expect(loops("hub", { speed: 1 })).toBe(true);
    expect(loops("orb", { callers: 3 })).toBe(false);
    expect(loops("orb", { callers: 3, rate: 1 })).toBe(true);
    // Live data sets the sorter's speed, and the factory clock's and arm's run rate.
    expect(OWN_GAUGE.dispatch.has("sorter")).toBe(true);
    expect(OWN_GAUGE.runs.has("clock") && OWN_GAUGE.runs.has("arm")).toBe(true);
  });

  it("the bar-graph meter and the factory clock lamp follow live data and stand still without it", () => {
    const build = buildContext(ctx.theme, "ground");
    for (const name of ["role-bargraph", "clock"]) {
      const part = (shapes.get(name) as NodeShape).build({ color: "#3388ff" }, build);
      const tick = part.userData.tick as ((t: number, live?: unknown) => void) & { liveOnly?: boolean };
      expect(typeof tick, name).toBe("function");
      expect(tick.liveOnly, name).toBe(true);
    }
  });
});
