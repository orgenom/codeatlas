// Proposal orb--faceted for `orb`. On promotion this line goes and the file becomes src/shapes/core/orb.ts.
// Something outside your control, as a faceted ball. Real facets give a real
// outline (the core orb fakes one with latitude lines) and cost a fraction of
// a smooth sphere's triangles. `detail` trades triangles for roundness.
import * as THREE from "three";
import { group, halo, nodeFinish, part } from "../../shapes/kit";
import { flag, num, type NodeShape } from "../../shapes/types";

export const builder: NodeShape = {
  category: "node",
  bounds: (p) => {
    const r = num(p, "radius", 1);
    const wide = flag(p, "ring") ? r * 3 : r * 2;
    return [wide, r * 2, wide];
  },
  build(p, ctx) {
    const r = num(p, "radius", 1);
    const detail = Math.max(0, Math.min(3, Math.round(num(p, "detail", 1))));
    const finish = nodeFinish(p, ctx);
    const ball = new THREE.IcosahedronGeometry(r, detail);
    ball.computeVertexNormals(); // Non-indexed, so this gives flat facets.
    const out = group(part(ball, finish, false), halo(ball, p));
    if (finish.edge) {
      // Every facet edge, not only the sharp ones: the facets are the look.
      (out.children[0] as THREE.Mesh).add(new THREE.LineSegments(new THREE.EdgesGeometry(ball, 1), finish.edge));
    }
    if (flag(p, "ring")) {
      const orbit = part(new THREE.TorusGeometry(r * 1.42, r * 0.045, 6, 48), finish, false);
      orbit.rotation.set(Math.PI / 2 - 0.35, 0.2, 0);
      out.add(orbit);
    }
    return out;
  },
};
