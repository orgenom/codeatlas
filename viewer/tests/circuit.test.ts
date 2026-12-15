// The circuit layout: what each thing becomes, where it is mounted, and how
// links are routed on and between boards.
import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SMALL, SMALL_DEFAULT } from "../src/circuit/small";
import { pcb } from "../src/circuit/arrange";
import { chamfer, traceRouter } from "../src/circuit/router";
import { isBoard } from "../src/circuit/skin";
import { FEEDBACK, lanesFor, LANES, offsetPath, rounded } from "../src/circuit/trace";
import "../src/layout/strategies";
import { strategies, type Item, type Vec3 } from "../src/layout/types";
import { audit, tag } from "../src/scene/dataref";
import { buildContext, shapes, type ConnectorShape, type NodeShape, type Params } from "../src/shapes";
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
  it("is the default layout, with the factory still registered beside it", () => {
    expect(strategies.has("circuit")).toBe(true);
    expect(strategies.has("factory")).toBe(true);
    expect(skins.has("circuit")).toBe(true);
    expect(initialState().strategy).toBe("circuit");
  });

  it("draws every thing as an electronic part, and leaves the factory untouched", () => {
    // `glasslid` is a closed container on a small board: it fills the outline it has when open (circuit/footprint.ts).
    const parts = new Set(["chip", "smd", "memory", "header", "jack", "rom", "module", "crystal", "led", "standee", "glasslid"]);
    for (const level of [1, 2, 9]) {
      const { frame } = frameAt(level);
      // `role-*` parts say what a module is for (circuit/role.ts).
      for (const node of frame.nodes) expect(parts.has(node.look.shape) || node.look.shape.startsWith("role-"), `${node.id} is a ${node.look.shape}`).toBe(true);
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
  // These are about the router that gives every link a path of its own. A small board uses buses unless told otherwise.
  beforeAll(() => void (SMALL.router = "trace"));
  afterAll(() => void (SMALL.router = SMALL_DEFAULT.router));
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

describe("the round 6 parts", () => {
  const build = buildContext(ctx.theme, "ground");
  const size = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3());
  const node = (name: string) => shapes.get(name) as NodeShape;

  it("draw every part inside its bounds, ticking without errors", () => {
    const cases: [string, Params][] = [
      ["chip", { floors: 7, fill: 0.35, height: 2, color: "#5aa9ff" }],
      ["smd", { symbol: "class", public: true }],
      ["smd", { symbol: "type" }],
      ["smd", { symbol: "value", public: true }],
      ["memory", { bands: 3, tables: 9, monitored: true, fill: 0.8 }],
      ["memory", { stick: true, columns: 5 }],
      ["header", { lanes: 6 }],
      ["jack", { endpoints: 4, callers: 2, rate: 2 }],
      ["standee", { stories: 3 }],
      ["rom", { pages: 7 }],
      ["module", { floors: 10 }],
      ["crystal", { spokes: 8, speed: 1.5 }],
      ["led", { pulse_rate: 1 }],
    ];
    for (const [name, params] of cases) {
      const shape = node(name);
      const built = shape.build(params, build);
      built.userData.tick?.(1.3);
      const [w, h, d] = shape.bounds(params);
      const got = size(built);
      // The standee's figure turns to the camera, and lights sit a hair proud of a face.
      expect(got.x, `${name} width`).toBeLessThanOrEqual(w * 1.05 + 0.05);
      expect(got.y, `${name} height`).toBeLessThanOrEqual(h * 1.05 + 0.05);
      expect(got.z, `${name} depth`).toBeLessThanOrEqual(d * 1.05 + 0.05);
    }
  });

  it("counts dies, ports, plugs and rings from the data", () => {
    const meshes = (o: THREE.Object3D) => {
      const out: THREE.Mesh[] = [];
      o.traverse((x) => x instanceof THREE.Mesh && out.push(x));
      return out;
    };
    const rings = (stories: number) => meshes(node("standee").build({ stories }, build)).filter((m) => m.geometry.type === "RingGeometry").length;
    expect(rings(0)).toBe(0);
    expect(rings(3)).toBe(3);
    const lights = (endpoints: number) => meshes(node("jack").build({ endpoints }, build)).filter((m) => m.userData.decoration).length;
    expect(lights(5)).toBe(5);
    // A jack's ports face up: plugs go in from above, so they add height and never depth.
    const jackShape = node("jack");
    const [, bare, bareD] = jackShape.bounds({ endpoints: 3 });
    const [, plugged, pluggedD] = jackShape.bounds({ endpoints: 3, callers: 2 });
    expect(plugged).toBeGreaterThan(bare);
    expect(pluggedD).toBe(bareD);
    const mouths = meshes(jackShape.build({ endpoints: 3 }, build)).find((m) => (m.material as THREE.MeshBasicMaterial).color?.getHexString() === "07090c")!;
    mouths.geometry.computeBoundingBox();
    const box = mouths.geometry.boundingBox!;
    expect(box.max.y - box.min.y).toBeLessThan(box.max.z - box.min.z); // Flat on the top, not standing on the front.
    const pulses = meshes(node("crystal").build({ spokes: 7, speed: 1 }, build)).filter((m) => m.userData.decoration).length;
    expect(pulses).toBe(1); // One light on the can, beating at the dispatch rate.
    expect(meshes(node("crystal").build({ spokes: 7, speed: 0 }, build)).filter((m) => m.userData.decoration).length).toBe(0);
  });

  it("keeps a pipe's traffic pulses when it becomes a trace", () => {
    const { frame } = frameAt(9);
    for (const edge of frame.edges) expect(edge.look.params.was, edge.key).toBeTruthy();
  });

  it("draws a ribbon with the first wire red when a cable carries several links", () => {
    const shape = shapes.get("trace") as ConnectorShape;
    const path = [new THREE.Vector3(0, 0.6, 0), new THREE.Vector3(1, 0.6, 0), new THREE.Vector3(1.4, 0, 0), new THREE.Vector3(3, 0, 0), new THREE.Vector3(3.4, 0.6, 0), new THREE.Vector3(4, 0.6, 0)];
    const many = shape.build({ color: "#3ddbc0" }, { ...build, directed: false, bundle: bundleScale(3), routing: "trace" });
    many.setPath!(path);
    const instanced = (o: THREE.Object3D) => o.children.filter((c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh);
    expect(instanced(many.object).length).toBe(6); // strips, wires, the red wire, plugs, pads, legs
    const one = shape.build({ color: "#3ddbc0" }, { ...build, directed: false, bundle: 1, routing: "trace" });
    one.setPath!(path);
    expect(instanced(one.object).length).toBe(5);
    // Each lane ends on a leg of its own at both ends, exactly where its copper stops.
    const legs = instanced(many.object).at(-1)!;
    expect(legs.count).toBe(instanced(many.object).at(-2)!.count);
    expect(legs.count).toBeGreaterThanOrEqual(2);
  });
});

describe("feedback", () => {
  it("tins the copper of a link that runs right to left, and only when the board asks for it", () => {
    const shape = shapes.get("trace") as ConnectorShape;
    const build = buildContext(ctx.theme, "ground");
    const material = (params: Record<string, unknown>, from: number, to: number, directed = true) => {
      const c = shape.build({ color: "#3ddbc0", ...params } as never, { ...build, directed, bundle: 1, routing: "trace" });
      c.setPath!([new THREE.Vector3(from, 0, 0), new THREE.Vector3((from + to) / 2, 0, 1), new THREE.Vector3(to, 0, 1)]);
      return ((c.object.children[0] as THREE.InstancedMesh).material as THREE.MeshStandardMaterial).color.getHexString();
    };
    const forward = material({ feedback: true }, 0, 4);
    const back = material({ feedback: true }, 4, 0);
    expect(back).not.toBe(forward);
    expect(back).toBe(new THREE.Color(FEEDBACK.color).getHexString());
    // Not asked for, not directed, or only a hair to the left: plain copper.
    expect(material({}, 4, 0)).toBe(forward);
    expect(material({ feedback: true }, 4, 0, false)).toBe(forward);
    expect(material({ feedback: true }, 0.3, 0)).toBe(forward);
  });
});

describe("the round 7 trace", () => {
  const build = buildContext(ctx.theme, "ground");
  const shape = () => shapes.get("trace") as ConnectorShape;
  const flat = [new THREE.Vector3(0, 0.5, 0), new THREE.Vector3(2, 0.5, 0), new THREE.Vector3(2, 0.5, 2)];

  it("rounds a corner without moving the ends", () => {
    const out = rounded(flat, 0.22);
    expect(out.length).toBeGreaterThan(flat.length);
    expect(out[0]!.equals(flat[0]!)).toBe(true);
    expect(out[out.length - 1]!.equals(flat[2]!)).toBe(true);
    for (const p of out) expect(Math.hypot(p.x - 2, p.z - 0)).toBeLessThanOrEqual(2.0001);
    // The sharp corner itself is cut.
    expect(out.some((p) => p.x === 2 && p.z === 0)).toBe(false);
  });

  it("draws an inferred link as dashed copper instead of a ghost", () => {
    expect(shape().drawsInferred).toBe(true);
    const count = (inferred: boolean) => {
      const c = shape().build({ color: "#3ddbc0" }, { ...build, directed: false, bundle: 1, routing: "trace", inferred });
      c.setPath!([new THREE.Vector3(0, 0.5, 0), new THREE.Vector3(3, 0.5, 0)]);
      return (c.object.children[0] as THREE.InstancedMesh).count;
    };
    expect(count(false)).toBe(1);
    expect(count(true)).toBeGreaterThan(10);
  });
});

describe("the round 8 lighthouse", () => {
  const build = buildContext(ctx.theme, "ground");

  it("stands still with no known schedule, and moves only per run", () => {
    const beacon = shapes.get("beacon") as NodeShape;
    expect(beacon.build({ color: "#4fd18b" }, build).userData.tick).toBeUndefined();
    const live = beacon.build({ color: "#4fd18b", pulse_rate: 0.5 }, build);
    expect(typeof live.userData.tick).toBe("function");
    live.userData.tick(0.3);
  });

  it("points each beam at the first thing its beacon feeds", () => {
    const { frame } = frameAt(9, "factory");
    for (const node of frame.nodes.filter((n) => n.look.shape === "beacon")) {
      if (frame.edges.some((e) => e.a === node.id && e.b !== node.id)) expect(typeof node.look.params.heading, node.id).toBe("number");
    }
  });
});
