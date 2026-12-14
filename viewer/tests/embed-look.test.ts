import { afterEach, describe, expect, it } from "vitest";
import { touchGestures } from "../src/scene/cameras";
import { EMBED, PICKED, applyEmbedLook, narrowFrame } from "../src/ui/embedLook";

/** Just enough of an element for applyEmbedLook: a class list. */
function fakeRoot(): HTMLElement {
  const names = new Set<string>();
  const classList = {
    add: (n: string) => names.add(n),
    remove: (n: string) => names.delete(n),
    toggle: (n: string, on: boolean) => (on ? names.add(n) : names.delete(n), on),
    contains: (n: string) => names.has(n),
    [Symbol.iterator]: () => names.values(),
  };
  return { classList } as unknown as HTMLElement;
}

describe("the embed in a small frame", () => {
  afterEach(() => Object.assign(EMBED, PICKED));

  it("starts at the picks", () => {
    expect(EMBED).toEqual(PICKED);
  });

  it("puts one class per knob on the root, replacing the old value", () => {
    const root = fakeRoot();
    applyEmbedLook(root);
    expect(root.classList.contains("embed-corner-menu")).toBe(true);
    EMBED.corner = "quiet";
    applyEmbedLook(root);
    expect(root.classList.contains("embed-corner-quiet")).toBe(true);
    expect(root.classList.contains("embed-corner-menu")).toBe(false);
  });

  it("gives one finger to the page and two to the map with touch two", () => {
    applyEmbedLook(fakeRoot());
    expect(touchGestures).toEqual({ oneFinger: "page", twoFingers: "map" });
    EMBED.touch = "direct";
    applyEmbedLook(fakeRoot());
    expect(touchGestures).toEqual({ oneFinger: "move", twoFingers: "map" });
    EMBED.touch = "tap";
    applyEmbedLook(fakeRoot());
    expect(touchGestures).toEqual({ oneFinger: "page", twoFingers: "page" });
    EMBED.touch = "today";
    applyEmbedLook(fakeRoot());
    expect(touchGestures).toEqual({ oneFinger: "move", twoFingers: "page" });
  });

  it("takes the small-frame choices under 600 px", () => {
    expect(narrowFrame(599)).toBe(true);
    expect(narrowFrame(600)).toBe(false);
  });
});
