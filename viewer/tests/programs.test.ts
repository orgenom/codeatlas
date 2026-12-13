import { describe, expect, it } from "vitest";
import type * as THREE from "three";
import { ProgramKeeper } from "../src/scene/programs";
import { scrollBack, scrollOf } from "../src/ui/dom";

/** The renderer as three.js keeps its programs: a list, each counting the materials that use it. */
function renderer(programs: { usedTimes: number }[] | null) {
  return { info: { programs } } as unknown as THREE.WebGLRenderer;
}

describe("shader programs are kept", () => {
  it("counts each program once more, once, so disposing its materials never deletes it", () => {
    const programs = [{ usedTimes: 1 }, { usedTimes: 3 }];
    const keeper = new ProgramKeeper(renderer(programs));
    keeper.keep();
    keeper.keep();
    expect(programs.map((p) => p.usedTimes)).toEqual([2, 4]);
    // A program first used later is kept from then on, and the others are left alone.
    programs.push({ usedTimes: 1 });
    keeper.keep();
    expect(programs.map((p) => p.usedTimes)).toEqual([2, 4, 2]);
    expect(keeper.count).toBe(3);
  });

  it("does nothing before anything was drawn", () => {
    const keeper = new ProgramKeeper(renderer(null));
    expect(() => keeper.keep()).not.toThrow();
    expect(keeper.count).toBe(0);
  });
});

/** A box that counts how often the page is asked about its scroll position. */
function box() {
  let top = 0;
  const asked = { reads: 0, writes: 0 };
  let onScroll: (() => void) | null = null;
  const el = {
    addEventListener: (_: string, fn: () => void) => (onScroll = fn),
    get scrollTop() {
      asked.reads++;
      return top;
    },
    set scrollTop(v: number) {
      asked.writes++;
      top = v;
    },
  } as unknown as HTMLElement;
  return { el, asked, scrollTo: (v: number) => ((top = v), onScroll?.()) };
}

describe("a box's scroll position is remembered, not asked for", () => {
  it("never touches scrollTop while the box stays at the top", () => {
    const b = box();
    expect(scrollOf(b.el)).toBe(0);
    scrollBack(b.el, 0);
    expect(b.asked).toEqual({ reads: 0, writes: 0 });
  });

  it("puts a scrolled box back where the reader had it", () => {
    const b = box();
    scrollOf(b.el);
    b.scrollTo(240);
    const before = b.asked.reads; // The one read is inside the scroll event, where it is free.
    expect(scrollOf(b.el)).toBe(240);
    expect(b.asked.reads).toBe(before);
    scrollBack(b.el, 240);
    expect(b.asked.writes).toBe(1);
    // New contents start at the top.
    scrollBack(b.el, 0);
    expect(scrollOf(b.el)).toBe(0);
  });
});
