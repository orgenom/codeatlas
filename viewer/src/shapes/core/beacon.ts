// An entry point, or a thing that runs on its own schedule: a lighthouse whose
// beam sweeps round once per run (`pulse_rate` runs per second at normal
// speed). A fast sweep is a busy entry point; a slow one, an hourly job.
import * as THREE from "three";
import { at, group, nodeFinish, part } from "../kit";
import { num, str, type NodeShape } from "../types";

const WIDTH = 0.6;

export const beacon: NodeShape = {
  category: "node",
  bounds: (p) => [WIDTH, num(p, "height", 2), WIDTH],
  build(p, ctx) {
    const h = num(p, "height", 2);
    const rate = num(p, "pulse_rate", 1);
    const color = str(p, "color", "#888888");
    const finish = nodeFinish(p, ctx);
    const tower = h * 0.78;
    const room = h * 0.12;
    const cap = h - tower - room;
    const base = -h / 2;
    const lamp = ctx.finish("solid", color, 0.4, 1); // The lamp room: glass that glows.
    const out = group(
      at(part(new THREE.CylinderGeometry(WIDTH * 0.3, WIDTH * 0.5, tower, 16), finish), 0, base + tower / 2, 0),
      at(part(new THREE.CylinderGeometry(WIDTH * 0.36, WIDTH * 0.36, room, 16), lamp), 0, base + tower + room / 2, 0),
      at(part(new THREE.ConeGeometry(WIDTH * 0.42, cap, 16), finish), 0, base + tower + room + cap / 2, 0),
    );
    // The beam reaches past the bounds, so it is decoration: not picked, hidden as glass.
    const reach = Math.max(1.2, h * 0.7);
    const cone = new THREE.ConeGeometry(WIDTH * 0.45, reach, 24, 1, true);
    cone.rotateZ(Math.PI / 2);
    cone.translate(reach / 2, 0, 0);
    const beam = new THREE.Mesh(
      cone,
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: ctx.theme.dark ? THREE.AdditiveBlending : THREE.NormalBlending,
      }),
    );
    beam.userData.decoration = true;
    out.add(at(beam, 0, base + tower + room / 2, 0));
    out.userData.tick = (t: number) => {
      beam.rotation.y = t * rate * Math.PI * 2;
    };
    return out;
  },
};
