import { describe, expect, it } from "vitest";
import { notePlaces } from "../src/view/partMarks";

describe("a mast of notes", () => {
  it("stands on the board, so it never floats over a special part drawn lower than its box", () => {
    const size: [number, number, number] = [1, 1.2, 1];
    const places = notePlaces("mast", ["why", "how", "rule"], size);
    const pole = places.find((p) => p.frame)!;
    // A post stands on its place: its foot is the bottom of the part's box, and it reaches above the roof.
    expect(pole.offset[1]).toBeCloseTo(-size[1] / 2);
    expect(pole.offset[1] + pole.size[1]).toBeGreaterThan(size[1] / 2);
    // Every pennant hangs on the pole, below its top.
    for (const p of places.filter((q) => !q.frame)) expect(p.offset[1]).toBeLessThan(pole.offset[1] + pole.size[1]);
    // One pennant per note, and the pole carries the first note's ref.
    expect(places.filter((p) => !p.frame).map((p) => p.index)).toEqual([0, 1, 2]);
  });
});
