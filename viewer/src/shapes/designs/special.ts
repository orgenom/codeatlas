// The designs for the special parts: what an agent, a model, a chat bot, a queue, a gateway, a plugin host and an auth
// part look like, on every layout. Each fills the part's own room (circuit/roles.ts and factory/roles.ts say how big).
import * as THREE from "three";
import { at } from "../kit";
import type { Finish } from "../surfaces";
import type { Design } from "./kit";
import { designs } from "./registry";

type P3 = [number, number, number];

/** An AI agent: a tall, slim humanoid frame with a V-fin head, chest vents, a backpack of thrusters and a lit blade. */
const agent: Design = (k) => {
  k.pad(0.04, 0.8);
  for (const sx of [-1, 1]) {
    const x = sx * 0.12;
    k.box(k.dark, 0.14, 0.06, 0.24, x, 0.04, 0.03, true);
    k.box(k.body, 0.11, 0.26, 0.13, x, 0.08, 0, true);
    k.box(k.metal, 0.1, 0.08, 0.04, x, 0.28, 0.07);
    k.box(k.dark, 0.1, 0.18, 0.11, x * 0.92, 0.34, 0, true);
    k.box(k.body, 0.14, 0.12, 0.16, sx * 0.26, 0.68, 0, true);
    k.box(k.dark, 0.08, 0.24, 0.09, sx * 0.27, 0.43, 0, true);
    k.box(k.metal2, 0.08, 0.07, 0.08, sx * 0.27, 0.36, 0.01);
    k.box(k.glow(undefined, 0.9), 0.07, 0.04, 0.01, sx * 0.08, 0.7, 0.115);
    k.cyl(k.metal2, 0.035, 0.08, sx * 0.07, 0.5, -0.2, { r2: 0.045 });
    k.box(k.metal, 0.13, 0.018, 0.012, sx * 0.06, 0.9, 0.055).rotation.z = sx * 0.55;
  }
  k.box(k.body, 0.32, 0.08, 0.2, 0, 0.5, 0, true);
  k.box(k.metal2, 0.18, 0.08, 0.14, 0, 0.56, 0);
  k.box(k.body, 0.36, 0.2, 0.22, 0, 0.62, 0, true);
  k.box(k.dark, 0.24, 0.2, 0.1, 0, 0.58, -0.15, true);
  k.box(k.dark, 0.1, 0.1, 0.1, 0, 0.82, 0, true);
  k.box(k.glow(), 0.08, 0.022, 0.01, 0, 0.86, 0.055);
  const blade = k.box(k.glow(), 0.025, 0.36, 0.025, 0.3, 0.3, 0.16);
  blade.rotation.x = 0.9;
};

/** A chat bot: the agent drawn a little smaller and to the left, a speech bubble with three dots over its shoulder. */
const bot: Design = (k) => {
  agent(k);
  const robot = new THREE.Group();
  robot.add(...k.out.children);
  // Scaled about the part's centre, so lift it back onto the floor and step it left.
  robot.scale.setScalar(0.78);
  robot.position.set(-0.17, (-k.h / 2) * (1 - 0.78), 0);
  k.out.add(robot);
  const white = k.tint("#eef2f7");
  const y = 0.62;
  k.box(white, 0.42, 0.24, 0.07, 0.3, y, 0.05, true);
  k.box(white, 0.06, 0.06, 0.07, 0.17, y - 0.04, 0.05).rotation.z = 0.7;
  for (const dx of [-0.11, 0, 0.11]) k.ball(k.glow(), 0.03, 0.3 + dx, y + 0.09, 0.075);
};

/** A model: a brain under a glass dome. Two folded hemispheres, temporal lobes, the cerebellum and stem, a few lit sparks. */
const model: Design = (k) => {
  k.pad(0.08, 0.9);
  k.cyl(k.metal, 0.42, 0.06, 0, 0.08, 0);
  k.cyl(k.metal2, 0.05, 0.12, 0, 0.12, -0.06, { r2: 0.035 });
  const tissue = k.tint("#d9a0a4");
  const fold = k.tint("#9c5a63");
  const floor = -k.h / 2;
  /** An ellipsoid with its surface rippled into folds: `seed` keeps each piece's ripples its own. */
  const lobe = (f: Finish, r: P3, c: P3, seed: number, bump = 0.05) => {
    const g = new THREE.SphereGeometry(1, 40, 28);
    const pos = g.attributes.position!;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const ripple = Math.sin(v.x * 11 + seed) * Math.sin(v.y * 13 + seed * 2) * Math.sin(v.z * 9 + seed * 3);
      v.multiplyScalar(1 + bump * ripple).multiply(new THREE.Vector3(...r));
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    k.out.add(at(new THREE.Mesh(g, f.fill), c[0], floor + c[1], c[2]));
  };
  const centre = 0.34;
  const R: P3 = [0.14, 0.15, 0.25];
  for (const sx of [-1, 1]) {
    const cx = sx * 0.085;
    lobe(tissue, R, [cx, centre, 0.02], sx * 1.3);
    lobe(tissue, [0.07, 0.065, 0.14], [sx * 0.15, centre - 0.09, 0.05], sx * 2.1, 0.07);
    // Sulci: dark grooves running from the top of the hemisphere down its side, each with its own wiggle.
    for (let i = 0; i < 9; i++) {
      const z0 = -0.85 + i * 0.21;
      const pts: THREE.Vector3[] = [];
      for (let t = 0; t <= 1.0001; t += 0.1) {
        const a = 0.08 + t * Math.PI * 0.55;
        const n = new THREE.Vector3(sx * Math.sin(a), Math.cos(a), z0 + 0.09 * Math.sin(t * 8 + i * 1.7 + sx)).normalize();
        pts.push(new THREE.Vector3(cx + n.x * R[0] * 1.03, floor + centre + n.y * R[1] * 1.03, 0.02 + n.z * R[2] * 1.03));
      }
      const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.007, 5, false);
      k.out.add(new THREE.Mesh(tube, fold.fill));
    }
  }
  // The cleft between the hemispheres, then the cerebellum's folia and the stem under the back.
  k.box(fold, 0.012, 0.05, 0.46, 0, centre + 0.1, 0.02);
  lobe(tissue, [0.13, 0.065, 0.08], [0, centre - 0.12, -0.17], 4.2, 0.03);
  for (let i = 0; i < 4; i++) k.ring(fold, 0.1 - Math.abs(i - 1.5) * 0.012, 0.005, 0, centre - 0.16 + i * 0.025, -0.17, "y");
  k.cyl(tissue, 0.035, 0.12, 0, centre - 0.25, -0.1, { r2: 0.045 });
  for (const [x, y, z] of [[-0.1, 0.47, 0.12], [0.12, 0.43, -0.05], [0.04, 0.48, -0.14], [-0.14, 0.36, -0.08]] as P3[]) k.ball(k.glow(), 0.018, x, y, z);
  k.ball(k.glow(k.accent, 0.16), 0.4, 0, 0.1, 0, 28);
};

/** A queue or an event bus: a short conveyor with parcels waiting their turn. */
const queue: Design = (k) => {
  k.pad(0.04, 0.95);
  k.box(k.ink, k.w * 0.9, 0.06, k.d * 0.5, 0, 0.12, 0);
  for (let i = 0; i < 6; i++) k.cyl(k.metal2, 0.04, k.d * 0.52, -0.6 + i * 0.24, 0.1, 0, { axis: "z" });
  for (const x of [-0.55, 0.55]) k.box(k.metal, 0.05, 0.12, k.d * 0.5, x * k.w * 0.85, 0.04, 0);
  [-0.45, -0.15, 0.15].forEach((x, i) => k.box(k.body, 0.2, 0.14 + i * 0.03, 0.22, x, 0.18, 0, true));
  k.box(k.glow(), 0.05, 0.05, 0.05, 0.6, 0.2, 0.2);
};

/** A gateway or a proxy: a turnstile, three arms and a post on each side. */
const gateway: Design = (k) => {
  k.pad(0.05, 0.95);
  k.box(k.body, 0.2, k.h * 0.6, k.d * 0.6, -0.4, 0.05, 0, true);
  k.box(k.body, 0.2, k.h * 0.6, k.d * 0.6, 0.4, 0.05, 0, true);
  k.cyl(k.metal2, 0.06, k.h * 0.55, 0, 0.05, 0);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const arm = k.box(k.metal, 0.3, 0.03, 0.03, Math.cos(a) * 0.15, k.h * 0.5, Math.sin(a) * 0.15);
    arm.rotation.y = -a;
  }
  k.box(k.glow(), 0.08, 0.05, 0.02, -0.4, k.h * 0.48, k.d * 0.31);
};

/** A plugin: a dock with a card standing in its slot. */
const plugin: Design = (k) => {
  k.pad(0.05, 0.95);
  k.box(k.dark, k.w * 0.8, 0.16, k.d * 0.6, 0, 0.05, 0, true);
  k.box(k.ink, k.w * 0.5, 0.02, 0.06, 0, 0.21, 0);
  k.box(k.body, k.w * 0.46, 0.36, 0.05, 0, 0.2, 0, true);
  for (let i = 0; i < 6; i++) k.box(k.metal, 0.04, 0.05, 0.055, -0.22 + i * 0.09, 0.2, 0);
  k.box(k.glow(), 0.05, 0.05, 0.02, k.w * 0.34, 0.12, k.d * 0.3);
};

/** Who gets in: a padlock, shackle up. */
const auth: Design = (k) => {
  k.pad(0.05, 0.75);
  k.box(k.body, 0.46, 0.32, 0.2, 0, 0.05, 0, true);
  k.ring(k.metal, 0.15, 0.04, 0, 0.37, 0, "z", Math.PI);
  for (const x of [-0.15, 0.15]) k.cyl(k.metal, 0.04, 0.05, x, 0.35, 0);
  k.ball(k.ink, 0.04, 0, 0.18, 0.09);
  k.box(k.glow(), 0.025, 0.07, 0.02, 0, 0.11, 0.1);
};

designs
  .register("agent", { accent: "#38bdf8", draw: agent })
  .register("model", { accent: "#c58cff", draw: model })
  .register("bot", { accent: "#4fd18b", draw: bot })
  .register("queue", { accent: "#a78bfa", draw: queue })
  .register("gateway", { accent: "#4fd18b", draw: gateway })
  .register("plugin", { accent: "#f59e0b", draw: plugin })
  .register("auth", { accent: "#ff6b6b", draw: auth });
