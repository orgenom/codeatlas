// A unit of code: a package, a module, a file. The neutral default.
//
// It is cut into `floors`, one per child inside (the viewer counts them when
// the atlas does not say), so you know how much a thing holds before opening
// it. `fill` is a gauge for any 0 to 1 measure the atlas binds, such as test
// coverage or health: floors below the level are solid, floors above it are
// clear glass, and the floor the level stops in is cut there. At the default
// of 1 every floor is solid, which is the same as no gauge.
import * as THREE from "three";
import { at, group, halo, nodeFinish, part } from "../kit";
import { num, str, type NodeShape } from "../types";

/** The gap between floors, never more than a fifth of a floor. */
const GAP = 0.05;
const MAX_FLOORS = 20;

export const block: NodeShape = {
  category: "node",
  bounds: (p) => [num(p, "width", 1), num(p, "height", 1), num(p, "depth", 1)],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floors = Math.max(1, Math.min(MAX_FLOORS, Math.round(num(p, "floors", 1))));
    const fill = Math.min(1, Math.max(0, num(p, "fill", 1)));
    const finish = nodeFinish(p, ctx);
    const out = group(halo(new THREE.BoxGeometry(w, h, d), p));
    const gap = Math.min(GAP, h / floors / 5);
    const storey = (h - gap * (floors - 1)) / floors;
    const level = h * fill;
    // Clear floors: the same colour, nearly transparent, outline kept.
    const glass = fill < 1 ? ctx.finish(str(p, "surface", "solid"), str(p, "color", "#888888"), num(p, "opacity", 1) * 0.14) : finish;
    const slab = new THREE.BoxGeometry(w, storey, d);
    for (let i = 0; i < floors; i++) {
      const y0 = i * (storey + gap);
      const y = y0 + storey / 2 - h / 2;
      if (y0 + storey <= level + 1e-6) {
        out.add(at(part(slab, finish), 0, y, 0));
        continue;
      }
      out.add(at(part(slab, glass), 0, y, 0));
      if (level > y0) {
        // The part of this floor below the level, a touch inset so it reads as contents.
        const filled = level - y0;
        out.add(at(part(new THREE.BoxGeometry(w * 0.94, filled, d * 0.94), finish, false), 0, y0 + filled / 2 - h / 2, 0));
      }
    }
    return out;
  },
};
