import { describe, expect, it } from "vitest";
import { floorKey } from "../src/structures/minimap";

type Part = { center: [number, number, number]; size: [number, number, number]; glass?: boolean; selected?: boolean; lit?: boolean };
const part = (x: number, z: number, more: Partial<Part> = {}): Part => ({ center: [x, 0, z], size: [2, 1, 3], ...more });
const frame = (nodes: Part[], enclosures: Part[] = []) => ({ nodes, enclosures }) as unknown as Parameters<typeof floorKey>[0];

describe("the mini-map's floor is redrawn only when what it shows changes", () => {
  it("gives the same number for the same floor in another frame object", () => {
    const a = frame([part(0, 0), part(5, 1, { glass: true })], [part(2, 0)]);
    const b = frame([part(0, 0), part(5, 1, { glass: true })], [part(2, 0)]);
    expect(floorKey(a)).toBe(floorKey(b));
  });

  it("changes when a part moves, is resized, picked, lit or faded", () => {
    const base = floorKey(frame([part(0, 0), part(5, 1)]));
    expect(floorKey(frame([part(0, 0), part(5.5, 1)]))).not.toBe(base);
    expect(floorKey(frame([part(0, 0), { ...part(5, 1), size: [4, 1, 3] }]))).not.toBe(base);
    expect(floorKey(frame([part(0, 0), part(5, 1, { selected: true })]))).not.toBe(base);
    expect(floorKey(frame([part(0, 0), part(5, 1, { lit: true })]))).not.toBe(base);
    expect(floorKey(frame([part(0, 0), part(5, 1, { glass: true })]))).not.toBe(base);
    expect(floorKey(frame([part(0, 0)]))).not.toBe(base);
  });

  it("changes when a zone's outline does", () => {
    const base = floorKey(frame([part(0, 0)], [part(0, 0)]));
    expect(floorKey(frame([part(0, 0)], [{ ...part(0, 0), size: [9, 1, 3] }]))).not.toBe(base);
  });

  it("does not care about height, which a view from above cannot show", () => {
    const tall = { ...part(0, 0), center: [0, 7, 0] as [number, number, number] };
    expect(floorKey(frame([tall]))).toBe(floorKey(frame([part(0, 0)])));
  });
});
