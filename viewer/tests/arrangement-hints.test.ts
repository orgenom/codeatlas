// An atlas's own arrangement hint (`layout.arrangement` ring, grid, layers) was placed by how work passes until
// round 22 gave those names new placers. The new placers are for the computed archetypes; the hint keeps its old
// placing unless `SMALL.hints` asks otherwise, so an atlas that said "ring" does not change shape on its own.
import { afterEach, describe, expect, it } from "vitest";
import "../src/circuit";
import { pcb } from "../src/circuit/arrange";
import { layoutSmall } from "../src/circuit/footprint";
import { SMALL } from "../src/circuit/small";
import type { LayoutInput, LayoutNode } from "../src/layout/types";

const part = (id: string): LayoutNode => ({ id, size: [1, 0.3, 0.6 + (id.charCodeAt(1) % 3) * 0.4], expanded: false, children: [], arrangement: null, importance: 0.5, padding: 0.3 });

function input(hinted: boolean, arrangement = "ring"): LayoutInput {
  const ids = ["p1", "p2", "p3", "p4", "p5", "p6", "p7"];
  const board: LayoutNode = { id: "b", size: [1, 1, 1], expanded: true, children: ids.map(part), arrangement, hinted: hinted || undefined, importance: 0.5, padding: 0.5 };
  return {
    roots: [board],
    affinities: new Map([["b", ids.slice(1).map((id, i) => ({ a: ids[i]!, b: id, weight: 1 }))]]),
    flows: new Map([["b", ids.slice(1).map((id, i) => ({ from: ids[i]!, to: id, weight: 1 }))]]),
    bias: new Map(),
    seed: 1,
    pinned: new Map(),
  };
}

const centres = (inp: LayoutInput) => JSON.stringify([...layoutSmall(inp).values()].map((p) => p.center.map((v) => +v.toFixed(3))));

afterEach(() => {
  SMALL.hints = "flow";
});

describe("an atlas's own arrangement hint", () => {
  it("is placed by how work passes, as before round 22", () => {
    const asPcb = centres({ ...input(false, "pcb") });
    expect(centres(input(true, "ring"))).toBe(asPcb);
    expect(pcb).toBeTypeOf("function");
  });

  it("uses the new placer when the knob asks, or when the name is a computed archetype", () => {
    const asPcb = centres({ ...input(false, "pcb") });
    // The computed archetype of the same name already differs from pcb, so the test can fail.
    const archetype = centres(input(false, "grid"));
    expect(archetype).not.toBe(asPcb);
    SMALL.hints = "placers";
    expect(centres(input(true, "grid"))).toBe(archetype);
  });
});
