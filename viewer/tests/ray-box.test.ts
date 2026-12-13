import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { rayBox } from "../src/scene/rayBox";

/** A small repeatable random source, so a failure can be run again. */
function random(seed: number): () => number {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

describe("a ray against a part's box, as plain arithmetic", () => {
  it("meets the box where THREE's own test does, for rays from anywhere", () => {
    const r = random(7);
    const box = new THREE.Box3();
    const point = new THREE.Vector3();
    let hits = 0;
    for (let i = 0; i < 4000; i++) {
      const c = new THREE.Vector3(r() * 40 - 20, r() * 10 - 5, r() * 40 - 20);
      const s = new THREE.Vector3(r() * 8 + 0.1, r() * 4 + 0.1, r() * 8 + 0.1);
      const o = new THREE.Vector3(r() * 60 - 30, r() * 30 - 5, r() * 60 - 30);
      // Half of them aimed near the box, so both hits and misses are well covered.
      const d = (i % 2 ? c.clone().add(new THREE.Vector3(r() * 6 - 3, r() * 3 - 1.5, r() * 6 - 3)).sub(o) : new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5)).normalize();
      const theirs = new THREE.Ray(o, d).intersectBox(box.setFromCenterAndSize(c, s), point);
      const t = rayBox(o.x, o.y, o.z, d.x, d.y, d.z, c.x, c.y, c.z, s.x, s.y, s.z);
      if (!theirs) {
        expect(t).toBe(-1);
        continue;
      }
      hits++;
      expect(t).toBeGreaterThanOrEqual(0);
      expect(o.clone().addScaledVector(d, t).distanceTo(theirs)).toBeLessThan(1e-6);
    }
    expect(hits).toBeGreaterThan(500);
  });

  it("handles a ray that runs along an axis", () => {
    // Straight down onto a box, beside it, and from inside it.
    expect(rayBox(0, 10, 0, 0, -1, 0, 0, 0, 0, 2, 2, 2)).toBeCloseTo(9);
    expect(rayBox(5, 10, 0, 0, -1, 0, 0, 0, 0, 2, 2, 2)).toBe(-1);
    expect(rayBox(0, 0, 0, 0, -1, 0, 0, 0, 0, 2, 2, 2)).toBeCloseTo(1);
    // A box behind the ray is not met.
    expect(rayBox(0, 10, 0, 0, 1, 0, 0, 0, 0, 2, 2, 2)).toBe(-1);
  });
});
