// Proposal beacon--lighthouse for `beacon`. On promotion this line goes and the file becomes src/shapes/core/beacon.ts.
// An entry point: where things come in from outside. A tapered tower, a
// gallery, a lamp room and a cap; the lamp's beam turns at `pulse_rate`.
// Every solid part takes the theme's finish, so surfaces and themes apply.
import * as THREE from "three";
import { at, group, nodeFinish, part } from "../../shapes/kit";
import { num, str, type NodeShape } from "../../shapes/types";

const WIDTH = 0.6;

export const builder: NodeShape = {
  category: "node",
  bounds: (p) => [WIDTH, num(p, "height", 2), WIDTH],
  build(p, ctx) {
    const h = num(p, "height", 2);
    const rate = num(p, "pulse_rate", 1);
    const finish = nodeFinish(p, ctx);
    // The head keeps its size on a tall tower and shrinks on a short one.
    const u = Math.min(0.62, h * 0.32);
    const gallery = u * 0.1;
    const room = u * 0.42;
    const cap = u * 0.36;
    const tower = h - gallery - room - cap;
    const base = -h / 2;
    const lampFinish = ctx.finish(
      str(p, "surface", "solid"),
      str(p, "color", "#888888"),
      num(p, "opacity", 1),
      Math.max(0.85, num(p, "emphasis", 0)),
    );
    const lamp = part(new THREE.CylinderGeometry(WIDTH * 0.22, WIDTH * 0.22, room, 10), lampFinish);
    const out = group(
      at(part(new THREE.CylinderGeometry(WIDTH * 0.27, WIDTH * 0.45, tower, 14), finish), 0, base + tower / 2, 0),
      at(part(new THREE.CylinderGeometry(WIDTH * 0.5, WIDTH * 0.5, gallery, 14), finish), 0, base + tower + gallery / 2, 0),
      at(lamp, 0, base + tower + gallery + room / 2, 0),
      at(part(new THREE.ConeGeometry(WIDTH * 0.32, cap, 10), finish), 0, base + tower + gallery + room + cap / 2, 0),
    );
    // The beam is decoration: it shows the beat, it is not a part to pick.
    const reach = WIDTH * 1.4;
    const beamGeometry = new THREE.ConeGeometry(room * 0.45, reach, 12, 1, true);
    beamGeometry.rotateZ(Math.PI / 2);
    beamGeometry.translate(reach / 2, 0, 0);
    const beam = new THREE.Mesh(
      beamGeometry,
      new THREE.MeshBasicMaterial({
        color: str(p, "color", "#888888"),
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      }),
    );
    beam.userData.decoration = true;
    out.add(at(beam, 0, base + tower + gallery + room / 2, 0));
    const glow = (lamp as THREE.Mesh).material as THREE.MeshStandardMaterial;
    const resting = glow.emissiveIntensity;
    out.userData.tick = (t: number) => {
      beam.rotation.y = -t * rate * Math.PI;
      if (glow.isMeshStandardMaterial) glow.emissiveIntensity = resting * (0.75 + 0.25 * Math.sin(t * rate * Math.PI * 2));
    };
    return out;
  },
};
