import { describe, expect, it } from "vitest";
import "../src/layout/strategies";
import { arrangements } from "../src/layout/types";
import { viewer } from "../src/plugin";

describe("arrangements registry", () => {
  it("holds every built-in arrangement, the layouts' own included", () => {
    expect(arrangements.names().sort()).toEqual(["cloud", "grid", "line", "pcb", "ring", "row", "rows", "stack"]);
  });

  it("is the one on the plugin API, and still lines up with the older layout.arrangements", () => {
    expect(viewer.arrangements).toBe(arrangements);
    for (const [name, fn] of Object.entries(viewer.layout.arrangements)) expect(arrangements.get(name)).toBe(fn);
  });
});
