// Proposal gate--portal for `gate`. On promotion this line goes and the file becomes src/shapes/core/gate.ts.
// A way in: a wall with a doorway per lane, cut as one outline and extruded,
// so it is one mesh however many lanes. `arched` rounds the tops of the doors.
import * as THREE from "three";
import { group, halo, nodeFinish, part } from "../../shapes/kit";
import { flag, num, type NodeShape } from "../../shapes/types";

const DEPTH = 0.45;

/** The wall's outline: along the bottom, up and over each doorway, then round the top. */
function outline(w: number, h: number, lanes: number, arched: boolean): THREE.Shape {
  const pillar = Math.min(0.22, w / (lanes * 3 + 1));
  const beam = Math.min(0.28, h * 0.22);
  const door = (w - pillar * (lanes + 1)) / lanes;
  const tall = h - beam;
  const rise = arched ? Math.min(door / 2, tall * 0.6) : 0;
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2, -h / 2);
  for (let i = 0; i < lanes; i++) {
    const left = -w / 2 + pillar + i * (door + pillar);
    const spring = -h / 2 + tall - rise;
    shape.lineTo(left, -h / 2);
    shape.lineTo(left, spring);
    if (arched) shape.absellipse(left + door / 2, spring, door / 2, rise, Math.PI, 0, true, 0);
    else shape.lineTo(left + door, spring);
    shape.lineTo(left + door, -h / 2);
  }
  shape.lineTo(w / 2, -h / 2);
  shape.lineTo(w / 2, h / 2);
  shape.lineTo(-w / 2, h / 2);
  shape.closePath();
  return shape;
}

export const builder: NodeShape = {
  category: "node",
  bounds: (p) => [num(p, "width", 1.5), num(p, "height", 1.5), DEPTH],
  build(p, ctx) {
    const w = num(p, "width", 1.5);
    const h = num(p, "height", 1.5);
    const lanes = Math.max(1, Math.round(num(p, "lanes", 1)));
    // `arched` is on unless an atlas turns it off.
    const arched = p.arched === undefined ? true : flag(p, "arched");
    const wall = new THREE.ExtrudeGeometry(outline(w, h, lanes, arched), { depth: DEPTH, bevelEnabled: false, curveSegments: 8 });
    wall.translate(0, 0, -DEPTH / 2);
    return group(part(wall, nodeFinish(p, ctx)), halo(wall, p));
  },
};
