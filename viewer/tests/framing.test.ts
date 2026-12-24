import { describe, expect, it } from "vitest";
import { DEFAULT_FIT, fitDirection, frameBox, fullest, type V3 } from "../src/scene/framing";

/** Project the box's corners the way a Three.js camera would, in pixels. */
function screenBox(lo: V3, hi: V3, position: V3, target: V3, fov: number, W: number, H: number) {
  const n = Math.hypot(position[0] - target[0], position[1] - target[1], position[2] - target[2]);
  const dir: V3 = [(position[0] - target[0]) / n, (position[1] - target[1]) / n, (position[2] - target[2]) / n];
  const rl = Math.hypot(dir[2], dir[0]);
  const right: V3 = [dir[2] / rl, 0, -dir[0] / rl];
  const up: V3 = [dir[1] * right[2] - dir[2] * right[1], dir[2] * right[0] - dir[0] * right[2], dir[0] * right[1] - dir[1] * right[0]];
  const t = Math.tan((fov * Math.PI) / 360);
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const x of [lo[0], hi[0]]) for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) {
    const rel: V3 = [x - position[0], y - position[1], z - position[2]];
    const depth = -(rel[0] * dir[0] + rel[1] * dir[1] + rel[2] * dir[2]);
    const sx = ((rel[0] * right[0] + rel[2] * right[2]) / (depth * t * (W / H)) + 1) * (W / 2);
    const sy = (1 - (rel[0] * up[0] + rel[1] * up[1] + rel[2] * up[2]) / (depth * t)) * (H / 2);
    [x0, x1, y0, y1] = [Math.min(x0, sx), Math.max(x1, sx), Math.min(y0, sy), Math.max(y1, sy)];
  }
  return { x0, x1, y0, y1 };
}

describe("Fit framing", () => {
  const lo: V3 = [-31, 0, -10];
  const hi: V3 = [31, 2, 10];
  const covers = { top: 60, right: 344, bottom: 72, left: 0 };

  it("fills the free part of the screen and centres the board there", () => {
    const direction = fitDirection(DEFAULT_FIT, [-0.2, 0.9, 1], lo, hi);
    const view = frameBox({ lo, hi, direction, fov: 40, width: 2000, height: 930, covers, margin: 0.05 });
    const s = screenBox(lo, hi, view.position, view.target, 40, 2000, 930);
    const free = { x0: 0, x1: 2000 - 344, y0: 60, y1: 930 - 72 };
    expect(s.x0).toBeGreaterThanOrEqual(free.x0 - 1);
    expect(s.x1).toBeLessThanOrEqual(free.x1 + 1);
    expect(s.y0).toBeGreaterThanOrEqual(free.y0 - 1);
    expect(s.y1).toBeLessThanOrEqual(free.y1 + 1);
    // One side touches its margin, and the box sits in the middle of what is free.
    const fillW = (s.x1 - s.x0) / (free.x1 - free.x0);
    const fillH = (s.y1 - s.y0) / (free.y1 - free.y0);
    expect(Math.max(fillW, fillH)).toBeGreaterThan(0.88);
    expect(Math.abs((s.x0 + s.x1) / 2 - (free.x0 + free.x1) / 2)).toBeLessThan(3);
    expect(Math.abs((s.y0 + s.y1) / 2 - (free.y0 + free.y1) / 2)).toBeLessThan(3);
  });

  it("turns so the long side runs across the screen", () => {
    const deep = fitDirection({ ...DEFAULT_FIT, turn: "long" }, [0, 1, 1], [-5, 0, -40], [5, 1, 40]);
    expect(Math.abs(deep[0])).toBeGreaterThan(0.5);
    expect(Math.abs(deep[2])).toBeLessThan(1e-9);
    const wide = fitDirection({ ...DEFAULT_FIT, turn: "long" }, [0, 1, 1], lo, hi);
    expect(Math.abs(wide[0])).toBeLessThan(1e-9);
  });

  it("keeps the layout's direction when asked", () => {
    const d = fitDirection({ ...DEFAULT_FIT, turn: "layout", tilt: null }, [-0.2, 0.9, 1], lo, hi);
    const n = Math.hypot(-0.2, 0.9, 1);
    expect(d[0]).toBeCloseTo(-0.2 / n, 6);
    expect(d[1]).toBeCloseTo(0.9 / n, 6);
  });

  it("can look straight down without losing its bearings", () => {
    const view = frameBox({ lo, hi, direction: fitDirection({ ...DEFAULT_FIT, tilt: 90 }, [0, 1, 1], lo, hi), fov: 40, width: 1600, height: 950, covers, margin: 0.05 });
    expect(view.position.every(Number.isFinite)).toBe(true);
  });
});

import { arcFlight, straightFlight, type View } from "../src/scene/framing";

describe("a scene's shot", () => {
  const covers = { top: 60, right: 0, bottom: 280, left: 0 };
  const direction = fitDirection({ ...DEFAULT_FIT, tilt: 50, turn: "square" }, [0, 1, 1], [0, 0, 0], [1, 0, 1]);
  const request = (lo: V3, hi: V3) => ({ lo, hi, direction, fov: 42, width: 1600, height: 1000, covers, margin: 0.08 });
  const tilt = (d: V3) => Math.round((Math.asin(d[1]) * 180) / Math.PI);

  it("looks down more steeply on things strung across the screen, never past the limit", () => {
    const wide = fullest(request([0, 0, 0], [100, 1, 20]), 50, 72);
    expect(tilt(wide)).toBeGreaterThan(64);
    expect(tilt(wide)).toBeLessThanOrEqual(72);
  });

  it("keeps the map's tilt for things held back by the height of the screen", () => {
    expect(tilt(fullest(request([0, 0, 0], [10, 1, 60]), 50, 72))).toBeLessThan(56);
  });

  it("comes closer when the things framed leave the corners of their box empty", () => {
    const [lo, hi]: V3[] = [[0, 0, 0], [100, 1, 60]] as [V3, V3];
    const turned = { ...request(lo, hi), direction: [0.5, 0.7, 0.5].map((v) => v / Math.hypot(0.5, 0.7, 0.5)) as V3 };
    expect(frameBox({ ...turned, points: [[0, 0, 60], [100, 0, 0], [50, 0, 30]] }).distance).not.toBeGreaterThan(frameBox(turned).distance);
  });
});

describe("going from one view to another", () => {
  const from: View = { position: [0, 10, 10], target: [0, 0, 0] };
  const far: View = { position: [200, 10, 10], target: [200, 0, 0] };
  const near: View = { position: [3, 4, 4], target: [3, 0, 0] };
  const close = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) < 1e-6);

  it("starts and ends on the two views", () => {
    for (const flight of [arcFlight(from, far, 50), straightFlight(from, far)]) {
      expect(close(flight.at(0).position, from.position)).toBe(true);
      expect(close(flight.at(0).target, from.target)).toBe(true);
      expect(close(flight.at(1).position, far.position)).toBe(true);
      expect(close(flight.at(1).target, far.target)).toBe(true);
    }
  });

  it("climbs on a long trip so both ends come into view, and the straight one does not", () => {
    const top = (f: ReturnType<typeof arcFlight>) => Math.max(...Array.from({ length: 41 }, (_, i) => f.at(i / 40).position[1]));
    expect(top(arcFlight(from, far, 50))).toBeGreaterThan(60);
    expect(top(straightFlight(from, far))).toBeCloseTo(10, 5);
  });

  it("does not climb for a short hop and takes longer the further it goes", () => {
    const hop = arcFlight(from, near, 50);
    for (let i = 0; i <= 20; i++) expect(hop.at(i / 20).position[1]).toBeLessThanOrEqual(10 + 1e-6);
    expect(hop.seconds).toBeLessThan(arcFlight(from, far, 50).seconds);
    expect(arcFlight(from, far, 50).seconds).toBeLessThanOrEqual(1.6);
    expect(arcFlight(from, from, 50).seconds).toBeGreaterThanOrEqual(0.5);
  });

  it("zooms straight in when only the distance changes", () => {
    const zoom = arcFlight(from, { position: [0, 2, 2], target: [0, 0, 0] }, 50);
    for (let i = 0; i <= 10; i++) {
      const view = zoom.at(i / 10);
      expect(close(view.target, [0, 0, 0])).toBe(true);
      expect(Math.abs(view.position[1] - view.position[2])).toBeLessThan(1e-6);
    }
  });
});
