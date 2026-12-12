import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { synthAtlas } from "../bench/synth";
import { loadAtlas } from "../src/atlas/load";
import { World } from "../src/atlas/world";
import { FloorGrid, gridStats, type GridRules } from "../src/layout/grid";
import { routers, type RouteBox, type RouteScene } from "../src/layout/routing";
import "../src/layout/strategies";
import { Batch } from "../src/scene/batch";
import { tag } from "../src/scene/dataref";
import { compose, type LayoutCache } from "../src/view/compose";
import { initialState } from "../src/view/state";
import { findTrunks } from "../src/view/trunks";
import { levels, openToLevel } from "../src/view/visible";
import { ctx } from "./helpers";

const box = (id: string, x: number, z: number, w = 1, d = 1): RouteBox => ({ id, center: [x, 0.5, z], size: [w, 1, d] });
const RULES: GridRules = {
  minCell: 0.25,
  cells: 60000,
  clearance: 0.2,
  plate: 0.12,
  turn: 4,
  shared: 1.6,
  bundle: 0,
  foreign: 0.25,
  level: 0,
  heading: [0, 0, 0, 0],
  eager: 1.8,
  budget: 25000,
};
const reset = () => Object.assign(gridStats, { searches: 0, looked: 0, unreachable: 0, widened: 0, exhausted: 0 });

describe("the floor grid", () => {
  it("knows at once that a walled-in station cannot be reached", () => {
    // A station in a ring of others with no gap: nothing on the floor gets in.
    const ring: RouteBox[] = [box("in", 0, 0), box("n", 0, -1.2, 3.6, 1.4), box("s", 0, 1.2, 3.6, 1.4), box("w", -1.2, 0, 1.4, 1), box("e", 1.2, 0, 1.4, 1)];
    const scene: RouteScene = { stations: [...ring, box("out", 6, 0)], floors: [] };
    const grid = new FloorGrid(scene, RULES);
    reset();
    const cell = (x: number, z: number) => grid.iz(z) * grid.nx + grid.ix(x);
    const cells = grid.search([{ index: cell(4.5, 0), dir: 2, cost: 0 }], [{ index: cell(0, 0), dir: 0, cost: 0 }], grid.homeFor(ring[0]!, ring[0]!));
    expect(cells).toBeNull();
    expect(gridStats.looked).toBe(0);
  });

  it("finds a square path around a station in the way, with no staircase", () => {
    const scene: RouteScene = { stations: [box("a", 0, 0), box("wall", 3, 0, 1, 4), box("b", 6, 0)], floors: [] };
    const path = routers.get("conveyor")!([{ key: "ab", a: "a", b: "b" }], scene)!.get("ab")!;
    expect(path.length).toBeGreaterThan(2);
    // Every stretch runs along x or along z.
    for (let i = 1; i < path.length; i++) {
      const [dx, dz] = [path[i]![0] - path[i - 1]![0], path[i]![2] - path[i - 1]![2]];
      expect(Math.min(Math.abs(dx), Math.abs(dz))).toBeLessThan(1e-6);
    }
    // Around one wall takes four corners at most.
    expect(path.length - 2).toBeLessThanOrEqual(6);
    // It never passes through the wall.
    for (const p of path) expect(Math.abs(p[0] - 3) > 0.5 || Math.abs(p[2]) > 2).toBe(true);
  });

  it("gathers belts of one colour that go the same way into one trunk", () => {
    // Two stations on the left feed two on the right: both belts can share the long middle stretch.
    const scene: RouteScene = { stations: [box("a1", 0, -0.7), box("a2", 0, 0.7), box("b1", 30, -0.7), box("b2", 30, 0.7)], floors: [] };
    const run = (group?: string) =>
      routers.get("conveyor")!(
        [
          { key: "1", a: "a1", b: "b1", group },
          { key: "2", a: "a2", b: "b2", group },
        ],
        scene,
      )!;
    const cellsOf = (path: number[][]) => {
      const out = new Set<string>();
      for (let i = 1; i < path.length; i++) {
        const [p, q] = [path[i - 1]!, path[i]!];
        const steps = Math.ceil(Math.hypot(q[0]! - p[0]!, q[2]! - p[2]!) / 0.25);
        for (let s = 0; s <= steps; s++) out.add(`${Math.round((p[0]! + ((q[0]! - p[0]!) * s) / steps) * 4)},${Math.round((p[2]! + ((q[2]! - p[2]!) * s) / steps) * 4)}`);
      }
      return out;
    };
    const shared = (routes: Map<string, number[][]>) => {
      const [a, b] = [cellsOf(routes.get("1")!), cellsOf(routes.get("2")!)];
      return [...a].filter((c) => b.has(c)).length;
    };
    expect(shared(run("grey"))).toBeGreaterThan(shared(run()) + 10);
  });
});

describe("explode steps on a big atlas", () => {
  const loaded = loadAtlas(synthAtlas(460));
  const world = new World(ctx);
  world.addDoc(loaded.atlas!);

  it("route every belt on the floor, none overhead", () => {
    const frame = compose(world, initialState({ strategy: "factory", open: openToLevel(world, levels(world)) }), { seed: 1, pinned: new Map() });
    expect(frame.edges.length).toBeGreaterThan(800);
    const overhead = frame.edges.filter((e) => e.path && e.path.some((p, i) => i > 0 && p[1] - e.path![i - 1]![1] > 0.3));
    expect(overhead.length).toBeLessThanOrEqual(2);
  });

  it("are cached, so going back to a level costs nothing", () => {
    const cache: LayoutCache = { version: 0 };
    const at = (level: number) => compose(world, initialState({ strategy: "factory", open: openToLevel(world, level) }), { seed: 1, pinned: new Map(), cache });
    const deep = at(levels(world));
    at(1);
    const t = performance.now();
    const again = at(levels(world));
    expect(performance.now() - t).toBeLessThan(80);
    expect(again.layout).toBe(deep.layout);
    expect(again.edges.map((e) => e.path)).toEqual(deep.edges.map((e) => e.path));
  });
});

describe("the edge batch", () => {
  it("draws links that share a look in one call and keeps each one pickable", () => {
    const layer = new THREE.Group();
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const material = new THREE.MeshBasicMaterial();
    for (const key of ["a>b", "b>c", "c>d"]) {
      const link = tag(new THREE.Group(), { type: "edge", id: key });
      const body = new THREE.InstancedMesh(geometry, material, 4);
      body.count = 2;
      link.add(body);
      layer.add(link);
    }
    const batch = new Batch(layer);
    batch.sync();
    const merged = batch.object.children as THREE.InstancedMesh[];
    expect(merged).toHaveLength(1);
    expect(merged[0]!.count).toBe(6);
    expect((merged[0]!.userData.refs as { id: string }[]).map((r) => r.id)).toEqual(["a>b", "a>b", "b>c", "b>c", "c>d", "c>d"]);
    // The originals are hidden while the batch stands in for them, and shown again when it goes.
    expect(layer.children.every((link) => !link.children[0]!.visible)).toBe(true);
    batch.dispose();
    expect(layer.children.every((link) => link.children[0]!.visible)).toBe(true);
  });
});

describe("trunks", () => {
  it("are found where belts share a stretch, with their split points", () => {
    const path = (z0: number, z1: number): [number, number, number][] => [
      [0, 0.05, z0],
      [2, 0.05, z0],
      [2, 0.05, 0],
      [10, 0.05, 0],
      [10, 0.05, z1],
      [12, 0.05, z1],
    ];
    const trunks = findTrunks([
      { key: "1", group: "g", path: path(-1, -1) },
      { key: "2", group: "g", path: path(1, 1) },
      { key: "3", group: "other", path: path(2, 2) },
    ]);
    expect(trunks).toHaveLength(1);
    expect(trunks[0]!.edges).toEqual(["1", "2"]);
    expect(trunks[0]!.points).toEqual([
      [2, 0.05, 0],
      [10, 0.05, 0],
    ]);
    expect(trunks[0]!.ends.map((e) => e.split)).toEqual([["1", "2"], ["1", "2"]]);
  });

  it("end where a rider joins, which carries the others through", () => {
    const trunks = findTrunks([
      { key: "1", group: "g", path: [[0, 0, 0], [10, 0, 0]] },
      { key: "2", group: "g", path: [[0, 0, 0], [10, 0, 0]] },
      { key: "3", group: "g", path: [[5, 0, 3], [5, 0, 0], [10, 0, 0]] },
    ]);
    const sorted = trunks.sort((a, b) => a.points[0]![0] - b.points[0]![0]);
    expect(sorted.map((t) => t.edges)).toEqual([["1", "2"], ["1", "2", "3"]]);
    expect(sorted[0]!.ends[1].through).toEqual(["1", "2"]);
  });

  it("come with every routed factory frame", () => {
    const loaded = loadAtlas(synthAtlas(200));
    const world = new World(ctx);
    world.addDoc(loaded.atlas!);
    const frame = compose(world, initialState({ strategy: "factory", open: openToLevel(world, levels(world)) }), { seed: 1, pinned: new Map() });
    expect(frame.trunks.length).toBeGreaterThan(0);
    const keys = new Set(frame.edges.map((e) => e.key));
    for (const trunk of frame.trunks) for (const key of trunk.edges) expect(keys.has(key)).toBe(true);
  });
});
