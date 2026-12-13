import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { describe, expect, it } from "vitest";
import { boxes, type Box } from "../src/circuit/kit";

/** How it was made before: a geometry per box, merged. The fast way must give the same numbers. */
function slow(list: Box[]): THREE.BufferGeometry {
  return mergeGeometries(list.map(([w, h, d, x, y, z]) => new THREE.BoxGeometry(w, h, d).translate(x, y, z)), false)!;
}

/** The same numbers, where 0 and -0 count as one. */
function same(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

describe("boxes", () => {
  it("writes what a geometry per box, merged, would", () => {
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    const list: Box[] = Array.from({ length: 200 }, () => [Math.abs(random()) * 3 + 0.001, Math.abs(random()) * 0.4 + 0.001, Math.abs(random()) * 7 + 0.001, random() * 90, random() * 5, random() * 90]);
    const [fast, old] = [boxes(list), slow(list)];
    for (const name of ["position", "normal", "uv"]) {
      expect(fast.getAttribute(name).itemSize).toBe(old.getAttribute(name).itemSize);
      expect(same(fast.getAttribute(name).array, old.getAttribute(name).array), name).toBe(true);
    }
    expect(same(fast.getIndex()!.array, old.getIndex()!.array)).toBe(true);
    expect(fast.userData.boxes).toBe(list);
  });

  it("counts past 65535 corners with wide numbers", () => {
    const many: Box[] = Array.from({ length: 2800 }, (_, i) => [1, 1, 1, i, 0, 0]);
    const index = boxes(many).getIndex()!;
    expect(index.array).toBeInstanceOf(Uint32Array);
    expect(index.getX(index.count - 1)).toBeLessThan(2800 * 24);
    expect(boxes(many.slice(0, 10)).getIndex()!.array).toBeInstanceOf(Uint16Array);
  });

  it("gives an empty geometry for no boxes", () => {
    expect(boxes([]).getAttribute("position")).toBeUndefined();
  });
});
