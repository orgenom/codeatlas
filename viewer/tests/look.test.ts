import { describe, expect, it } from "vitest";
import { lite, lookFor, PICKED, TODAY } from "../src/scene/look";

describe("look picks", () => {
  it("draws every layout with the picks, outlined", () => {
    expect(PICKED.edges).toBe("outline");
    for (const layout of ["circuit", "factory", "constellation"]) expect(lookFor(layout, false)).toEqual(PICKED);
  });

  it("steps heavy parts down without a graphics card and keeps the rest", () => {
    const soft = lookFor("factory", true);
    expect(soft).toMatchObject({ ao: "off", glow: "off", shadow: "contact", aa: "msaa", edges: "ink" });
    expect(soft).toMatchObject({ light: PICKED.light, tone: PICKED.tone, finish: PICKED.finish, metal: PICKED.metal, backdrop: PICKED.backdrop, ui: PICKED.ui });
  });

  it("leaves today alone", () => {
    expect(lite(TODAY)).toEqual(TODAY);
  });
});
