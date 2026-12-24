// What is being read stays in sight: the map slides clear of a panel, the click card stands beside its part, and
// parts get names once the reader is close to them. All plain arithmetic, no page and no Three.js.
import { describe, expect, it } from "vitest";
import type { Covers, View } from "../src/scene/framing";
import { boxOnPage, freeRect, inSight, isClear, sameCovers, slideClear, type ClearRequest } from "../src/scene/keepClear";
import { NEARER, nearNames, type NearThing } from "../src/scene/legible";
import { seat, SLOTS, type Name, type Rect } from "../src/scene/pinSlots";
import { cardCorner, cardSide, type CardRoom } from "../src/ui/cardPlace";
import { sideCovered } from "../src/ui/covers";
import { uprightAspect } from "../src/view/firstView";

const none: Covers = { top: 0, right: 0, bottom: 0, left: 0 };
const details: Covers = { top: 56, right: 372, bottom: 52, left: 0 };
const view: View = { position: [0, 20, 17], target: [0, 0, 0] };
const ask = (at: [number, number], covers: Covers, over: Partial<ClearRequest> = {}): ClearRequest => ({
  lo: [at[0] - 0.5, 0, at[1] - 0.5],
  hi: [at[0] + 0.5, 1, at[1] + 0.5],
  view,
  fov: 45,
  width: 1440,
  height: 900,
  covers,
  ground: true,
  ...over,
});

describe("sliding the map clear of a panel", () => {
  it("brings out a part the panel covers, looking the same way from the same height", () => {
    const req = ask([12, -2], details);
    expect(isClear({ ...req, covers: none })).toBe(true);
    expect(isClear(req)).toBe(false);
    const to = slideClear(req)!;
    expect(isClear({ ...req, view: to })).toBe(true);
    expect(to.position[1]).toBeCloseTo(view.position[1], 6);
    for (const k of [0, 1, 2]) expect(to.position[k]! - to.target[k]!).toBeCloseTo(view.position[k]! - view.target[k]!, 6);
    // No further than it takes: the part ends up beside the panel, not across the window.
    const right = boxOnPage({ ...req, view: to })!.right;
    expect(right).toBeGreaterThan(1440 - 372 - 60);
  });

  it("leaves a part that is already clear where it is", () => expect(slideClear(ask([-4, 0], details))).toBeNull());

  it("slides up from a panel along the bottom, and out from under the mini-map", () => {
    const sheet = ask([0, 5], { ...none, bottom: 430 }, { width: 390, height: 844 });
    expect(isClear(sheet)).toBe(false);
    expect(isClear({ ...sheet, view: slideClear(sheet)! })).toBe(true);
    const corner = ask([13, -9], { ...none, corners: [{ left: 1298, top: 58, right: 1428, bottom: 188 }] });
    const to = slideClear(corner);
    if (to) expect(isClear({ ...corner, view: to })).toBe(true);
  });

  it("has a part bigger than what is free fill it", () => {
    const big = ask([0, 0], details, { lo: [-20, 0, -20], hi: [20, 1, 20], view: { position: [0, 20, 17], target: [0, 0, 0] } });
    expect(isClear({ ...big, view: slideClear(big) ?? big.view })).toBe(true);
  });

  it("knows a part the reader has moved away from", () => {
    expect(inSight(ask([0, 0], none))).toBe(true);
    expect(inSight(ask([60, 0], none))).toBe(false);
  });

  it("always leaves some room, and takes no notice of a few pixels", () => {
    const free = freeRect({ width: 300, height: 300, covers: { top: 200, right: 0, bottom: 200, left: 0 } });
    expect(free.bottom - free.top).toBeCloseTo(90, 6);
    expect(sameCovers(details, { ...details, top: 62 })).toBe(true);
    expect(sameCovers(details, { ...details, right: 0 })).toBe(false);
  });
});

describe("which edge a panel covers", () => {
  const page = { top: 0, bottom: 844, width: 390, height: 844 };
  it("a side panel as wide as a phone covers the edge it lies along", () => {
    expect(sideCovered("right", { top: 418, bottom: 772, width: 366, height: 354 }, page)).toBe("bottom");
    expect(sideCovered("left", { top: 60, bottom: 300, width: 366, height: 240 }, page)).toBe("top");
    expect(sideCovered("right", { top: 12, bottom: 828, width: 360, height: 816 }, { ...page, width: 1440, bottom: 900, height: 900 })).toBe("right");
  });
  it("one that fills the page covers none: there is nothing left to frame in", () => expect(sideCovered("left", { top: 10, bottom: 800, width: 366, height: 790 }, page)).toBeNull());
});

describe("where the click card stands", () => {
  const room: CardRoom = { width: 330, height: 240, left: 8, top: 60, right: 1432, bottom: 840 };
  const covers = (spot: { x: number; y: number }, part: Rect) => {
    const at = cardCorner(cardSide(spot, part, room), spot, part, room);
    return at.left < part.right && at.left + room.width > part.left && at.top < part.bottom && at.top + room.height > part.top;
  };
  it("beside the pointer when that leaves the part clear", () => {
    const spot = { x: 400, y: 300 };
    expect(cardSide(spot, { left: 380, top: 280, right: 415, bottom: 317 }, room)).toEqual({ of: "spot", right: true, below: true });
    expect(cardSide(spot, null, room).of).toBe("spot");
  });
  it("beside the part when the pointer is in the middle of a big one", () => {
    expect(covers({ x: 700, y: 450 }, { left: 500, top: 300, right: 900, bottom: 600 })).toBe(false);
    expect(covers({ x: 1300, y: 450 }, { left: 1150, top: 300, right: 1420, bottom: 600 })).toBe(false);
  });
  it("above or below on a phone, where neither side has room", () => {
    const phone: CardRoom = { width: 350, height: 240, left: 8, top: 100, right: 382, bottom: 780 };
    const part = { left: 200, top: 420, right: 330, bottom: 560 };
    const side = cardSide({ x: 260, y: 480 }, part, phone);
    expect(side).toMatchObject({ of: "part" });
    const at = cardCorner(side, { x: 260, y: 480 }, part, phone);
    expect(at.top + phone.height <= part.top || at.top >= part.bottom).toBe(true);
  });
  it("covers as little as it can of a part as big as the view", () => {
    const at = cardCorner(cardSide({ x: 700, y: 450 }, { left: 0, top: 0, right: 1440, bottom: 900 }, room), { x: 700, y: 450 }, null, room);
    expect(at.left).toBeGreaterThanOrEqual(room.left);
    expect(at.top + room.height).toBeLessThanOrEqual(room.bottom);
  });
});

describe("names of what is near", () => {
  const free = { left: 0, top: 60, right: 1000, bottom: 800 };
  const thing = (id: string, px: number, x = 500, y = 400, holds = false): NearThing => ({ id, px, x, y, holds });
  it("the widest first, from the floor up, in sight only", () => {
    expect(nearNames([thing("a", 41), thing("b", 90), thing("c", 39), thing("d", 80, 1100), thing("e", 80, 500, 20)], 40, 2, free)).toEqual(["b", "a"]);
  });
  it("none at Fit, and none with the knob off", () => {
    expect(nearNames([thing("a", 90)], 40, NEARER - 0.01, free)).toEqual([]);
    expect(nearNames([thing("a", 90)], 0, 3, free)).toEqual([]);
  });
  it("an open container needs three times the width", () => expect(nearNames([thing("a", 100, 500, 400, true), thing("b", 120, 500, 400, true)], 40, 2, free)).toEqual(["b"]));
});

describe("names keep clear of print and panels", () => {
  const name = (x: number, y: number, rank = 1): Name => ({ x, y, width: 100, height: 20, rank, was: 0 });
  const print = { left: 60, top: 80, right: 160, bottom: 100 };
  const over = (r: Rect) => r.left < print.right && r.right > print.left && r.top < print.bottom && r.bottom > print.top;
  it("a name moves off print, and is left out when it cannot", () => {
    const [slot] = seat([name(110, 100)], undefined, { over });
    expect(slot).toBeGreaterThan(0);
    const s = SLOTS[slot!]!;
    expect(over({ left: 110 + s.x * 100, top: 100 + s.y * 20, right: 210 + s.x * 100, bottom: 120 + s.y * 20 })).toBe(false);
    expect(seat([name(110, 100)], undefined, { over: () => true })).toEqual([-1]);
  });
  it("a name leans in from the edge of what is free", () => {
    const within = { left: 0, top: 0, right: 300, bottom: 300 };
    expect(SLOTS[seat([name(285, 100)], undefined, { within })[0]!]!.x).toBe(-0.88);
    expect(SLOTS[seat([name(15, 100)], undefined, { within })[0]!]!.x).toBe(-0.12);
  });
  it("the picked part's name shows whatever is under it, but never over another name", () => {
    expect(seat([name(110, 100, 0)], undefined, { over: () => true })).toEqual([0]);
    expect(seat([name(110, 100, 0), name(110, 100, 0)], undefined, { over: () => true })).toEqual([0, 3]);
  });
});

describe("a board for a phone held upright", () => {
  const phone = { phone: true, width: 390, height: 844, dragged: 0 };
  it("only there, and never on a board someone has arranged", () => {
    expect(uprightAspect(phone, 0.5)).toBe(0.5);
    expect(uprightAspect({ ...phone, phone: false }, 0.5)).toBeNull();
    expect(uprightAspect({ ...phone, width: 844, height: 390 }, 0.5)).toBeNull();
    expect(uprightAspect({ ...phone, dragged: 1 }, 0.5)).toBeNull();
    expect(uprightAspect(phone, 0)).toBeNull();
  });
});
