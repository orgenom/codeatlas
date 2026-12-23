// Identifiers never reach the screen as they are spelled in the file.
import { describe, expect, it } from "vitest";
import { ticks } from "../src/time/ticks";
import { matrixKey, type Matrix } from "../src/structures/matrix";
import { kindWords, tokenTitle, tokenWords } from "../src/ui/words";

describe("words for a reader", () => {
  it("kinds and a story's filter", () => {
    expect(kindWords("external_service")).toBe("external service");
    expect(tokenWords("story1>=1")).toBe("Story 1");
    expect(tokenWords("kind:external_service")).toBe("kind:external service");
    expect(tokenWords("fan_in>3")).toBe("fan_in>3");
    expect(tokenTitle("story1>=1", (id) => id)).not.toMatch(/>=/);
  });
});

describe("the dates under the timeline", () => {
  const span = (n: number) => ({ min: 0, max: n - 1, stops: Array.from({ length: n }, (_, i) => i) });

  it("ends on the present and leaves room between names", () => {
    for (const [n, width] of [[13, 550], [52, 550], [4, 550], [30, 120]] as const) {
      const out = ticks(span(n), width, (t) => `d${t}`);
      expect(out.at(-1)!.text).toBe("Now");
      expect(out.length).toBeLessThanOrEqual(Math.max(1, Math.floor(width / 74)));
      for (let i = 1; i < out.length; i++) expect((out[i]!.x - out[i - 1]!.x) * width).toBeGreaterThanOrEqual(74 - 1);
    }
  });

  it("says a month once", () => {
    const texts = ticks(span(4), 900, () => "Feb 2026").map((t) => t.text);
    expect(texts).toEqual(["Feb 2026", "Now"]);
  });

  it("names round steps back on a clock without stops", () => {
    expect(ticks({ min: 0, max: 900 }, 300, (t) => String(900 - t)).map((t) => t.text)).toEqual(["900", "600", "300", "Now"]);
  });
});

describe("the matrix's colour key", () => {
  const matrix = (...bad: (string | undefined)[]) => ({ ids: ["a"], cells: [bad.map((b) => ({ count: 1, bundles: [], bad: b }))] }) as unknown as Matrix;

  it("names only the colours in the grid", () => {
    expect(matrixKey(matrix(undefined)).map((k) => k.text)).toEqual(["uses it, by this many links"]);
    expect(matrixKey(matrix("cycle", "broken_constraint")).map((k) => k.text)).toEqual(["part of a dependency loop, or breaks a written rule"]);
    expect(matrixKey(matrix(undefined, "against_grain"))).toHaveLength(2);
    expect(matrixKey(matrix())).toEqual([]);
  });
});
