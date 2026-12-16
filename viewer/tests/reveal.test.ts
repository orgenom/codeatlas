import { describe, expect, it } from "vitest";
import { levelNames, levels } from "../src/view/visible";
import { REVEAL, planCounts, revealPlan, wantsReveal } from "../src/view/reveal";
import { tinyWorld } from "./helpers";

describe("the opening reveal's timing", () => {
  it("opens each level once, holding the closed system first, and ends at the deepest level", () => {
    const plan = planCounts([1, 10, 43, 51]);
    expect(plan.steps.map((s) => s.level)).toEqual([1, 2, 3]);
    expect(plan.steps[0]!.at).toBe(REVEAL.hold);
    expect(plan.seconds).toBeCloseTo(REVEAL.seconds, 5);
  });

  it("gives a step time by what it adds, never less than the shortest", () => {
    const plan = planCounts([1, 11, 51, 108, 109]);
    const gaps = plan.steps.slice(1).map((s, i) => s.at - plan.steps[i]!.at);
    // +10, +40, +57: the bigger the step, the longer it is held.
    expect(gaps[0]!).toBeLessThan(gaps[1]!);
    expect(gaps[1]!).toBeLessThan(gaps[2]!);
    // The last step adds one part and still gets the shortest time.
    expect(plan.seconds - plan.steps[3]!.at).toBeCloseTo(REVEAL.shortest, 5);
  });

  it("skips a level that adds nothing, opening it with the last one that does", () => {
    const plan = planCounts([1, 11, 34, 34]);
    expect(plan.steps.map((s) => s.level)).toEqual([1, 3]);
  });

  it("has nothing to do for an atlas with nothing to open", () => {
    expect(planCounts([4])).toEqual({ steps: [], seconds: 0 });
  });

  it("plans a real atlas down to its deepest level", () => {
    const world = tinyWorld();
    const plan = revealPlan(world);
    expect(levelNames(world).length).toBe(levels(world) + 1);
    if (levels(world) > 0) expect(plan.steps[plan.steps.length - 1]!.level).toBe(levels(world));
  });

  it("is asked for with ?reveal=1, and not with 0, false or nothing", () => {
    expect(wantsReveal("https://x.test/?reveal=1")).toBe(true);
    expect(wantsReveal("https://x.test/?embed=1&reveal")).toBe(true);
    expect(wantsReveal("https://x.test/?reveal=0")).toBe(false);
    expect(wantsReveal("https://x.test/?reveal=false")).toBe(false);
    expect(wantsReveal("https://x.test/?embed=1")).toBe(false);
  });
});

describe("level names", () => {
  it("names a mixed level by the kind that leads it, not by its number", () => {
    // The tiny example's second level: three packages among an interface, an artifact, a table and a service.
    const names = levelNames(tinyWorld()).map((l) => l.label);
    expect(names).not.toContain("Level 2");
    expect(names[2]).toBe("Packages & more");
  });
});
