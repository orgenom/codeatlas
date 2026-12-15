// Something outside your control: a third-party API, a cloud service.
//
// The shell is open wire, since you cannot see inside a service you do not
// own. A solid band round its middle carries one lit socket per `endpoints`
// you call, where belts plug in. One moon per caller (`callers`, counted by
// the viewer from incoming links when the atlas does not say) stands round it,
// so a widely used service is visibly busy; they orbit only with live calls. `ring` is kept for older atlases
// and draws nothing: the moons say the same thing.
import * as THREE from "three";
import { at, group, halo, nodeFinish, part } from "../kit";
import { num, str, type NodeShape } from "../types";
import { mixHex } from "../../style/themes";

const MAX_MOONS = 8;
const MAX_SOCKETS = 24;
/** How far moons orbit, in radii. Bounds leave room for it. */
const ORBIT = 1.7;

export const orb: NodeShape = {
  category: "node",
  bounds: (p) => {
    const r = num(p, "radius", 1);
    const wide = num(p, "callers", 0) > 0 ? r * ORBIT * 2 + r * 0.3 : r * 2;
    return [wide, r * 2, wide];
  },
  build(p, ctx) {
    const r = num(p, "radius", 1);
    const color = str(p, "color", "#888888");
    const finish = nodeFinish(p, ctx);
    const light = mixHex(color, "#ffffff", 0.5);
    const out = group();
    // A solid sphere just inside the wire: it is what gets picked and turns to glass.
    const sphere = new THREE.SphereGeometry(r * 0.98, 24, 16);
    out.add(part(sphere, ctx.finish("solid", color, 0.06 * num(p, "opacity", 1)), false));
    const glow = halo(sphere, p);
    if (glow) out.add(glow);
    if (finish.edge) out.add(new THREE.LineSegments(new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(r, 2)), finish.edge));
    out.add(part(new THREE.CylinderGeometry(r * 1.01, r * 1.01, r * 0.22, 48, 1, true), finish, false));
    const sockets = Math.max(0, Math.min(MAX_SOCKETS, Math.round(num(p, "endpoints", 0))));
    const socket = new THREE.BoxGeometry(r * 0.1, r * 0.12, r * 0.1);
    const lit = ctx.finish("solid", light, 1, 1);
    for (let i = 0; i < sockets; i++) {
      const a = (i / sockets) * Math.PI * 2;
      const s = at(part(socket, lit, false), Math.cos(a) * r * 1.03, 0, Math.sin(a) * r * 1.03);
      s.rotation.y = -a;
      out.add(s);
    }
    const callers = Math.max(0, Math.min(MAX_MOONS, Math.round(num(p, "callers", 0))));
    if (callers) {
      const moons = group();
      const moon = new THREE.SphereGeometry(r * 0.12, 16, 12);
      const moonFinish = ctx.finish("solid", light, 1, 0.3);
      for (let i = 0; i < callers; i++) {
        const a = (i / callers) * Math.PI * 2;
        moons.add(at(part(moon, moonFinish, false), Math.cos(a) * r * ORBIT, 0, Math.sin(a) * r * ORBIT));
      }
      moons.rotation.z = 0.22;
      out.add(moons);
      // The moons orbit only while live data says it is being called (`rate`); otherwise they stand still.
      if (num(p, "rate", 0) > 0)
        out.userData.tick = (t: number) => {
          moons.rotation.y = t * 0.4;
        };
    }
    return out;
  },
};
