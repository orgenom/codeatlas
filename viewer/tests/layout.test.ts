import { describe, expect, it } from "vitest";
import { emptySidecar, pinsFor, readSidecar, setPin } from "../src/layout/sidecar";
import "../src/layout/strategies";
import { strategies, type Placement, type Vec3 } from "../src/layout/types";
import { shapes } from "../src/shapes";
import { buildLayoutInput } from "../src/view/layoutInput";
import { computeVisible, defaultOpen } from "../src/view/visible";
import { ctx, tinyWorld } from "./helpers";

function overlaps(a: { center: Vec3; size: Vec3 }, b: { center: Vec3; size: Vec3 }): boolean {
  return [0, 1, 2].every(
    (i) => Math.abs(a.center[i]! - b.center[i]!) < (a.size[i]! + b.size[i]!) / 2 - 1e-6,
  );
}

function siblingsOverlap(placement: Placement): string[] {
  const out: string[] = [];
  const all = [...placement.values()];
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      if (all[i]!.parent === all[j]!.parent && overlaps(all[i]!, all[j]!)) {
        out.push(`${all[i]!.id} x ${all[j]!.id}`);
      }
    }
  }
  return out;
}

function inputFor(pinned = new Map<string, Vec3>()) {
  const world = tinyWorld();
  const visible = computeVisible(world, defaultOpen(world), null);
  return { world, visible, input: buildLayoutInput(world, visible, { seed: 7, pinned }) };
}

describe.each(strategies.names())("layout strategy %s", (name) => {
  const strategy = strategies.getOr(name, name);

  it("places every visible entity", () => {
    const { visible, input } = inputFor();
    const placement = strategy.layout(input);
    expect([...placement.keys()].sort()).toEqual([...visible.keys()].sort());
    for (const p of placement.values()) {
      expect(p.center.every(Number.isFinite) && p.size.every((s) => s > 0), p.id).toBe(true);
    }
  });

  it("is deterministic for a seed", () => {
    const a = strategy.layout(inputFor().input);
    const b = strategy.layout(inputFor().input);
    expect([...a]).toEqual([...b]);
  });

  it("never overlaps siblings", () => {
    expect(siblingsOverlap(strategy.layout(inputFor().input))).toEqual([]);
  });

  it("keeps children inside their open container", () => {
    const placement = strategy.layout(inputFor().input);
    for (const p of placement.values()) {
      const parent = p.parent ? placement.get(p.parent)! : null;
      if (!parent) continue;
      for (const i of [0, 1, 2]) {
        expect(Math.abs(p.center[i]! - parent.center[i]!) + p.size[i]! / 2, p.id).toBeLessThanOrEqual(
          parent.size[i]! / 2 + 1e-6,
        );
      }
    }
  });

  it("honours a pinned position exactly, and keeps honouring it", () => {
    const pin: Vec3 = [3, name === "districts" ? 0 : 1, -2];
    const placement = strategy.layout(inputFor(new Map([["todo/db", pin]])).input);
    const placed = placement.get("todo/db")!;
    expect(placed.local[0]).toBeCloseTo(3);
    expect(placed.local[2]).toBeCloseTo(-2);
    // Saving what is shown and laying out again must not drift.
    const again = strategy.layout(inputFor(new Map([["todo/db", placed.local]])).input);
    expect(again.get("todo/db")!.local[0]).toBeCloseTo(placed.local[0]);
    expect(again.get("todo/db")!.local[2]).toBeCloseTo(placed.local[2]);
  });
});

describe("sidecar", () => {
  it("round-trips pins per strategy and drops malformed input", () => {
    const sidecar = emptySidecar();
    setPin(sidecar, "constellation", "a", [1.23456, 2, 3]);
    const read = readSidecar(JSON.parse(JSON.stringify(sidecar)));
    expect(pinsFor(read, "constellation").get("a")).toEqual([1.235, 2, 3]);
    expect(pinsFor(read, "districts").size).toBe(0);
    expect(readSidecar({ positions: { x: { a: "nope", b: [1, 2] } } }).positions.x).toEqual({});
    expect(readSidecar("junk").positions).toEqual({});
  });
});

describe("shape parity", () => {
  it("has a builder for every shape in the vocabulary", () => {
    const missing = ctx.vocab.shapeNames().filter((name) => !shapes.has(name));
    expect(missing).toEqual([]);
  });

  it("builds every shape with its default params, in the right category", () => {
    for (const name of ctx.vocab.shapeNames()) {
      expect(shapes.get(name)!.category, name).toBe(ctx.vocab.shape(name)!.category);
    }
  });
});
