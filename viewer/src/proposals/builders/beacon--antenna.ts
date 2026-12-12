// Proposal beacon--antenna for `beacon`. On promotion this line goes and the file becomes src/shapes/core/beacon.ts.
// A thing that runs on its own schedule: a mast that sends out a ring on every
// beat of `pulse_rate`. The mast, its foot and the emitter are the body and
// take the theme's finish; the rings are decoration that grows and fades.
import * as THREE from "three";
import { at, group, nodeFinish, part } from "../../shapes/kit";
import { num, str, type NodeShape } from "../../shapes/types";

const WIDTH = 0.6;
const RINGS = 2;

export const builder: NodeShape = {
  category: "node",
  bounds: (p) => [WIDTH, num(p, "height", 2), WIDTH],
  build(p, ctx) {
    const h = num(p, "height", 2);
    const rate = num(p, "pulse_rate", 1);
    const finish = nodeFinish(p, ctx);
    const foot = Math.min(0.1, h * 0.08);
    const emitter = Math.min(0.11, h * 0.1);
    const mast = h - foot - emitter * 2;
    const top = h / 2 - emitter;
    const emitterFinish = ctx.finish(
      str(p, "surface", "solid"),
      str(p, "color", "#888888"),
      num(p, "opacity", 1),
      Math.max(0.85, num(p, "emphasis", 0)),
    );
    const out = group(
      at(part(new THREE.CylinderGeometry(WIDTH * 0.42, WIDTH * 0.5, foot, 6), finish), 0, -h / 2 + foot / 2, 0),
      at(part(new THREE.CylinderGeometry(WIDTH * 0.035, WIDTH * 0.11, mast, 6), finish), 0, -h / 2 + foot + mast / 2, 0),
      at(part(new THREE.IcosahedronGeometry(emitter, 1), emitterFinish, false), 0, top, 0),
    );
    const ringGeometry = new THREE.TorusGeometry(WIDTH / 2, 0.012, 3, 32);
    ringGeometry.rotateX(Math.PI / 2);
    const rings: THREE.Mesh[] = [];
    for (let i = 0; i < RINGS; i++) {
      const ring = new THREE.Mesh(
        ringGeometry,
        new THREE.MeshBasicMaterial({
          color: str(p, "color", "#888888"),
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      ring.userData.decoration = true;
      rings.push(at(ring, 0, top, 0));
      out.add(ring);
    }
    out.userData.tick = (t: number) => {
      rings.forEach((ring, i) => {
        const phase = (t * rate + i / RINGS) % 1; // 0 at the emitter, 1 at the edge of the box.
        ring.scale.setScalar(0.15 + phase * 0.85);
        (ring.material as THREE.MeshBasicMaterial).opacity = 0.7 * (1 - phase);
      });
    };
    out.userData.tick(0);
    return out;
  },
};
