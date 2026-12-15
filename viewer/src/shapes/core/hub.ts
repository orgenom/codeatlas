// A coordinator many things route through: a dispatcher, a bus, a mediator.
// Drawn as a railway turntable: one rail per connection (`spokes`), and a lit
// bridge that swings from rail to rail. `speed` is how often it dispatches,
// so a busy hub visibly turns and a quiet one barely moves; 0, the default
// when nothing measured it, holds it still.
import * as THREE from "three";
import { at, group, halo, nodeFinish, part } from "../kit";
import { num, str, type NodeShape } from "../types";
import { mixHex } from "../../style/themes";

export const hub: NodeShape = {
  category: "node",
  bounds: (p) => {
    const s = num(p, "size", 1);
    return [s * 1.8, s * 0.36, s * 1.8];
  },
  build(p, ctx) {
    const s = num(p, "size", 1);
    const spokes = Math.max(3, Math.round(num(p, "spokes", 6)));
    const speed = num(p, "speed", 0);
    const color = str(p, "color", "#888888");
    const finish = nodeFinish(p, ctx);
    const bottom = -s * 0.18;
    const deck = new THREE.CylinderGeometry(s * 0.85, s * 0.9, s * 0.12, 48);
    const out = group(
      at(part(deck, finish), 0, bottom + s * 0.06, 0),
      at(halo(deck, p) ?? new THREE.Group(), 0, bottom + s * 0.06, 0),
      at(part(new THREE.CylinderGeometry(s * 0.2, s * 0.2, s * 0.24, 24), finish), 0, bottom + s * 0.12, 0),
    );
    const rails = ctx.finish("solid", mixHex(color, ctx.theme.tokens.ink ?? "#ffffff", 0.4), num(p, "opacity", 1));
    const rail = new THREE.BoxGeometry(s * 0.5, s * 0.02, s * 0.06);
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * Math.PI * 2;
      const r = at(part(rail, rails, false), Math.cos(a) * s * 0.55, bottom + s * 0.13, Math.sin(a) * s * 0.55);
      r.rotation.y = -a;
      out.add(r);
    }
    // The bridge glows, so it is the one moving thing you notice.
    const bridge = at(
      part(new THREE.BoxGeometry(s * 1.5, s * 0.05, s * 0.14), ctx.finish("solid", mixHex(color, "#ffffff", 0.3), num(p, "opacity", 1), 1), false),
      0,
      bottom + s * 0.17,
      0,
    );
    out.add(bridge);
    // It rests on a rail, swings to the next, rests again: one move per dispatch. Still when nothing measured it.
    if (speed > 0)
      out.userData.tick = (t: number) => {
        const beat = t * speed;
        const step = Math.floor(beat);
        const swing = Math.min(1, (beat - step) * 2.5);
        bridge.rotation.y = -((step + swing) / spokes) * Math.PI * 2;
      };
    return out;
  },
};
