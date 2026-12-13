// The bus router: on a big board links run in the channels between zones and
// leave a zone through a shared port.
import { describe, expect, it } from "vitest";
import { busRouter } from "../src/circuit/bus";
import { tooBig } from "../src/circuit/router";
import type { RouteBox, RouteScene } from "../src/layout/routing";
import type { Vec3 } from "../src/layout/types";

const box = (id: string, x: number, z: number, w: number, d: number, h = 0.6): RouteBox => ({ id, center: [x, h / 2, z], size: [w, h, d] });

/** A board of 3 by 2 closed packages, 20 by 20 each, with a channel of 2 between them. The last one is open and holds four parts. */
function scene(): RouteScene {
  const stations: RouteBox[] = [];
  const floors: RouteBox[] = [box("board", 0, 0, 68, 46, 0.2)];
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 3; c++) {
      const id = `p${r}${c}`;
      const [x, z] = [(c - 1) * 22, (r - 0.5) * 22];
      if (id === "p12") {
        floors.push({ ...box(id, x, z, 20, 20, 0.2), plate: 0.02 });
        for (let k = 0; k < 4; k++) stations.push(box(`chip${k}`, x - 6 + (k % 2) * 12, z - 6 + Math.floor(k / 2) * 12, 1.2, 1.2, 0.3));
      } else stations.push(box(id, x, z, 20, 20));
    }
  }
  return { stations, floors };
}

const segments = (path: Vec3[]) => path.slice(1).map((p, i) => [path[i]!, p] as const);

describe("the bus router", () => {
  it("is used only when a grid cell would be wider than a chip", () => {
    expect(tooBig(scene())).toBe(false);
    expect(tooBig({ stations: [], floors: [box("board", 0, 0, 717, 448)] })).toBe(true);
  });

  it("runs square, in the channels, never through a closed package", () => {
    const s = scene();
    const routes = busRouter([{ key: "far", a: "p00", b: "p11" }, { key: "near", a: "p00", b: "p01" }], s)!;
    const lids = s.stations.filter((b) => b.size[0] > 5);
    for (const key of ["far", "near"]) {
      const path = routes.get(key)!;
      expect(path.length).toBeGreaterThanOrEqual(2);
      for (const [a, b] of segments(path)) {
        expect(Math.min(Math.abs(a[0] - b[0]), Math.abs(a[2] - b[2])), key).toBeLessThan(1e-6);
        const [mx, mz] = [(a[0] + b[0]) / 2, (a[2] + b[2]) / 2];
        for (const lid of lids) expect(Math.abs(mx - lid.center[0]) < 9.9 && Math.abs(mz - lid.center[2]) < 9.9, `${key} through ${lid.id}`).toBe(false);
      }
    }
    // It starts on the edge of one package and ends on the edge of the other.
    const far = routes.get("far")!;
    expect(Math.max(Math.abs(far[0]![0] - -22), Math.abs(far[0]![2] - -11))).toBeCloseTo(10, 3);
    expect(Math.max(Math.abs(far[far.length - 1]![0] - 0), Math.abs(far[far.length - 1]![2] - 11))).toBeCloseTo(10, 3);
  });

  it("takes every link from inside a zone to the same place out through one port, as one bus", () => {
    const s = scene();
    const routes = busRouter([0, 1, 2, 3].map((k) => ({ key: `c${k}`, a: `chip${k}`, b: "p00" })), s)!;
    const tails = [0, 1, 2, 3].map((k) => routes.get(`c${k}`)!);
    // From the zone's port to the far package the four paths are the same points.
    const shared = (path: Vec3[]) => path.slice(-3).map((p) => `${p[0].toFixed(2)},${p[2].toFixed(2)}`).join(" ");
    for (const tail of tails) expect(shared(tail)).toBe(shared(tails[0]!));
    // And each starts at its own chip.
    expect(new Set(tails.map((t) => `${t[0]![0].toFixed(1)},${t[0]![2].toFixed(1)}`)).size).toBe(4);
  });
});

describe("boards standing close together", () => {
  it("still have a channel between them, so a link does not go round a whole board", () => {
    // Two boards 0.8 apart, one above the other and shifted sideways, on a chassis with 1.5 of room
    // round them: the gap between them is narrower than a channel, and the link has to run along it.
    const floors = [box("chassis", 5, 0.4, 73, 43.8, 0.1), { ...box("top", 20, -10, 40, 20, 0.2), plate: 0.02 }, { ...box("bottom", -10, 10.8, 40, 20, 0.2), plate: 0.02 }];
    const stations = [box("a", 30, -10, 1, 1, 0.3), box("b", -20, 10.8, 1, 1, 0.3)];
    const path = busRouter([{ key: "k", a: "a", b: "b" }], { stations, floors })!.get("k")!;
    const length = segments(path).reduce((sum, [p, q]) => sum + Math.abs(q[0] - p[0]) + Math.abs(q[2] - p[2]), 0);
    // Straight there is 50 across and about 21 down. Round the outside of a board would be far more.
    expect(length).toBeLessThan(71 * 1.5);
  });
});

describe("bus width on a planned board", () => {
  it("grows with what the bus carries and stays inside a channel", async () => {
    const { busWidth, BUS } = await import("../src/circuit/skin");
    const { lanesFor, TRACE } = await import("../src/circuit/trace");
    const { bundleScale } = await import("../src/view/edges");
    const { PLAN } = await import("../src/circuit/floorplan");
    const drawn = (count: number) => {
      const lane = busWidth(count) * TRACE.lane;
      return lane * (1 + TRACE.pitch * (lanesFor(bundleScale(count)) - 1));
    };
    expect(drawn(1)).toBeGreaterThan(0.2);
    expect(drawn(5000)).toBeGreaterThan(drawn(40));
    expect(drawn(40)).toBeGreaterThan(drawn(1));
    expect(drawn(100000)).toBeLessThan(PLAN.channel / 2);
    expect(BUS.max).toBeLessThan(PLAN.channel / 2);
  });
});
