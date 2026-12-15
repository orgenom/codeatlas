// An entry point, or a thing that runs on its own schedule: a lighthouse whose
// beam points down the first belt it feeds (`heading`, set by the viewer).
// The beam never turns. Each run (`pulse_rate` runs per second at normal
// speed) the lamp flares and a pulse of light runs out along the beam to the
// floor, so you see when it runs and where the run goes. With no known
// schedule (`pulse_rate` 0, the default) it stands still and dark: nothing
// moves that does not carry data. The maintainer picked this in shape review round 8.
import * as THREE from "three";
import { at, group, nodeFinish, part } from "../kit";
import { num, str, type NodeShape } from "../types";
import { mixHex } from "../../style/themes";

const WIDTH = 0.6;
/** The beam's resting brightness, and how bright it flares on a run. */
const BEAM = [0.06, 0.26] as const;
/** Seconds a run's pulse takes to reach the floor, and the lamp's flare to fade. */
const TRAVEL = 1.2;
const FLARE = 0.5;

/** A light with a material of its own, so it can change without touching shared ones. Decoration: never picked. */
function glow(geometry: THREE.BufferGeometry, color: string, opacity: number, dark: boolean): THREE.Mesh {
  const m = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, blending: dark ? THREE.AdditiveBlending : THREE.NormalBlending }),
  );
  m.userData.decoration = true;
  return m;
}

export const beacon: NodeShape = {
  category: "node",
  bounds: (p) => [WIDTH, num(p, "height", 2), WIDTH],
  build(p, ctx) {
    const h = num(p, "height", 2);
    const rate = Math.max(0, num(p, "pulse_rate", 0));
    const color = str(p, "color", "#888888");
    const opacity = num(p, "opacity", 1);
    const finish = nodeFinish(p, ctx);
    const tower = h * 0.78;
    const room = h * 0.12;
    const cap = h - tower - room;
    const base = -h / 2;
    const lampY = base + tower + room / 2;
    const lamp = ctx.finish("solid", color, 0.4, 0.3); // The lamp room: glass, dim until a run.
    const out = group(
      at(part(new THREE.CylinderGeometry(WIDTH * 0.3, WIDTH * 0.5, tower, 16), finish), 0, base + tower / 2, 0),
      at(part(new THREE.CylinderGeometry(WIDTH * 0.36, WIDTH * 0.36, room, 16), lamp), 0, lampY, 0),
      at(part(new THREE.ConeGeometry(WIDTH * 0.42, cap, 16), finish), 0, base + tower + room + cap / 2, 0),
    );
    // The beam reaches past the bounds, so it is decoration: not picked, hidden as glass.
    const reach = Math.max(1.2, h * 0.7);
    const cone = new THREE.ConeGeometry(WIDTH * 0.45, reach, 24, 1, true);
    cone.rotateZ(Math.PI / 2);
    cone.translate(reach / 2, 0, 0);
    const beam = glow(cone, color, BEAM[0] * opacity, ctx.theme.dark);
    const aim = new THREE.Group();
    aim.rotation.y = -num(p, "heading", 0);
    aim.position.y = lampY;
    aim.add(beam);
    out.add(aim);
    if (rate <= 0) return out;

    const flare = glow(new THREE.CylinderGeometry(WIDTH * 0.4, WIDTH * 0.4, room * 1.05, 16), mixHex(color, "#ffffff", 0.3), 0, ctx.theme.dark);
    out.add(at(flare, 0, lampY, 0));
    // The run's pulse: out along the beam and down to the floor where the belt starts.
    const pulse = glow(new THREE.SphereGeometry(WIDTH * 0.14, 16, 10), mixHex(color, "#ffffff", 0.45), opacity, ctx.theme.dark);
    pulse.visible = false;
    aim.add(pulse);
    const drop = lampY - (base + WIDTH * 0.15);
    out.userData.tick = (t: number) => {
      const since = ((t * rate) % 1) / rate; // Seconds since this run began.
      const lit = Math.max(0, 1 - since / FLARE);
      (flare.material as THREE.MeshBasicMaterial).opacity = 0.8 * lit * opacity;
      (beam.material as THREE.MeshBasicMaterial).opacity = (BEAM[0] + (BEAM[1] - BEAM[0]) * Math.max(0, 1 - since / (TRAVEL * 0.8))) * opacity;
      const u = since / TRAVEL;
      pulse.visible = u < 1;
      if (u < 1) pulse.position.set(WIDTH * 0.4 + u * (reach - WIDTH * 0.4), -drop * u * u, 0);
    };
    return out;
  },
};
