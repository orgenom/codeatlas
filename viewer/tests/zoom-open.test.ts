// Zoom opens zones: what is open follows where the reader looks from, and
// only what zooming opened is ever given back.
import { describe, expect, it } from "vitest";
import type { Tree } from "../src/layout/types";
import { pixels, zoomOpen, ZOOM_OPEN, type Box, type Eye } from "../src/view/zoomOpen";

// A board 100 wide with two zones side by side; the left one holds two folders, one of which holds a folder.
const kids: Record<string, string[]> = { board: ["left", "right"], left: ["a", "b"], a: ["a1", "f1"], a1: ["f2"], b: ["f3"], right: ["f4"] };
const tree: Tree = { roots: ["board"], children: (id) => kids[id] ?? [], near: () => [], name: (id) => id };
const boxes: Record<string, Box> = {
  board: { id: "board", center: [0, 0, 0], size: [100, 0.5, 60] },
  left: { id: "left", center: [-25, 0, 0], size: [50, 0.5, 60] },
  right: { id: "right", center: [25, 0, 0], size: [50, 0.5, 60] },
  a: { id: "a", center: [-37, 0, 0], size: [24, 0.5, 58] },
  b: { id: "b", center: [-12, 0, 0], size: [24, 0.5, 58] },
  a1: { id: "a1", center: [-37, 0, -20], size: [6, 0.5, 6] },
};
const outline = (id: string) => boxes[id] ?? null;
/** An eye straight above a point, seeing everything within `reach` of it on the floor. */
const above = (x: number, height: number, reach = Infinity): Eye => ({
  position: [x, height, 0],
  scale: 1000,
  sees: (b) => Math.abs(b.center[0] - x) - b.size[0] / 2 <= reach,
});

describe("zoom opens zones", () => {
  it("measures a box at its nearest point, so a zone the eye is over counts as big", () => {
    expect(pixels(boxes.left!, above(-25, 100))).toBeCloseTo(50000 / 99.75, 3);
    expect(pixels(boxes.a1!, above(-37, 100))).toBeLessThan(pixels(boxes.a1!, above(-37, 10)));
  });

  it("opens nothing from far away", () => {
    expect(zoomOpen(tree, outline, new Set(), new Set(), above(0, 2000))).toBeNull();
  });

  it("opens every level that is big enough in one go, and stops at what is still small", () => {
    const next = zoomOpen(tree, outline, new Set(), new Set(), above(0, 200))!;
    expect([...next.open].sort()).toEqual(["a", "b", "board", "left", "right"]);
    expect(next.open.has("a1")).toBe(false);
    expect(next.zoomed).toEqual(next.open);
    // Looking again from the same place changes nothing.
    expect(zoomOpen(tree, outline, next.open, next.zoomed, above(0, 200))).toBeNull();
  });

  it("opens deeper as the eye comes closer and gives it back on the way out, with a margin", () => {
    const far = zoomOpen(tree, outline, new Set(), new Set(), above(-37, 200))!;
    const near = zoomOpen(tree, outline, far.open, far.zoomed, above(-37, 60))!;
    expect(near.open.has("a1")).toBe(true);
    // Just past where it opened it stays open: closing needs it smaller than opening did.
    const edge = (6 * 1000) / ((ZOOM_OPEN.openAt + ZOOM_OPEN.closeAt) / 2);
    expect(zoomOpen(tree, outline, near.open, near.zoomed, above(-37, edge))).toBeNull();
    expect(zoomOpen(tree, outline, new Set(far.open), far.zoomed, above(-37, edge))).toBeNull();
    const out = zoomOpen(tree, outline, near.open, near.zoomed, above(-37, 2000))!;
    expect(out.open.size).toBe(0);
  });

  it("closes what it opened once it is out of view, and never what the reader opened", () => {
    const mine = new Set(["board", "left"]);
    const near = zoomOpen(tree, outline, mine, new Set(), above(-37, 100, 30))!;
    expect(near.open.has("a")).toBe(true);
    expect(near.open.has("right")).toBe(false);
    const moved = zoomOpen(tree, outline, near.open, near.zoomed, above(40, 100, 10))!;
    expect(moved.open.has("a")).toBe(false);
    expect(moved.open.has("left")).toBe(true);
    expect(moved.open.has("right")).toBe(true);
  });

  it("holds at most so many open, the shallowest first", () => {
    const next = zoomOpen(tree, outline, new Set(), new Set(), above(0, 20), { ...ZOOM_OPEN, held: 3 })!;
    expect([...next.open].sort()).toEqual(["board", "left", "right"]);
  });
});
