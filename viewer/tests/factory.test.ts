import { describe, expect, it } from "vitest";
import { line } from "../src/layout/line";
import { routers, type RouteBox } from "../src/layout/routing";
import "../src/layout/strategies";
import { grid } from "../src/layout/arrangements";
import { runLayout } from "../src/layout/engine";
import { strategies, type ArrangeContext, type Directed, type Item, type Vec3 } from "../src/layout/types";
import { computeFlows } from "../src/view/affinity";
import { compose } from "../src/view/compose";
import { initialState } from "../src/view/state";
import { defaultOpen } from "../src/view/visible";
import { tinyWorld } from "./helpers";

const items = (names: string[], size: Vec3 = [1, 1, 1]): Item[] => names.map((id) => ({ id, size, importance: 0.5 }));
const context = (flows: Directed[], bias = new Map<string, number>()): ArrangeContext => ({
  links: [],
  flows,
  bias,
  random: () => 0.5,
  gap: 0.6,
});
const flow = (from: string, to: string, weight = 1): Directed => ({ from, to, weight });
const xOf = (names: string[], centers: Vec3[]) => Object.fromEntries(names.map((n, i) => [n, centers[i]![0]]));

describe("the production line", () => {
  it("runs a chain left to right, whatever order the atlas lists it in", () => {
    const names = ["store", "api", "service"];
    const x = xOf(names, line(items(names), context([flow("api", "service"), flow("service", "store")])));
    expect(x.api!).toBeLessThan(x.service!);
    expect(x.service!).toBeLessThan(x.store!);
  });

  it("puts stations that do the same stage in one column", () => {
    const names = ["in", "a", "b", "out"];
    const centers = line(items(names), context([flow("in", "a"), flow("in", "b"), flow("a", "out"), flow("b", "out")]));
    const x = xOf(names, centers);
    expect(x.a).toBeCloseTo(x.b!);
    expect(centers[1]![2]).not.toBeCloseTo(centers[2]![2]);
    expect(x.in!).toBeLessThan(x.a!);
    expect(x.a!).toBeLessThan(x.out!);
  });

  it("still has a first and a last station when the links form a loop", () => {
    const names = ["a", "b", "c"];
    const centers = line(items(names), context([flow("a", "b", 3), flow("b", "c", 3), flow("c", "a", 1)]));
    const x = xOf(names, centers);
    // The weakest link is the one that runs backwards.
    expect(x.a!).toBeLessThan(x.b!);
    expect(x.b!).toBeLessThan(x.c!);
    expect(centers.every((c) => c.every(Number.isFinite))).toBe(true);
  });

  it("places a station with no links here by what it does for the outside", () => {
    const names = ["a", "b", "intake", "output"];
    const bias = new Map([
      ["intake", -2],
      ["output", 2],
    ]);
    const x = xOf(names, line(items(names), context([flow("a", "b")], bias)));
    expect(x.intake).toBeCloseTo(x.a!);
    expect(x.output).toBeCloseTo(x.b!);
  });

  it("folds a long line into rows that run back and forth", () => {
    const names = Array.from({ length: 12 }, (_, i) => `s${i}`);
    const flows = names.slice(1).map((name, i) => flow(names[i]!, name));
    const centers = line(items(names), context(flows));
    const rows = [...new Set(centers.map((c) => Math.round(c[2] * 10) / 10))].sort((a, b) => a - b);
    expect(rows.length).toBeGreaterThan(1);
    const first = centers.filter((c) => Math.abs(c[2] - rows[0]!) < 0.06).map((c) => c[0]);
    const second = centers.filter((c) => Math.abs(c[2] - rows[1]!) < 0.06).map((c) => c[0]);
    expect(first).toEqual([...first].sort((a, b) => a - b));
    expect(second).toEqual([...second].sort((a, b) => b - a));
    // The turn is at the same end: the row comes back from where the last one stopped.
    expect(Math.abs(second[0]! - first[first.length - 1]!)).toBeLessThan(1.5);
  });

  it("falls back to shelves when nothing says which way work goes", () => {
    const centers = line(items(["a", "b", "c", "d"]), context([]));
    expect(new Set(centers.map((c) => `${c[0]},${c[2]}`)).size).toBe(4);
  });
});

describe("flows between siblings", () => {
  it("lifts each link to the pair of siblings under the lowest common container", () => {
    const flows = computeFlows(tinyWorld());
    const inApp = flows.links.get("todo/server/app")!.map((d) => `${d.from}>${d.to}`);
    expect(inApp).toContain("todo/server/api>todo/server/service");
    expect(inApp).toContain("todo/server/service>todo/server/store");
    // The store writes to the database outside the server, so it leans towards the exit.
    expect(flows.bias.get("todo/server/store")!).toBeGreaterThan(0);
  });
});

describe("the conveyor router", () => {
  const box = (id: string, x: number, z: number, size: Vec3 = [1, 1, 1]): RouteBox => ({ id, center: [x, 0.5, z], size });
  const route = (stations: RouteBox[], a: string, b: string, floors: RouteBox[] = []) =>
    routers.getOr("conveyor", "conveyor")([{ key: `${a}|${b}`, a, b }], { stations, floors })!.get(`${a}|${b}`)!;
  const square = (path: Vec3[]) =>
    path.every((p, i) => i === 0 || Math.abs(p[0] - path[i - 1]![0]) < 1e-6 || Math.abs(p[2] - path[i - 1]![2]) < 1e-6);
  const hits = (path: Vec3[], station: RouteBox) => {
    // Sample along every stretch and look for a point inside the station.
    for (let i = 1; i < path.length; i++) {
      for (let t = 0; t <= 1; t += 0.02) {
        const p = [0, 1, 2].map((k) => path[i - 1]![k]! + (path[i]![k]! - path[i - 1]![k]!) * t);
        if ([0, 2].every((k) => Math.abs(p[k]! - station.center[k]!) < station.size[k]! / 2 - 0.02) && p[1]! < 1) return true;
      }
    }
    return false;
  };

  it("joins two stations in a row with one straight belt on the floor", () => {
    const path = route([box("a", 0, 0), box("b", 4, 0)], "a", "b");
    expect(path.length).toBe(2);
    expect(path[0]![0]).toBeCloseTo(0.5);
    expect(path[1]![0]).toBeCloseTo(3.5);
    expect(path.every((p) => p[1] < 0.2)).toBe(true);
  });

  it("goes around a station that stands in the way, in square turns", () => {
    const stations = [box("a", 0, 0), box("wall", 3, 0, [1, 1, 3]), box("b", 6, 0)];
    const path = route(stations, "a", "b");
    expect(square(path)).toBe(true);
    expect(path.length).toBeGreaterThan(2);
    expect(hits(path, stations[1]!)).toBe(false);
  });

  it("gives two belts between the same halls lanes of their own", () => {
    const stations = [box("a", 0, 0), box("b", 0, 3), box("c", 8, 0), box("d", 8, 3)];
    const routes = routers.getOr("conveyor", "conveyor")(
      [
        { key: "1", a: "a", b: "d" },
        { key: "2", a: "b", b: "c" },
      ],
      { stations, floors: [] },
    )!;
    const turn = (path: Vec3[]) => path.find((p, i) => i > 0 && Math.abs(p[2] - path[i - 1]![2]) > 1e-6)![0];
    expect(turn(routes.get("1")!)).not.toBeCloseTo(turn(routes.get("2")!));
  });

  it("routes every link of a real atlas without cutting through a station", () => {
    const world = tinyWorld();
    const frame = compose(world, initialState({ open: defaultOpen(world), strategy: "factory" }), { seed: 7, pinned: new Map() });
    expect(frame.routing).toBe("conveyor");
    for (const edge of frame.edges) {
      expect(edge.path, edge.key).not.toBeNull();
      expect(square(edge.path!), edge.key).toBe(true);
      for (const node of frame.nodes) {
        if (node.id === edge.a || node.id === edge.b) continue;
        const station = { id: node.id, center: node.center, size: node.size };
        const onFloor = edge.path!.every((p) => p[1] < node.center[1] + node.size[1] / 2);
        if (onFloor) expect(hits(edge.path!.map((p) => [p[0], 0, p[2]] as Vec3), { ...station, center: [node.center[0], 0.5, node.center[2]] }), `${edge.key} through ${node.id}`).toBe(false);
      }
    }
  });

  it("draws links direct in a layout without a router", () => {
    const world = tinyWorld();
    // Both built-in layouts route their links, so a plugin's plain layout stands in.
    if (!strategies.has("plain-test")) {
      strategies.register("plain-test", {
        label: "Plain",
        description: "A grid on the ground, no router.",
        mode: "ground",
        viewFrom: [0.6, 0.8, 1],
        layout: (input) => runLayout(input, { mode: "ground", arrangements: { grid }, fallback: "grid", rootArrangement: "grid", gap: 0.6 }),
      });
    }
    const frame = compose(world, initialState({ open: defaultOpen(world), strategy: "plain-test" }), { seed: 7, pinned: new Map() });
    expect(frame.routing).toBe("direct");
    expect(frame.edges.every((e) => e.path === null)).toBe(true);
  });
});

describe("starting points", () => {
  it("marks where each flow begins", async () => {
    const { findStarts } = await import("../src/view/starts");
    const world = tinyWorld();
    const starts = findStarts(world);
    expect(starts.map((s) => s.id).sort()).toEqual([...new Set(world.flows.map((f) => f.steps[0]!.at))].sort());
    expect(starts.every((s) => s.flows.length > 0)).toBe(true);
  });

  it("lifts a start to its container while the container is closed, and names it", () => {
    // A map that draws its users starts from them instead (story/people.ts), so this one draws none.
    const world = tinyWorld({ people: false });
    const open = compose(world, initialState({ open: defaultOpen(world) }), { seed: 7, pinned: new Map() });
    expect(open.starts.length).toBeGreaterThan(0);
    for (const start of open.starts) {
      const node = open.nodes.find((n) => n.id === start.id);
      if (node && start.primary) expect(node.label).toBe(true);
    }
    expect(open.starts.filter((s) => s.primary).length).toBeGreaterThan(0);
    expect(open.starts.filter((s) => s.primary).length).toBeLessThanOrEqual(3);
    // While a flow plays, only its own start is the start.
    const flow = world.flows[0]!;
    const playing = compose(world, initialState({ open: defaultOpen(world), flow: { id: flow.id, step: 0 } }), { seed: 7, pinned: new Map() });
    expect(playing.starts.filter((s) => s.primary).map((s) => s.id)).toEqual([flow.steps[0]!.at]);
    const closed = compose(world, initialState({ open: new Set<string>() }), { seed: 7, pinned: new Map() });
    expect(closed.starts.map((s) => s.id)).toEqual(world.roots.filter((r) => closed.starts.some((s) => s.id === r)));
    expect(closed.starts.length).toBeGreaterThan(0);
  });
});
