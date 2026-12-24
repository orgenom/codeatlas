import { describe, expect, it } from "vitest";
import { HOLD_SECONDS, pace, SPEEDS, TRAVEL_SECONDS } from "../src/story/pace";

describe("playback pace", () => {
  it("holds each stop long enough to watch the marker arrive, at every speed", () => {
    const before = pace.speed;
    for (const speed of SPEEDS) {
      pace.speed = speed;
      expect(pace.hold()).toBeCloseTo(HOLD_SECONDS / speed);
      // The longest trip still ends before the next step begins.
      expect(pace.travel()).toBeLessThan(pace.hold());
    }
    pace.speed = before;
  });

  it("rides every wire in the same time, however long it is", () => {
    expect(pace.travel()).toBeCloseTo(TRAVEL_SECONDS / pace.speed);
  });

  it("tells whoever is listening when the speed changes", () => {
    const before = pace.speed;
    let heard = 0;
    const stop = pace.subscribe(() => heard++);
    pace.speed = before === 2 ? 1 : 2;
    pace.speed = before;
    stop();
    pace.speed = before === 2 ? 1 : 2;
    pace.speed = before;
    expect(heard).toBe(2);
  });
});

describe("a step's beats", () => {
  it("holds the wide shot and the reading time for less at higher speeds", async () => {
    const { pace } = await import("../src/story/pace");
    const before = pace.speed;
    pace.speed = 1;
    const [establish, read] = [pace.establish(), pace.read()];
    expect(establish).toBeGreaterThan(1);
    expect(read).toBeGreaterThan(2);
    pace.speed = 2;
    expect(pace.establish()).toBeCloseTo(establish / 2);
    expect(pace.read()).toBeCloseTo(read / 2);
    pace.speed = before;
  });
});

describe("the stages' own lengths", () => {
  it("starts at the picks and takes known stages only, within bounds", async () => {
    const { PACE, PACE_PICKED, setPace } = await import("../src/story/pace");
    const before = { ...PACE };
    expect(PACE).toEqual(PACE_PICKED);
    setPace({ read: 3.5, title: -1, why: 9, nope: 2, travel: "fast" });
    expect(PACE.read).toBe(3.5);
    expect(PACE.title).toBe(0);
    expect(PACE.why).toBe(4);
    expect(PACE.travel).toBe(PACE_PICKED.travel);
    expect("nope" in PACE).toBe(false);
    Object.assign(PACE, before);
  });

  it("travels a hop for the travel stage's length", async () => {
    const { PACE, pace } = await import("../src/story/pace");
    const travel = PACE.travel;
    PACE.travel = 3;
    expect(pace.travel()).toBeCloseTo(3 / pace.speed);
    PACE.travel = travel;
  });
});
