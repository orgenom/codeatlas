// Colour by X colours everything the legend claims, in both layouts, at overview depth: a closed container's lid
// (a board's too) and the model of what is inside it wear the lens's colours, not the atlas's or the mask's.
import { describe, expect, it } from "vitest";
import "../src/layout/strategies";
import "../src/team";
import { unpackMini } from "../src/shapes/mini";
import { compose } from "../src/view/compose";
import { initialState } from "../src/view/state";
import { openToLevel } from "../src/view/visible";
import { tinyWorld } from "./helpers";

function colours(strategy: string, colorBy: string, level: number) {
  const world = tinyWorld();
  const frame = compose(world, initialState({ strategy, colorBy, open: openToLevel(world, level) }), { seed: 1, pinned: new Map() });
  const legend = frame.encoding.legend;
  const allowed = new Set([world.theme.tokens.muted!, ...(legend?.kind === "category" ? legend.entries.map((e) => e.color) : [])]);
  const closed = frame.nodes.filter((n) => typeof n.look.params.mini === "string" && n.look.params.mini !== "");
  return { world, frame, allowed, closed };
}

describe("lens colour reaches what is drawn", () => {
  for (const strategy of ["circuit", "factory"]) {
    it(`${strategy}: closed containers and their models wear the Team colours`, () => {
      for (const level of [0, 1]) {
        const { allowed, closed } = colours(strategy, "owner", level);
        expect(closed.length, `level ${level}`).toBeGreaterThan(0);
        for (const node of closed) {
          expect(allowed.has(String(node.look.params.color)), `${node.id} lid ${node.look.params.color}`).toBe(true);
          for (const item of unpackMini(String(node.look.params.mini))) expect(allowed.has(item.color), `${node.id} mini ${item.color}`).toBe(true);
        }
      }
    });
  }

  it("leaves the atlas's own colours alone when no lens is on", () => {
    const plain = colours("circuit", "atlas", 1).closed;
    const team = new Map(colours("circuit", "owner", 1).closed.map((n) => [n.id, n.look.params.mini]));
    expect(plain.some((n) => n.look.params.mini !== team.get(n.id))).toBe(true);
    for (const node of plain) expect(node.look.params.lens).toBeUndefined();
  });
});
