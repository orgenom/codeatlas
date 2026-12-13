// Small and mid-size boards: placement by signal flow, rows, edge parts, rails and buses.
import { describe, expect, it } from "vitest";
import "../src/circuit";
import { pcb } from "../src/circuit/arrange";
import { flow, SMALL, SMALL_DEFAULT, spread } from "../src/circuit/small";
import "../src/layout/strategies";
import type { ArrangeContext, Item } from "../src/layout/types";
import { compose } from "../src/view/compose";
import { railsOf } from "../src/view/rails";
import { initialState } from "../src/view/state";
import { openToLevel } from "../src/view/visible";
import { tinyWorld } from "./helpers";

const item = (id: string, mount?: string, size: [number, number, number] = [1, 0.4, 1]): Item => ({ id, size, importance: 0.5, mount });
const ctx = (flows: [string, string][], links: [string, string][] = [], bias: [string, number][] = []): ArrangeContext => ({
  links: links.map(([a, b]) => ({ a, b, weight: 1 })),
  flows: flows.map(([from, to]) => ({ from, to, weight: 1 })),
  bias: new Map(bias),
  random: () => 0.5,
  gap: 0.3,
});
const chainOf = (n: number) => Array.from({ length: n - 1 }, (_, i) => [`p${i}`, `p${i + 1}`] as [string, string]);

describe("spread", () => {
  it("leaves parts where they want to be when they do not collide", () => {
    expect(spread([0, 5, 9], [0, 1, 1])).toEqual([0, 5, 9]);
  });
  it("shares the push out between parts that want the same place", () => {
    const at = spread([0, 0, 0], [0, 1, 1]);
    expect(at.map((v) => +v.toFixed(6))).toEqual([-1, 0, 1]);
  });
  it("never puts two closer than asked", () => {
    const at = spread([3, 1, 2, 2.1, 10], [0, 1, 2, 1, 1]);
    for (let i = 1; i < at.length; i++) expect(at[i]! - at[i - 1]!).toBeGreaterThanOrEqual([0, 1, 2, 1, 1][i]! - 1e-9);
  });
});

describe("placement by signal flow", () => {
  it("puts what work reaches later further right, and a part level with the one it talks to", () => {
    const items = ["a", "b", "c", "d"].map((id) => item(id));
    const at = flow(items, ctx([["a", "b"], ["b", "c"], ["a", "d"]]), { ...SMALL_DEFAULT, wrap: false });
    expect(at[0]![0]).toBeLessThan(at[1]![0]);
    expect(at[1]![0]).toBeLessThan(at[2]![0]);
    // b and c are a straight run: same depth across the board.
    expect(at[1]![2]).toBeCloseTo(at[2]![2], 6);
  });

  it("gives parts with no link here no column of their own", () => {
    const items = [...["a", "b", "c"].map((id) => item(id)), ...["x", "y", "z", "w"].map((id) => item(id))];
    const at = flow(items, ctx([["a", "b"], ["b", "c"]]), { ...SMALL_DEFAULT, wrap: false });
    const columns = new Set(at.map((p) => p[0].toFixed(3)));
    expect(columns.size).toBe(3);
  });

  it("puts a loose part that takes work in from outside first, and one that hands work out last", () => {
    const items = ["a", "b", "c", "in", "out"].map((id) => item(id));
    const at = flow(items, ctx([["a", "b"], ["b", "c"]], [], [["in", -1], ["out", 1]]), { ...SMALL_DEFAULT, wrap: false });
    expect(at[3]![0]).toBeCloseTo(at[0]![0], 6);
    expect(at[4]![0]).toBeCloseTo(at[2]![0], 6);
  });

  it("breaks a long strip into rows that all read left to right", () => {
    const items = Array.from({ length: 12 }, (_, i) => item(`p${i}`));
    const strip = flow(items, ctx(chainOf(12)), { ...SMALL_DEFAULT, wrap: false });
    const rows = flow(items, ctx(chainOf(12)), { ...SMALL_DEFAULT, wrap: "left" });
    expect(new Set(strip.map((p) => p[2].toFixed(3))).size).toBe(1);
    const depths = [...new Set(rows.map((p) => p[2].toFixed(3)))];
    expect(depths.length).toBeGreaterThan(1);
    for (const depth of depths) {
      const row = rows.map((p, i) => ({ p, i })).filter((x) => x.p[2].toFixed(3) === depth);
      // Within a row, later parts are further right; and every row starts at the left edge.
      for (let k = 1; k < row.length; k++) expect(row[k]!.p[0]).toBeGreaterThan(row[k - 1]!.p[0]);
      expect(row[0]!.p[0]).toBeCloseTo(rows[0]![0], 6);
    }
  });

  it("never lets two parts overlap", () => {
    const items = Array.from({ length: 30 }, (_, i) => item(`p${i}`, undefined, [1 + (i % 3) * 0.5, 0.4, 1 + (i % 4) * 0.4]));
    const flows = Array.from({ length: 40 }, (_, i) => [`p${(i * 7) % 30}`, `p${(i * 11 + 3) % 30}`] as [string, string]).filter(([a, b]) => a !== b);
    const at = flow(items, ctx(flows), SMALL_DEFAULT);
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
      const apart = Math.abs(at[i]![0] - at[j]![0]) >= (items[i]!.size[0] + items[j]!.size[0]) / 2 - 1e-6 || Math.abs(at[i]![2] - at[j]![2]) >= (items[i]!.size[2] + items[j]!.size[2]) / 2 - 1e-6;
      expect(apart, `${i} and ${j}`).toBe(true);
    }
  });

  it("is the same every time", () => {
    const items = Array.from({ length: 9 }, (_, i) => item(`p${i}`));
    const c = ctx([["p0", "p3"], ["p3", "p5"], ["p1", "p5"], ["p5", "p8"], ["p8", "p0"]]);
    expect(flow(items, c)).toEqual(flow(items, c));
  });
});

describe("edge parts", () => {
  it("stand level with what they serve", () => {
    const items = [item("top"), item("bottom"), item("apiTop", "in"), item("apiBottom", "in")];
    // Listed the wrong way round on purpose: the lower entrance is listed first.
    const order = [items[0]!, items[1]!, items[3]!, items[2]!];
    const at = pcb(order, ctx([], [["apiTop", "top"], ["apiBottom", "bottom"], ["top", "bottom"]]));
    const z = new Map(order.map((it, i) => [it.id, at[i]![2]]));
    expect(z.get("apiTop")! < z.get("apiBottom")!).toBe(z.get("top")! < z.get("bottom")!);
  });

  it("puts a rail along the back edge", () => {
    const items = [item("a"), item("b"), item("bar", "rail")];
    const at = pcb(items, ctx([["a", "b"]]));
    expect(at[2]![2]).toBeLessThan(Math.min(at[0]![2], at[1]![2]));
  });
});

describe("small maps as a whole", () => {
  it("has rails only in a layout that asks for them", () => {
    const world = tinyWorld();
    // Give one module nine users, so it qualifies on a small map.
    const leaves = [...world.entities.values()].filter((e) => !e.children.length);
    const hub = leaves[0]!;
    for (const user of leaves.slice(1, 10)) world.relationships.push({ ...world.relationships[0]!, from: user.id, to: hub.id });
    compose(world, initialState({ open: openToLevel(world, 9), strategy: "factory" }), { seed: 7, pinned: new Map() });
    expect(railsOf(world).size).toBe(0);
    compose(world, initialState({ open: openToLevel(world, 9), strategy: "circuit" }), { seed: 7, pinned: new Map() });
    expect(railsOf(world).has(hub.id)).toBe(true);
  });

  it("routes links as buses with their corners cut, and every link gets a path", () => {
    expect(SMALL.router).toBe("bus");
    const world = tinyWorld();
    const frame = compose(world, initialState({ open: openToLevel(world, 9), strategy: "circuit" }), { seed: 7, pinned: new Map() });
    expect(frame.edges.length).toBeGreaterThan(0);
    for (const edge of frame.edges) expect(edge.path, edge.key).toBeTruthy();
  });
});
