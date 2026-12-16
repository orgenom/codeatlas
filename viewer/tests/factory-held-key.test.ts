// The factory's held plan (`FACTORY.plan` `flow`) lays boards out with the circuit's small-map placer, so it
// reads `SMALL` too. Its cache key must change when `SMALL` does (the tuner drives it), or the plan goes stale.
import { afterEach, describe, expect, it } from "vitest";
import { SMALL, SMALL_DEFAULT } from "../src/circuit/small";
import { footprints } from "../src/factory/footprint";
import { FACTORY, PICKED } from "../src/factory/knobs";
import { factorySkin } from "../src/factory/skin";
import { tinyWorld } from "./helpers";

afterEach(() => {
  Object.assign(SMALL, SMALL_DEFAULT);
  Object.assign(FACTORY, PICKED);
});

describe("the factory's held plan", () => {
  it("is measured again when the small-map knobs change", () => {
    FACTORY.plan = "flow";
    const world = tinyWorld();
    const before = footprints(world, factorySkin.entity!);
    expect(before?.size).toBeGreaterThan(0);
    expect(footprints(world, factorySkin.entity!)).toBe(before);
    // Not `aspect`: the band guard would bring a doubled aspect back into band and the same plan.
    SMALL.aisle = SMALL_DEFAULT.aisle * 2;
    const after = footprints(world, factorySkin.entity!);
    expect(after).not.toBe(before);
    const moved = [...after!].some(([id, [w, d]]) => Math.abs(w - before!.get(id)![0]) + Math.abs(d - before!.get(id)![1]) > 1e-6);
    expect(moved).toBe(true);
  });
});
