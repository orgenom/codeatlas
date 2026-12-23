// A part drawn larger or lower than its shape draws itself. `grow` makes the whole part bigger and `tall` only its
// height, so a layout can set parts apart (view/standout.ts) without every shape learning how. The layout measures
// `bounds`, so a bigger part is given bigger room.
import * as THREE from "three";
import { num, shapes, type NodeShape, type Params } from "./types";

/** How much wider and deeper, and how much higher, a part is drawn than its shape says. */
export function scaleOf(p: Params): [across: number, up: number] {
  const grow = num(p, "grow", 1);
  return [grow, grow * num(p, "tall", 1)];
}

export function scaled(shape: NodeShape): NodeShape {
  return {
    ...shape,
    bounds(p) {
      const [w, h, d] = shape.bounds(p);
      const [across, up] = scaleOf(p);
      return [w * across, h * up, d * across];
    },
    build(p, ctx) {
      const built = shape.build(p, ctx);
      const [across, up] = scaleOf(p);
      if (across === 1 && up === 1) return built;
      const out = new THREE.Group();
      out.userData = built.userData;
      const inner = new THREE.Group();
      inner.scale.set(across, up, across);
      inner.add(built);
      out.add(inner);
      return out;
    },
  };
}

/** Let these registered parts be drawn larger or lower. Ones that are not node shapes are left alone. */
export function scaleParts(names: readonly string[]): void {
  for (const name of names) {
    const shape = shapes.get(name);
    if (shape?.category === "node") shapes.register(name, scaled(shape));
  }
}
