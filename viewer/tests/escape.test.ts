import { describe, expect, it } from "vitest";
import { escape, onEscape, openOverlays, topmost } from "../src/ui/escape";

const item = (name: string, layer: "popup" | "tray" | "dock", open: boolean, opened: number, order: number) => ({ name, layer, open, opened, order });

describe("Esc order", () => {
  it("closes a popup before a tray, and a tray before a dock", () => {
    const items = [item("stories", "dock", true, 1, 1), item("tray", "tray", true, 2, 2), item("card", "popup", true, 3, 3)];
    expect(topmost(items)?.name).toBe("card");
    expect(topmost(items.slice(0, 2))?.name).toBe("tray");
  });

  it("within a layer, closes the one opened last", () => {
    const items = [item("stories", "dock", true, 5, 1), item("details", "dock", true, 2, 2), item("outline", "dock", false, 9, 3)];
    expect(topmost(items)?.name).toBe("stories");
  });

  it("is null when nothing is open", () => {
    expect(topmost([item("tray", "tray", false, 0, 1)])).toBeNull();
  });

  it("closes one thing per press, and lets the press through when nothing is open", () => {
    let stories = true;
    let card = true;
    const dropStories = onEscape({ name: "stories", layer: "dock", isOpen: () => stories, close: () => (stories = false) });
    const dropCard = onEscape({ name: "card", layer: "popup", isOpen: () => card, close: () => (card = false) });
    expect(openOverlays()).toEqual(["card", "stories"]);
    expect(escape()).toBe(true);
    expect([card, stories]).toEqual([false, true]);
    expect(escape()).toBe(true);
    expect(stories).toBe(false);
    expect(escape()).toBe(false);
    dropStories();
    dropCard();
    expect(openOverlays()).toEqual([]);
  });
});
