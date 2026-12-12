// The circuit layout: what each thing becomes, where it is mounted, and how
// links are routed on and between boards.
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { pcb } from "../src/circuit/arrange";
import { chamfer, traceRouter } from "../src/circuit/router";
import { isBoard } from "../src/circuit/skin";
import { lanesFor, LANES, offsetPath } from "../src/circuit/trace";
import "../src/layout/strategies";
import { strategies, type Item, type Vec3 } from "../src/layout/types";
import { audit, tag } from "../src/scene/dataref";
import { buildContext, shapes, type ConnectorShape } from "../src/shapes";
import { skins } from "../src/style/skins";
import { compose } from "../src/view/compose";
import { bundleScale } from "../src/view/edges";
import { initialState } from "../src/view/state";
import { openToLevel } from "../src/view/visible";
import { ctx, tinyWorld } from "./helpers";

const frameAt = (level: number, strategy = "circuit") => {
  const world = tinyWorld();
  return { world, frame: compose(world, initialState({ open: openToLevel(world, level), strategy }), { seed: 7, pinned: new Map() }) };
};

describe("the circuit layout", () => {
  it("is registered beside the factory, which stays the default", () => {
    expect(strategies.has("circuit")).toBe(true);
    expect(skins.has("circuit")).toBe(true);
    expect(initialState().strategy).toBe("factory");
  });

  it("draws every thing as an electronic part, and leaves the factory untouched", () => {
    const parts = new Set(["chip", "smd", "memory", "header", "jack", "rom", "module"]);
    for (const level of [1, 2, 9]) {
      const { frame } = frameAt(level);
      for (const node of frame.nodes) expect(parts.has(node.look.shape), `${node.id} is a ${node.look.shape}`).toBe(true);
      for (const edge of frame.edges) expect(edge.look.shape).toBe("trace");
      for (const e of frame.enclosures.filter((x) => x.type === "entity")) expect(["board", "zone", "chassis"]).toContain(e.look.shape);
    }
    const { frame } = frameAt(9, "factory");
    expect(frame.nodes.some((n) => parts.has(n.look.shape))).toBe(false);
  });

  it("makes exactly one board above every component, never a board inside a board", () => {
    const { world, frame } = frameAt(9);
    expect(frame.enclosures.some((e) => e.look.shape === "board")).toBe(true);
    for (const node of frame.nodes) {
      let boards = 0;
      for (let at = world.entities.get(node.id)!.parent; at; at = world.entities.get(at)!.parent) {
        if (isBoard(world.entities.get(at)!, world)) boards++;
      }
      expect(boards, node.id).toBeLessThanOrEqual(1);
    }
  });

  it("keeps a zone flush with its board, so only leaving a board changes level", () => {
    const { frame } = frameAt(9);
    for (const e of frame.enclosures) {
      if (e.look.shape === "zone") expect(Number(e.look.params.thickness)).toBeLessThan(0.05);
      if (e.look.shape === "board") expect(Number(e.look.params.thickness)).toBeGreaterThan(0.3);
    }
  });

  it("routes every link, with no square corner left on a flat stretch", () => {
    const { frame } = frameAt(9);
    expect(frame.routing).toBe("trace");
    expect(frame.edges.length).toBeGreaterThan(3);
    for (const edge of frame.edges) {
      const path = edge.path!;
      expect(path, edge.key).toBeTruthy();
      for (let i = 1; i < path.length - 1; i++) {
        const [a, p, b] = [path[i - 1]!, path[i]!, path[i + 1]!];
        if (Math.abs(a[1] - p[1]) > 1e-6 || Math.abs(b[1] - p[1]) > 1e-6) continue;
        const u = [p[0] - a[0], p[2] - a[2]];
        const v = [b[0] - p[0], b[2] - p[2]];
        const cos = (u[0]! * v[0]! + u[1]! * v[1]!) / (Math.hypot(...u) * Math.hypot(...v));
        expect(cos, `${edge.key} corner ${i}`).toBeGreaterThan(0.5);
      }
    }
  });

  it("answers for everything it draws", () => {
    const { frame } = frameAt(9);
    const build = buildContext(ctx.theme, "ground");
    const root = tag(new THREE.Group(), { type: "edge", id: "x" });
    for (const edge of frame.edges) {
      const connector = (shapes.get("trace") as ConnectorShape).build(edge.look.params, { ...build, directed: true, bundle: edge.bundle, routing: "trace" });
      connector.setPath!(edge.path!.map((p) => new THREE.Vector3(...p)));
      root.add(connector.object);
    }
    expect(audit(root)).toEqual([]);
  });
});

describe("the trace router", () => {
  const box = (id: string, x: number, z: number, y = 0.55, size: Vec3 = [1, 0.4, 1]) => ({ id, center: [x, y + size[1] / 2, z] as Vec3, size });
  const boardA = { id: "A", center: [0, 0.5, 0] as Vec3, size: [10, 1, 8] as Vec3, plate: 0.55 };
  const boardB = { id: "B", center: [16, 0.5, 0] as Vec3, size: [10, 1, 8] as Vec3, plate: 0.55 };
  const chassis = { id: "C", center: [8, 0.4, 0] as Vec3, size: [30, 1.2, 12] as Vec3, plate: 0.12 };
  // Boards stand on the chassis plate.
  for (const b of [boardA, boardB]) b.center[1] = chassis.center[1] - chassis.size[1] / 2 + 0.12 + b.size[1] / 2;
  const top = boardA.center[1] - boardA.size[1] / 2 + 0.55;
  const stations = [box("a1", -3, 0, top), box("a2", 3, 2, top), box("b1", 16, 0, top)];

  it("keeps a link between two parts of one board on that board", () => {
    const path = traceRouter([{ key: "k", a: "a1", b: "a2" }], { stations, floors: [chassis, boardA, boardB] })!.get("k")!;
    const levels = new Set(path.map((p) => p[1].toFixed(3)));
    expect(levels.size).toBe(1);
  });

  it("takes a link between boards down to the chassis and back up", () => {
    const path = traceRouter([{ key: "k", a: "a2", b: "b1" }], { stations, floors: [chassis, boardA, boardB] })!.get("k")!;
    const ys = path.map((p) => p[1]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.3);
    expect(ys[0]).toBeCloseTo(ys[ys.length - 1]!, 3);
  });

  it("gives each link its own place on a component's side", () => {
    const requests = [0, 1, 2].map((i) => ({ key: `k${i}`, a: "a1", b: "a2" }));
    const paths = traceRouter(requests, { stations, floors: [chassis, boardA, boardB] })!;
    const starts = new Set(requests.map((r) => paths.get(r.key)![0]!.map((v) => v.toFixed(2)).join(",")));
    expect(starts.size).toBe(3);
  });

  it("cuts corners without moving the ends", () => {
    const cut = chamfer([[0, 0, 0], [2, 0, 0], [2, 0, 2]]);
    expect(cut.length).toBe(4);
    expect(cut[0]).toEqual([0, 0, 0]);
    expect(cut[3]).toEqual([2, 0, 2]);
  });
});

describe("mounting and lanes", () => {
  it("puts ways in on the left, ways out on the right and service parts in front", () => {
    const item = (id: string, mount?: string): Item => ({ id, size: [1, 0.4, 1], importance: 0.5, mount });
    const items = [item("core1"), item("core2"), item("api", "in"), item("ext", "out"), item("tests", "service")];
    const at = pcb(items, { links: [], flows: [{ from: "core1", to: "core2", weight: 1 }], bias: new Map(), random: () => 0.5, gap: 0.6 });
    const core = [at[0]!, at[1]!];
    expect(at[2]![0]).toBeLessThan(Math.min(...core.map((p) => p[0])));
    expect(at[3]![0]).toBeGreaterThan(Math.max(...core.map((p) => p[0])));
    expect(at[4]![2]).toBeGreaterThan(Math.max(...core.map((p) => p[2])));
  });

  it("draws one lane per relationship up to the limit", () => {
    for (const n of [1, 2, 3, 4, 5]) expect(lanesFor(bundleScale(n))).toBe(n);
    expect(lanesFor(bundleScale(40))).toBe(LANES);
  });

  it("keeps parallel lanes parallel round a corner", () => {
    const path = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(2, 0, 0), new THREE.Vector3(2, 0, 2)];
    const moved = offsetPath(path, 0.1);
    expect(moved[0]!.z).toBeCloseTo(0.1);
    expect(moved[2]!.x).toBeCloseTo(1.9);
    expect(moved[1]!.x).toBeCloseTo(1.9);
    expect(moved[1]!.z).toBeCloseTo(0.1);
  });
});
