import { describe, expect, it } from "vitest";
import { MOTION } from "../src/story/motion";
import { HOLD_SECONDS, pace, SPEEDS, TRAVEL_SECONDS } from "../src/story/pace";

describe("playback pace", () => {
  it("holds each stop long enough to watch the marker arrive, at every speed", () => {
    const before = pace.speed;
    for (const speed of SPEEDS) {
      pace.speed = speed;
      expect(pace.hold()).toBeCloseTo(HOLD_SECONDS / speed);
      // The longest trip still ends before the next step begins.
      expect(pace.travel(1000)).toBeLessThan(pace.hold());
    }
    pace.speed = before;
  });

  it("travels by the wire's length as before round 19, and in an even beat with the picks", () => {
    const beat = MOTION.beat;
    MOTION.beat = "today";
    // A long trip takes longer than a short one, so the eye can follow it.
    expect(pace.travel(20)).toBeGreaterThan(pace.travel(1));
    MOTION.beat = "even";
    expect(pace.travel(20)).toBeCloseTo(TRAVEL_SECONDS / pace.speed);
    expect(pace.travel(1)).toBeCloseTo(pace.travel(20));
    MOTION.beat = beat;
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

  it("travels a hop for the travel stage's length in an even beat", async () => {
    const { PACE, pace } = await import("../src/story/pace");
    const [beat, travel] = [MOTION.beat, PACE.travel];
    MOTION.beat = "even";
    PACE.travel = 3;
    expect(pace.travel(20)).toBeCloseTo(3 / pace.speed);
    MOTION.beat = beat;
    PACE.travel = travel;
  });
});
