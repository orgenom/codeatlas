import { describe, expect, it } from "vitest";
import { touchGestures } from "../src/scene/cameras";
import { giveFingersToPage, NARROW_FRAME, narrowFrame } from "../src/ui/embedFrame";

describe("the embed in a small frame", () => {
  it("gives one finger to the page and two to the map", () => {
    giveFingersToPage();
    expect(touchGestures).toEqual({ oneFinger: "page", twoFingers: "map" });
  });

  it("takes the small-frame choices under 600 px", () => {
    expect(NARROW_FRAME).toBe(600);
    expect(narrowFrame(599)).toBe(true);
    expect(narrowFrame(600)).toBe(false);
  });
});
