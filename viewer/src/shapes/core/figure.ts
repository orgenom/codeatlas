// Someone who uses the system: a flat cut-out person on a round base, like a
// street map's figure. The only shape that reads as "not code". The cut-out
// turns to face the camera as it moves, so it reads from any side; the base
// stays put and marks where the person stands.
import * as THREE from "three";
import { at, group, halo, nodeFinish, part } from "../kit";
import { num, str, type NodeShape } from "../types";
import { mixHex } from "../../style/themes";

const THICK = 0.06;
const want = new THREE.Quaternion();
const parent = new THREE.Quaternion();
const here = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/** The person's outline: a body widening to the feet, and a round head. The story walker uses it too. */
export function silhouette(h: number): THREE.ExtrudeGeometry {
  // One geometry per height, so every person that tall is the same draw. Never change it in place.
  const key = Math.round(h * 1000);
  let made = cut.get(key);
  if (!made) {
    made = outline(h);
    made.userData.shared = true;
    cut.set(key, made);
  }
  return made;
}
const cut = new Map<number, THREE.ExtrudeGeometry>();

function outline(h: number): THREE.ExtrudeGeometry {
  const body = new THREE.Shape();
  body.moveTo(-0.22 * h, 0.04 * h);
  body.lineTo(-0.15 * h, 0.6 * h);
  body.quadraticCurveTo(0, 0.7 * h, 0.15 * h, 0.6 * h);
  body.lineTo(0.22 * h, 0.04 * h);
  body.closePath();
  const head = new THREE.Shape();
  head.absarc(0, 0.8 * h, 0.13 * h, 0, Math.PI * 2, false);
  const g = new THREE.ExtrudeGeometry([body, head], {
    depth: THICK,
    bevelEnabled: true,
    bevelSize: 0.015,
    bevelThickness: 0.015,
    bevelSegments: 2,
  });
  g.translate(0, -h / 2, -THICK / 2);
  return g;
}

export const figure: NodeShape = {
  category: "node",
  bounds: (p) => {
    const h = num(p, "height", 1.6);
    return [h * 0.56, h, h * 0.56];
  },
  build(p, ctx) {
    const h = num(p, "height", 1.6);
    const finish = nodeFinish(p, ctx);
    const shape = silhouette(h);
    // No outline: it would lag a frame behind the turn.
    const person = part(shape, finish, false);
    // Turn to the camera just before drawing, around the vertical only. Drawn as copies, the scene
    // does the turning instead (`billboard`).
    person.userData.billboard = true;
    person.onBeforeRender = (_r, _s, camera) => {
      person.parent?.getWorldQuaternion(parent);
      person.getWorldPosition(here);
      const yaw = Math.atan2(camera.position.x - here.x, camera.position.z - here.z);
      want.setFromAxisAngle(UP, yaw);
      person.quaternion.copy(parent.invert().multiply(want));
      person.updateMatrixWorld();
    };
    const base = ctx.finish(str(p, "surface", "solid"), mixHex(str(p, "color", "#888888"), ctx.theme.tokens.ink ?? "#ffffff", 0.25), num(p, "opacity", 1));
    const glow = halo(shape, p);
    if (glow) person.add(glow); // The glow turns with the person.
    return group(
      person,
      at(part(new THREE.CylinderGeometry(h * 0.26, h * 0.28, 0.05, 28), base), 0, -h / 2 + 0.025, 0),
    );
  },
};
