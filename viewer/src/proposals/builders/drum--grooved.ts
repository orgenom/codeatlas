// Proposal drum--grooved for `drum`. On promotion this line goes and the file becomes src/shapes/core/drum.ts.
// A place where state lives. One turned profile: each band is a groove cut
// into the body, and the top has a rounded lip. One mesh, one draw call.
import * as THREE from "three";
import { halo, group, nodeFinish, part } from "../../shapes/kit";
import { num, type NodeShape } from "../../shapes/types";

/** The half-profile, bottom to top, that the lathe turns around the y axis. */
function profile(r: number, h: number, bands: number): THREE.Vector2[] {
  const lip = Math.min(0.08, r * 0.1, h * 0.1);
  const slot = h / (bands + 1);
  const half = Math.min(0.07, slot * 0.2); // Half the groove's height.
  const depth = Math.min(0.12, r * 0.11);
  const points = [new THREE.Vector2(0, -h / 2), new THREE.Vector2(r - lip, -h / 2), new THREE.Vector2(r, -h / 2 + lip)];
  for (let i = 1; i <= bands; i++) {
    const y = -h / 2 + slot * i;
    points.push(
      new THREE.Vector2(r, y - half),
      new THREE.Vector2(r - depth, y - half * 0.35),
      new THREE.Vector2(r - depth, y + half * 0.35),
      new THREE.Vector2(r, y + half),
    );
  }
  points.push(new THREE.Vector2(r, h / 2 - lip), new THREE.Vector2(r - lip, h / 2), new THREE.Vector2(0, h / 2));
  return points;
}

export const builder: NodeShape = {
  category: "node",
  bounds: (p) => [num(p, "radius", 1) * 2, num(p, "height", 1), num(p, "radius", 1) * 2],
  build(p, ctx) {
    const r = num(p, "radius", 1);
    const h = num(p, "height", 1);
    const bands = Math.max(1, Math.round(num(p, "bands", 1)));
    const body = new THREE.LatheGeometry(profile(r, h, bands), 32);
    return group(part(body, nodeFinish(p, ctx)), halo(body, p));
  },
};
