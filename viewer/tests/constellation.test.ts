// The Constellation layout (round 16): galaxy layout, sky skin, star streams,
// the bodies, and `SKY.today` bringing the old cloud back.
import { describe, expect, it } from "vitest";
import { armsOf, pack } from "../src/constellation/galaxy";
import { SKY } from "../src/constellation/knobs";
import { routers, type RouteBox } from "../src/layout/routing";
import "../src/layout/strategies";
import { partsOf } from "../src/scene/instances";
import { shapes, type NodeShape } from "../src/shapes/types";
import { compose } from "../src/view/compose";
import { initialState } from "../src/view/state";
import { defaultOpen } from "../src/view/visible";
import { tinyWorld } from "./helpers";

const sky = () => {
  const world = tinyWorld();
  return compose(world, initialState({ open: defaultOpen(world), strategy: "constellation" }), { seed: 7, pinned: new Map() });
};
const BODIES = ["star", "planet", "portal", "fargalaxy", "station", "nova", "blackhole", "moon", "cluster", "beacon-star"];

describe("constellation", () => {
  it("draws parts as bodies, areas as nebulae, the whole as a galaxy, and links as star streams", () => {
    const frame = sky();
    expect(frame.routing).toBe("stream");
    expect(frame.nodes.length).toBeGreaterThan(0);
    for (const node of frame.nodes) expect(BODIES, `${node.id} is a ${node.look.shape}`).toContain(node.look.shape);
    const open = frame.enclosures.filter((e) => e.type === "entity");
    expect(open.some((e) => e.look.shape === "galaxy")).toBe(true);
    for (const e of open) expect(["galaxy", "nebula"]).toContain(e.look.shape);
    for (const edge of frame.edges) {
      expect(edge.look.shape).toBe("starstream");
      expect(edge.path, edge.key).not.toBeNull();
    }
  });

  it("puts no belt furniture (ports, hatches, crates) on a star stream", () => {
    const frame = sky();
    const streams = new Set(frame.edges.map((e) => e.key));
    const furniture = frame.marks.filter((m) => ["port", "hatch", "crate"].includes(m.kind) && m.ref.type === "edge" && streams.has(m.ref.id));
    expect(furniture).toEqual([]);
  });

  it("asks the brightest stars to show their names", () => {
    const frame = sky();
    // A small map: every star is asked to show its name (the scene hides the ones that would overlap).
    const shown = frame.nodes.filter((n) => !n.glass);
    expect(shown.length).toBeLessThanOrEqual(SKY.names);
    expect(shown.filter((n) => !n.label).map((n) => n.id)).toEqual([]);
  });

  it("winds the galaxy's arms from the layout it made", () => {
    const frame = sky();
    const galaxy = frame.enclosures.find((e) => e.look.shape === "galaxy")!;
    const arms = armsOf(galaxy.id);
    if (arms) {
      expect(galaxy.look.params.arms).toBe(arms.count);
      expect(galaxy.look.params.rim).toBeCloseTo(arms.radius, 1);
    }
  });

  it("packs circles with no two boxes overlapping, small or large", () => {
    for (const n of [7, 40, 300]) {
      const ids = Array.from({ length: n }, (_, i) => `n${i}`);
      const R = new Map(ids.map((id, i) => [id, 0.3 + (i % 5) * 0.2]));
      const { at, radius } = pack(ids, R, new Map(), 0.35);
      for (let i = 0; i < n; i++) {
        const [x, z] = at.get(ids[i]!)!;
        expect(Math.hypot(x, z) + R.get(ids[i]!)!).toBeLessThanOrEqual(radius + 1e-6);
        for (let j = i + 1; j < n; j++) {
          const [u, v] = at.get(ids[j]!)!;
          const m = R.get(ids[i]!)! + R.get(ids[j]!)!;
          expect(Math.abs(x - u) >= m - 1e-6 || Math.abs(z - v) >= m - 1e-6, `${ids[i]} x ${ids[j]}`).toBe(true);
        }
      }
    }
  });

  it("bends a stream through the middles of the areas it leaves and enters", () => {
    const box = (id: string, center: [number, number, number], size: number): RouteBox => ({ id, center, size: [size, size, size] });
    const scene = {
      stations: [box("a", [-4, 0, 0], 0.5), box("b", [4, 0, 0], 0.5)],
      floors: [box("A", [-4, 0, 1], 3), box("B", [4, 0, 1], 3), box("all", [0, 0, 0], 20)],
    };
    const route = routers.getOr("stream", "direct")([{ key: "ab", a: "a", b: "b" }], scene)!.get("ab")!;
    expect(route[0]).toEqual([-4, 0, 0]);
    expect(route[route.length - 1]).toEqual([4, 0, 0]);
    // It bows toward the areas' middles (z = 1), not straight across.
    expect(Math.max(...route.map((p) => p[2]))).toBeGreaterThan(0.3);
  });

  it("builds every body without a browser, and each one is drawn as copies", () => {
    for (const name of BODIES) {
      const shape = shapes.getOr(name, name) as NodeShape;
      const params = { color: "#ffd9a0", mag: 0.5, count: 12, users: 9, seed: 0.3, opacity: 1 };
      const bounds = shape.bounds!(params);
      expect(bounds.every((b) => b > 0), name).toBe(true);
      const built = shape.build(params, { size: bounds } as never);
      built.updateMatrixWorld(true);
      // The beacon's rays are lines; everything else flattens.
      if (name !== "beacon-star") expect(partsOf(built), name).not.toBeNull();
    }
  });

  it("brings the old cloud back with SKY.today", () => {
    SKY.today = true;
    try {
      const frame = sky();
      expect(frame.routing).toBe("direct");
      expect(frame.nodes.some((n) => BODIES.includes(n.look.shape) && n.look.shape !== "cluster")).toBe(false);
    } finally {
      SKY.today = false;
    }
  });
});
