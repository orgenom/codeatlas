import { describe, expect, it } from "vitest";
import { FULL, lite, lookFor, plainDraw } from "../src/scene/look";

describe("the look", () => {
  it("draws every layout in full with a graphics card, outlined", () => {
    expect(FULL.edges).toBe("outline");
    for (const layout of ["circuit", "factory", "a plugin's"]) expect(lookFor(layout, false)).toEqual(FULL);
  });

  it("steps down what costs a pass or a shadow without a graphics card, so nothing is drawn after the scene", () => {
    const soft = lookFor("factory", true);
    expect(soft).toEqual({ ao: "off", glow: "off", shadow: "contact", aa: "msaa", edges: "ink" });
    expect(plainDraw(soft)).toBe(true);
    expect(plainDraw(FULL)).toBe(false);
    expect(lite(soft)).toEqual(soft);
  });
});
