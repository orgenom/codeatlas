import { describe, expect, it } from "vitest";
import { overlap, settle, tether, type Blocked, type Label, type Spot } from "../src/story/labels";

const bounds = { left: 0, top: 0, right: 1000, bottom: 600 };
const card = (id: string, x: number, y: number, side: Label["side"] = "above"): Label => ({ id, x, y, gap: 20, w: 180, h: 46, side });
const pin = (left: number, top: number, w = 90, h = 22): Blocked => ({ left, top, right: left + w, bottom: top + h, weight: 1 });

describe("where a scene's words stand", () => {
  it("puts a card straight above its part when nothing is there", () => {
    const spot = settle([card("a", 500, 300)], [], bounds, new Map()).get("a")!;
    expect([(spot.left + spot.right) / 2, spot.bottom]).toEqual([500, 280]);
    expect(tether(spot)).toEqual({ x: 500, y: 280 });
  });

  it("goes round the map's name pins", () => {
    const pins = [pin(455, 250), pin(400, 225), pin(520, 225)];
    const spot = settle([card("a", 500, 300)], pins, bounds, new Map()).get("a")!;
    for (const p of pins) expect(overlap(spot, p)).toBe(0);
  });

  it("keeps words of crowded parts apart and inside the free part of the screen", () => {
    const labels = Array.from({ length: 12 }, (_, i) => card(`l${i}`, 480 + (i % 4) * 30, 300 + Math.floor(i / 4) * 20, i % 2 ? "above" : "below"));
    const spots = [...settle(labels, [], bounds, new Map()).values()];
    expect(spots).toHaveLength(12);
    spots.forEach((a, i) => {
      expect(a.left >= 0 && a.top >= 0 && a.right <= 1000 && a.bottom <= 600).toBe(true);
      for (const b of spots.slice(i + 1)) expect(overlap(a, b)).toBe(0);
    });
  });

  it("does not hide a part at the edge of the screen under its own card", () => {
    const spot = settle([card("a", 40, 10)], [], bounds, new Map()).get("a")!;
    expect(overlap(spot, { left: 39, top: 9, right: 41, bottom: 11 })).toBe(0);
  });

  it("leaves a word where it is when another arrives, moves it when its part moves, and forgets it when it goes", () => {
    const kept = new Map<string, Spot>();
    const first = { ...settle([card("a", 500, 300)], [], bounds, kept).get("a")! };
    settle([card("b", 505, 300), card("a", 500, 300)], [], bounds, kept);
    expect(kept.get("a")).toEqual(first);
    expect(overlap(kept.get("a")!, kept.get("b")!)).toBe(0);
    settle([card("a", 560, 300)], [], bounds, kept);
    expect(kept.get("a")!.x).toBe(560);
    expect(kept.has("b")).toBe(false);
  });

  it("looks again when a name pin comes to stand under it", () => {
    const kept = new Map<string, Spot>();
    settle([card("a", 500, 300)], [], bounds, kept);
    const late = pin(480, 250);
    settle([card("a", 500, 300)], [late], bounds, kept);
    expect(overlap(kept.get("a")!, late)).toBe(0);
  });
});
