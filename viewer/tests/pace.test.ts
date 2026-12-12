import { describe, expect, it } from "vitest";
import { HOLD_SECONDS, pace, SPEEDS } from "../src/story/pace";

describe("playback pace", () => {
  it("holds each stop long enough to watch the marker arrive, at every speed", () => {
    const before = pace.speed;
    for (const speed of SPEEDS) {
      pace.speed = speed;
      expect(pace.hold()).toBeCloseTo(HOLD_SECONDS / speed);
      // The longest trip still ends before the next step begins.
      expect(pace.travel(1000)).toBeLessThan(pace.hold());
      // A long trip takes longer than a short one, so the eye can follow it.
      expect(pace.travel(20)).toBeGreaterThan(pace.travel(1));
    }
    pace.speed = before;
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
