// Proposal orb--cloud for `orb`. On promotion this line goes and the file becomes src/shapes/core/orb.ts.
// Something outside your control: somebody else's cloud. A few overlapping
// puffs merged into one mesh, inside the same box as the orb, so layouts do
// not move. `ring` keeps its meaning: an orbit for much-used services.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { group, halo, nodeFinish, part } from "../../shapes/kit";
import { flag, num, type NodeShape } from "../../shapes/types";

/** Puffs as [x, y, z, radius, flatten] in units of the orb's radius. */
const PUFFS: [number, number, number, number, number][] = [
  [0, 0.2, 0, 0.58, 1],
  [-0.55, -0.05, 0.05, 0.42, 1],
  [0.52, 0, -0.02, 0.46, 1],
  [0.12, 0.08, -0.32, 0.44, 1],
  [-0.18, -0.02, 0.3, 0.4, 1],
  [0, -0.26, 0, 0.9, 0.36], // The flat underside.
];

export const builder: NodeShape = {
  category: "node",
  bounds: (p) => {
    const r = num(p, "radius", 1);
    const wide = flag(p, "ring") ? r * 3 : r * 2;
    return [wide, r * 2, wide];
  },
  build(p, ctx) {
    const r = num(p, "radius", 1);
    const finish = nodeFinish(p, ctx);
    const top = Math.max(...PUFFS.map(([, y, , s, f]) => y + s * f));
    const bottom = Math.min(...PUFFS.map(([, y, , s, f]) => y - s * f));
    const lift = -(top + bottom) / 2; // Centre the cloud on the origin.
    const pieces = PUFFS.map(([x, y, z, s, f]) => {
      const puff = new THREE.IcosahedronGeometry(r * s, 2);
      puff.scale(1, f, 1);
      puff.translate(r * x, r * (y + lift), r * z);
      return puff;
    });
    const body = mergeGeometries(pieces)!;
    for (const g of pieces) g.dispose();
    const out = group(part(body, finish, false), halo(body, p));
    if (flag(p, "ring")) {
      const orbit = part(new THREE.TorusGeometry(r * 1.42, r * 0.045, 6, 48), finish, false);
      orbit.rotation.set(Math.PI / 2 - 0.25, 0.2, 0);
      out.add(orbit);
    }
    return out;
  },
};
