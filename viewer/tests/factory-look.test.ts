// The factory's own look: which part each thing is drawn as, its belts, its totes, its painted names, and that every
// part builds in about the room it was given.
import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import { FACTORY } from "../src/factory/knobs";
import { knobs } from "../src/knobs";
import "../src/layout/strategies";
import { buildContext, shapes, type NodeShape } from "../src/shapes";
import { compose } from "../src/view/compose";
import { initialState } from "../src/view/state";
import { openToLevel } from "../src/view/visible";
import { ctx, tinyWorld } from "./helpers";

const frameOf = () => {
  const world = tinyWorld();
  return compose(world, initialState({ open: openToLevel(world, 9), strategy: "factory" }), { seed: 7, pinned: new Map() });
};
const MAINS = FACTORY.mains;
afterEach(() => void (FACTORY.mains = MAINS));

describe("the factory's look", () => {
  it("can be changed through the knobs registry", () => {
    expect(knobs.get("factory")).toBe(FACTORY);
  });

  it("draws its own parts and slim roller belts with no ports, and none of the core shapes", () => {
    const frame = frameOf();
    const drawn = new Set(frame.nodes.map((n) => n.look.shape));
    for (const shape of ["machine", "tanks", "gatehouse", "truck", "worker"]) expect(drawn, shape).toContain(shape);
    for (const core of ["block", "drum", "gate", "orb", "figure"]) expect(drawn, core).not.toContain(core);
    const rollers = new Set(frame.edges.filter((e) => e.look.shape === "roller").map((e) => e.key));
    expect(rollers.size).toBeGreaterThan(0);
    // A roller draws its own ends: no port or hatch on it (other link kinds keep theirs).
    expect(frame.marks.filter((m) => (m.kind === "port" || m.kind === "hatch") && rollers.has(m.ref.id))).toEqual([]);
  });

  it("sends one tote per flow", () => {
    const totes = new Map<string, number>();
    for (const m of frameOf().marks.filter((m) => m.kind === "crate")) {
      const key = `${m.ref.id}|${m.ref.flow}`;
      totes.set(key, (totes.get(key) ?? 0) + 1);
    }
    expect(totes.size).toBeGreaterThan(0);
    expect([...totes.values()].every((n) => n === 1)).toBe(true);
  });

  it("paints names on the floor and on the parts, with a pin only for when the print is too small to read", () => {
    const frame = frameOf();
    expect(frame.nodes.some((n) => n.look.params.label === "print")).toBe(true);
    expect(frame.extras.some((e) => e.kind === "print")).toBe(true);
  });

  it("makes a main of what enough things use, and none with the knob at 0", () => {
    const mains = () => frameOf().nodes.filter((n) => n.look.shape === "main").length;
    FACTORY.mains = 1;
    expect(mains()).toBeGreaterThan(0);
    FACTORY.mains = 0;
    expect(mains()).toBe(0);
  });
});

describe("every factory part", () => {
  const build = buildContext(ctx.theme, "ground");
  const params = { color: "#5aa9ff", w: 1.2, h: 0.8, d: 0.9, size: 1, height: 1.6, lanes: 2, callers: 2, pages: 4, tables: 3, users: 5, pulse_rate: 0.5, spokes: 5, speed: 1, public: true, safety: true };
  const PARTS = ["machine", "shed", "tanks", "racks", "truck", "cabinet", "main", "gatehouse", "bin", "worker", "sorter"];

  it.each(PARTS)("%s builds, and stays near the room it was given", (name) => {
    const shape = shapes.get(name) as NodeShape;
    const [w, h, d] = shape.bounds(params);
    const built = shape.build(params, build);
    built.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(built);
    expect(box.isEmpty()).toBe(false);
    // Small things (a lamp, a hard hat's brim) may stand a little proud; nothing sprawls.
    const size = box.getSize(new THREE.Vector3());
    expect(size.x).toBeLessThan(w * 1.6 + 0.3);
    expect(size.y).toBeLessThan(h * 1.6 + 0.3);
    expect(size.z).toBeLessThan(d * 1.6 + 0.3);
  });
});
