// The factory's own look (round 16): the review picks are the default, every
// option of every knob draws, and the knobs at TODAY draw the factory as it was.
import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import { FACTORY, PICKED, SUGGESTED, TODAY, type Factory } from "../src/factory/knobs";
import { knobs } from "../src/knobs";
import "../src/layout/strategies";
import { buildContext, shapes, type NodeShape } from "../src/shapes";
import { compose } from "../src/view/compose";
import { initialState } from "../src/view/state";
import { openToLevel } from "../src/view/visible";
import { ctx, tinyWorld } from "./helpers";

const frameWith = (knobsSet: Partial<Factory>, level = 9) => {
  Object.assign(FACTORY, knobsSet);
  const world = tinyWorld({ people: true });
  return { world, frame: compose(world, initialState({ open: openToLevel(world, level), strategy: "factory" }), { seed: 7, pinned: new Map() }) };
};
const shapesOf = (frame: ReturnType<typeof frameWith>["frame"]) => new Set(frame.nodes.map((n) => n.look.shape));

afterEach(() => void Object.assign(FACTORY, PICKED));

describe("the factory's look", () => {
  it("draws with the review picks, reachable through the knobs registry", () => {
    expect(FACTORY).toEqual(PICKED);
    expect(PICKED).toEqual({ ...SUGGESTED, gate: "gatehouse", mains: 4 });
    expect(knobs.get("factory")).toBe(FACTORY);
  });

  it("draws the picked parts: machines, a tank, a gatehouse, a truck, slim roller belts with no ports", () => {
    const { frame } = frameWith(PICKED);
    const drawn = shapesOf(frame);
    for (const shape of ["machine", "tanks", "gatehouse", "truck", "worker"]) expect(drawn, shape).toContain(shape);
    for (const core of ["block", "drum", "gate", "orb", "figure"]) expect(drawn, core).not.toContain(core);
    const belts = frame.edges.filter((e) => e.look.shape === "roller" || e.look.shape === "overhead");
    expect(belts.length).toBeGreaterThan(0);
    // A roller draws its own ends: no port or hatch on it (other link kinds keep theirs).
    const rollers = new Set(belts.map((e) => e.key));
    expect(frame.marks.filter((m) => (m.kind === "port" || m.kind === "hatch") && rollers.has(m.ref.id))).toEqual([]);
  });

  it("sends one tote per flow, and none when asked", () => {
    const perBelt = (frame: ReturnType<typeof frameWith>["frame"]) => {
      const cars = new Map<string, number>();
      for (const m of frame.marks.filter((m) => m.kind === "crate")) {
        const key = `${m.ref.id}|${m.ref.flow}`;
        cars.set(key, (cars.get(key) ?? 0) + 1);
      }
      return [...cars.values()];
    };
    expect(perBelt(frameWith({ goods: "tote" }).frame).every((n) => n === 1)).toBe(true);
    expect(perBelt(frameWith({ goods: "none" }).frame)).toEqual([]);
  });

  it("paints names on the floor and on the parts, and pins them when asked", () => {
    // Painted, a thing prints its name and keeps a pin only for when the print is too small to read (round 22: "print").
    expect(frameWith({ names: "painted" }).frame.nodes.some((n) => n.look.params.label === "print")).toBe(true);
    expect(frameWith({ names: "pins" }).frame.nodes.every((n) => n.look.params.label !== "never" && n.look.params.label !== "print")).toBe(true);
  });

  it("draws the factory as it was with the knobs at TODAY", () => {
    const { frame } = frameWith(TODAY);
    const drawn = shapesOf(frame);
    for (const core of ["block", "gate", "orb", "figure"]) expect(drawn, core).toContain(core);
    for (const own of ["machine", "tanks", "gatehouse", "truck", "worker"]) expect(drawn, own).not.toContain(own);
    expect(frame.marks.some((m) => m.kind === "port")).toBe(true);
  });
});

describe("every factory part", () => {
  const build = buildContext(ctx.theme, "ground");
  const params = { color: "#5aa9ff", w: 1.2, h: 0.8, d: 0.9, size: 1, height: 1.6, lanes: 2, callers: 2, pages: 4, tables: 3, users: 5, pulse_rate: 0.5, spokes: 5, speed: 1, public: true, safety: true };
  const PARTS = ["machine", "shed", "tanks", "racks", "dock", "truck", "cabinet", "clock", "crate", "main", "gatehouse", "container", "notices", "arm", "bin", "totes", "worker", "sorter"];

  it.each(PARTS)("%s builds, and stays near the room it was given", (name) => {
    const shape = shapes.get(name) as NodeShape;
    const [w, h, d] = shape.bounds(params);
    const built = shape.build(params, build);
    built.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(built);
    expect(box.isEmpty()).toBe(false);
    // Small things (a lamp, a hard hat's brim, a robot's reach) may stand a little proud; nothing sprawls.
    const size = box.getSize(new THREE.Vector3());
    expect(size.x).toBeLessThan(w * 1.6 + 0.3);
    expect(size.y).toBeLessThan(h * 1.6 + 0.3);
    expect(size.z).toBeLessThan(d * 1.6 + 0.3);
  });

  it("gives every option of every part knob a shape", () => {
    const rows: [keyof Factory, string[]][] = [
      ["table", ["shelf", "tanks", "racks", "totes"]],
      ["gate", ["gate", "dock", "gatehouse"]],
      ["orb", ["orb", "truck", "container"]],
      ["tablet", ["tablet", "cabinet", "notices"]],
      ["beacon", ["beacon", "clock", "arm"]],
      ["pebble", ["pebble", "crate", "bin"]],
      ["figure", ["figure", "worker"]],
      ["hub", ["hub", "sorter"]],
    ];
    for (const [, names] of rows) for (const name of names) expect(shapes.has(name), name).toBe(true);
  });
});
