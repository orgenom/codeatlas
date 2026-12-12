// Proposal drum--platters for `drum`. On promotion this line goes and the file becomes src/shapes/core/drum.ts.
// A place where state lives, drawn as the familiar database symbol: a stack of
// platters on a spindle. `bands` is the number of gaps, so one per schema still
// counts. Everything is merged into one geometry: one draw call for any bands.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { group, halo, nodeFinish, part } from "../../shapes/kit";
import { num, type NodeShape } from "../../shapes/types";

function platter(r: number, h: number): THREE.BufferGeometry {
  const b = Math.min(h * 0.3, r * 0.08);
  const points = [
    [0, -h / 2],
    [r - b, -h / 2],
    [r, -h / 2 + b],
    [r, h / 2 - b],
    [r - b, h / 2],
    [0, h / 2],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  return new THREE.LatheGeometry(points, 28);
}

export const builder: NodeShape = {
  category: "node",
  bounds: (p) => [num(p, "radius", 1) * 2, num(p, "height", 1), num(p, "radius", 1) * 2],
  build(p, ctx) {
    const r = num(p, "radius", 1);
    const h = num(p, "height", 1);
    const bands = Math.max(1, Math.round(num(p, "bands", 1)));
    const count = bands + 1;
    const gap = Math.min(0.09, (h * 0.35) / bands);
    const thick = (h - gap * bands) / count;
    const pieces: THREE.BufferGeometry[] = [];
    for (let i = 0; i < count; i++) {
      const disc = platter(r, thick);
      disc.translate(0, -h / 2 + thick / 2 + i * (thick + gap), 0);
      pieces.push(disc);
    }
    // The spindle shows in the gaps and keeps the stack one thing to point at.
    const spindle = new THREE.CylinderGeometry(r * 0.72, r * 0.72, h - thick, 28, 1, true);
    pieces.push(spindle);
    // Every piece is indexed with position, normal and uv, so they merge as they are.
    const body = mergeGeometries(pieces)!;
    for (const g of pieces) g.dispose();
    return group(part(body, nodeFinish(p, ctx)), halo(body, p));
  },
};

