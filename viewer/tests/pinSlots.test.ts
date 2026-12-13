import { describe, expect, it } from "vitest";
import { CLEAR, SLOTS, seat, type Name } from "../src/scene/pinSlots";

const name = (x: number, y: number, rank = 1, was = 0, width = 80, height = 16): Name => ({ x, y, width, height, rank, was });
const rect = (n: Name, s: number) => {
  const left = n.x + SLOTS[s]!.x * n.width;
  const top = n.y + SLOTS[s]!.y * n.height;
  return { left, top, right: left + n.width, bottom: top + n.height };
};
const apart = (names: Name[], slots: number[]) => {
  const shown = names.map((n, i) => ({ n, s: slots[i]! })).filter((x) => x.s >= 0).map((x) => rect(x.n, x.s));
  return shown.every((a, i) =>
    shown.every((b, j) => i === j || !(a.left < b.right + CLEAR.x && a.right > b.left - CLEAR.x && a.top < b.bottom + CLEAR.y && a.bottom > b.top - CLEAR.y)),
  );
};

describe("names that never collide", () => {
  it("leaves names that are apart centred above their anchors", () => {
    expect(seat([name(100, 100), name(400, 100), name(100, 300)])).toEqual([0, 0, 0]);
  });

  it("moves a name aside instead of hiding it", () => {
    const names = [name(100, 100), name(130, 100)];
    const slots = seat(names);
    expect(slots[0]).toBe(0);
    expect(slots[1]).toBeGreaterThan(0);
    expect(apart(names, slots)).toBe(true);
  });

  it("lets the more important name choose first, whatever the order", () => {
    expect(seat([name(130, 100, 2), name(100, 100, 0)])[1]).toBe(0);
  });

  it("hides a name only when every slot clashes", () => {
    // Three names on one spot: the first is centred, the second goes one line
    // higher, and the third has nowhere left.
    const names = [0, 1, 2].map(() => name(200, 200));
    const slots = seat(names);
    expect(slots).toEqual([0, 3, -1]);
    expect(apart(names, slots)).toBe(true);
  });

  it("keeps the slot a name had while the centre is still taken", () => {
    const names = [name(100, 100), name(130, 100, 1, 3)];
    expect(seat(names)[1]).toBe(3);
    // And returns to the centre once it is free.
    expect(seat([name(100, 100), name(400, 100, 1, 3)])[1]).toBe(0);
  });

  it("never lets two shown names overlap in a crowd", () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const names = Array.from({ length: 400 }, () => name(random() * 1200, random() * 700, Math.floor(random() * 3), 0, 40 + random() * 80));
    const slots = seat(names);
    expect(apart(names, slots)).toBe(true);
    // More names stay on show than when a clash simply hid the loser.
    const one = seat(names, [SLOTS[0]!]);
    expect(slots.filter((s) => s >= 0).length).toBeGreaterThan(one.filter((s) => s >= 0).length);
  });
});
