// A way in: an API surface, a pipe, a CLI. One arch per lane (`lanes`), so the
// number of openings counts the resource groups or commands it offers.
// Neighbouring arches share their posts.
import * as THREE from "three";
import { at, group, nodeFinish, part } from "../kit";
import { num, type NodeShape } from "../types";

const DEPTH = 0.45;

export const gate: NodeShape = {
  category: "node",
  bounds: (p) => [num(p, "width", 1.5), num(p, "height", 1.5), DEPTH],
  build(p, ctx) {
    const w = num(p, "width", 1.5);
    const h = num(p, "height", 1.5);
    const lanes = Math.max(1, Math.round(num(p, "lanes", 1)));
    const finish = nodeFinish(p, ctx);
    const lane = w / lanes;
    const tube = Math.min(0.1, lane * 0.12, h * 0.08);
    const radius = lane / 2 - tube;
    // A wide lane on a low gate gets a flattened arch, never one taller than 60% of the gate.
    const rise = Math.min(radius + tube, h * 0.6);
    const springing = h - rise; // Where each arch starts to curve.
    const arch = new THREE.TorusGeometry(radius, tube, 10, 28, Math.PI);
    arch.scale(1, rise / (radius + tube), 1);
    const out = group();
    for (let i = 0; i < lanes; i++) {
      out.add(at(part(arch, finish, false), -w / 2 + lane * (i + 0.5), springing - h / 2, 0));
    }
    const post = new THREE.BoxGeometry(tube * 2, springing, tube * 2.4);
    for (let i = 0; i <= lanes; i++) {
      out.add(at(part(post, finish), -w / 2 + tube + (w - tube * 2) * (i / lanes), springing / 2 - h / 2, 0));
    }
    return out;
  },
};
