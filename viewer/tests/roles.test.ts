// Shape library round 21: a module drawn as the part for what it is for, entry
// points by how work comes in, the board's title block and edge fingers, and
// parts moved by live traffic (calm: at most three beats a second).
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import "../src/circuit";
import "../src/factory";
import { board, FINGER, titleBlock, titleOf } from "../src/circuit/boards";
import { entryLook, roleLook, triggerOf } from "../src/circuit/role";
import { World } from "../src/atlas/world";
import { loadAtlas } from "../src/atlas/load";
import { beatOf, CALM, clearBeats, land } from "../src/live/beats";
import { buildContext, shapes, type EnclosureShape, type NodeShape } from "../src/shapes";
import { ctx } from "./helpers";

const ENTRY_STYLE = [{ match: { kind: ["module"], tags: "entry-point" }, visual: { shape: "beacon" } }];

function worldOf(entities: Record<string, unknown>[]): World {
  const loaded = loadAtlas({ atlas_version: "0.2.0", meta: { title: "roles" }, styles: ENTRY_STYLE, entities: [{ id: "r", kind: "repository", name: "r" }, ...entities.map((e) => ({ kind: "module", parent: "r", ...e }))] });
  if (!loaded.atlas) throw new Error(JSON.stringify(loaded.problems));
  const world = new World(ctx);
  world.addDoc(loaded.atlas);
  return world;
}

describe("what a module is for picks its part", () => {
  const world = worldOf([
    { id: "r/ui", name: "web", tags: ["role:ui"] },
    { id: "r/tests", name: "tests", tags: ["tests"] },
    { id: "r/keys", name: "keys", tags: ["secret", "role:config"] },
    { id: "r/gen", name: "gen", origin: "generated", tags: ["role:schema"] },
    { id: "r/lib", name: "lib", origin: "vendored", attrs: { version: "1.2.0" } },
    { id: "r/plain", name: "plain" },
    { id: "r/none", name: "none", tags: ["role:none"] },
    { id: "r/cli", name: "cli", tags: ["entry-point"], attrs: { trigger: "timer" } },
    { id: "r/srv", name: "srv", tags: ["entry-point", "http"] },
  ]);
  const look = (id: string) => roleLook(world.entities.get(id)!, world, { color: "#888888" })!;

  it("a role tag or an older tag names the part", () => {
    expect(look("r/ui").shape).toBe("role-oled");
    expect(look("r/tests").shape).toBe("role-pogo");
  });
  it("sensitive comes first, then generated, then bought in", () => {
    expect(look("r/keys").shape).toBe("role-secure");
    expect(look("r/keys").params.sens).toBe("secret");
    expect(look("r/gen").shape).toBe("role-ghost");
    expect(look("r/lib")).toMatchObject({ shape: "role-socketed", params: { version: "1.2.0" } });
  });
  it("anything else stays a chip, finished", () => {
    expect(look("r/plain")).toMatchObject({ shape: "chip", params: { polish: true } });
    expect(look("r/none")).toMatchObject({ shape: "chip", params: { polish: true } });
  });
  it("an entry point is drawn by how work comes in", () => {
    expect(triggerOf(world.entities.get("r/cli")!)).toBe("event");
    expect(triggerOf(world.entities.get("r/srv")!)).toBe("always");
    expect(triggerOf(world.entities.get("r/plain")!)).toBe("person");
    expect(entryLook(world.entities.get("r/cli")!, { pulse_rate: 2 })).toMatchObject({ shape: "role-trigger", params: { trigger: "event", rate: 2 } });
  });
  it("every role part is registered and builds", () => {
    const build = buildContext(ctx.theme, "ground");
    for (const name of ["oled", "pogo", "jtag", "dip", "opto", "passives", "relay", "bargraph", "socketed", "shieldcan", "secure", "heatsink", "ghost", "trigger"]) {
      const shape = shapes.get(`role-${name}`) as NodeShape;
      expect(shape, name).toBeTruthy();
      expect(shape.build({ color: "#3388ff", n: 3 }, build).children.length, name).toBeGreaterThan(0);
    }
  });
});

describe("the board's title block and edge fingers", () => {
  it("sits in the bottom right corner, or on the top strip when that corner was cut away", () => {
    const corner = titleBlock(20, 10, 0.7)!;
    expect(corner.x1).toBeLessThan(10);
    expect(corner.z1).toBeLessThan(5);
    expect(corner.z0).toBeGreaterThan(5 - 0.7);
    const top = titleBlock(20, 10, 0.7, "top")!;
    expect(top.z0).toBeLessThan(-5 + 0.7);
    expect(top.x0).toBeGreaterThan(-10 + 5);
    expect(titleBlock(2, 2, 0.7)).toBeNull();
  });
  it("is left out where the cut took its spot", () => {
    expect(titleOf({ title: true, padding: 0.7 }, 20, 10)).not.toBeNull();
    // Only the left half kept: the bottom right corner is gone.
    expect(titleOf({ title: true, padding: 0.7, cut: "-1000,-500,0,500" }, 20, 10)).toBeNull();
    expect(titleOf({ title: false }, 20, 10)).toBeNull();
  });
  it("draws a frame and one finger per link off the board", () => {
    const build = { ...buildContext(ctx.theme, "ground"), size: [20, 0.6, 10] as [number, number, number] };
    const meshes = (o: THREE.Object3D) => {
      let n = 0;
      o.traverse((c) => void ((c as THREE.Mesh).isMesh && n++));
      return n;
    };
    const plain = meshes((board as EnclosureShape).build({ color: "#0e5a41" }, build));
    const dressed = meshes((board as EnclosureShape).build({ color: "#0e5a41", title: true, fingers: 4 }, build));
    expect(dressed).toBe(plain + 2);
    expect(FINGER.max).toBeGreaterThan(4);
  });
});

describe("live traffic moves the parts, calmly", () => {
  it("beats once per landed call, holds steady when busier than the cap, forgets when calls stop", () => {
    clearBeats();
    land("a", 10, false);
    const one = beatOf("a", 10.01)!;
    expect(one.phase).toBeLessThan(0.1);
    expect(one.steady).toBe(false);
    for (let i = 0; i < 20; i++) land("b", 10 + i * 0.1, i % 5 === 0);
    const busy = beatOf("b", 12)!;
    expect(busy.rate).toBeGreaterThan(CALM.most);
    expect(busy.steady).toBe(true);
    expect(beatOf("a", 10 + CALM.window * 2 + 0.1)).toBeNull();
    expect(beatOf("nobody", 10)).toBeNull();
  });
  it("a part with no rate of its own moves only with live calls, and settles back after", () => {
    const part = (shapes.get("role-oled") as NodeShape).build({ color: "#3388ff", n: 2 }, buildContext(ctx.theme, "ground"));
    const tick = part.userData.tick as ((t: number, live?: unknown) => void) & { liveOnly: boolean; busy: () => boolean };
    expect(tick.liveOnly).toBe(true);
    const state = () => {
      const bits: number[] = [];
      part.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | undefined;
        if (m) bits.push(Math.round(m.opacity * 100), o.visible ? 1 : 0);
      });
      return bits.join();
    };
    tick(1);
    const still = state();
    tick(1.1);
    expect(state()).toBe(still);
    tick(1.2, { phase: 0, rate: 1, level: 0.5, steady: false });
    expect(tick.busy()).toBe(true);
    tick(5);
    expect(tick.busy()).toBe(false);
  });
});

describe("the factory draws the same roles with its own twins (the review's factory picks)", () => {
  it("maps each role to its factory part, and a plain module to a finished machine", async () => {
    const { compose } = await import("../src/view/compose");
    const { initialState } = await import("../src/view/state");
    const { openToLevel } = await import("../src/view/visible");
    await import("../src/layout/strategies");
    const world = worldOf([
      { id: "r/ui", name: "web", tags: ["role:ui"] },
      { id: "r/metrics", name: "metrics", tags: ["role:telemetry"] },
      { id: "r/keys", name: "keys", tags: ["pii"] },
      { id: "r/lib", name: "lib", origin: "vendored" },
      { id: "r/gen", name: "gen", origin: "generated" },
      { id: "r/plain", name: "plain" },
    { id: "r/none", name: "none", tags: ["role:none"] },
      { id: "r/cli", name: "cli", tags: ["entry-point"], attrs: { trigger: "person" } },
    ]);
    const frame = compose(world, initialState({ open: openToLevel(world, 9), strategy: "factory" }), { seed: 7, pinned: new Map() });
    const by = new Map(frame.nodes.map((n) => [n.id, n.look]));
    expect(by.get("r/ui")?.shape).toBe("frole-oled");
    expect(by.get("r/metrics")?.shape).toBe("frole-dial");
    expect(by.get("r/keys")?.shape).toBe("frole-shieldcan");
    expect(by.get("r/lib")?.shape).toBe("frole-canmodule");
    expect(by.get("r/gen")?.shape).toBe("frole-labelled");
    expect(by.get("r/plain")).toMatchObject({ shape: "machine", params: { polish: true } });
    expect(by.get("r/cli")).toMatchObject({ shape: "frole-trigger", params: { trigger: "person" } });
    const building = frame.enclosures.find((e) => e.id === "r");
    expect(building?.look).toMatchObject({ shape: "building", params: { dressed: true, sign: "r" } });
  });
  it("every factory twin builds", () => {
    const build = buildContext(ctx.theme, "ground");
    for (const name of ["pogo", "jtag", "dip", "oled", "opto", "passives", "relay", "dial", "canmodule", "shieldcan", "heatsink", "labelled", "trigger"]) {
      const shape = shapes.get(`frole-${name}`) as NodeShape;
      expect(shape, name).toBeTruthy();
      expect(shape.build({ color: "#3388ff", n: 3, name: "x" }, build).children.length, name).toBeGreaterThan(0);
    }
  });
});
