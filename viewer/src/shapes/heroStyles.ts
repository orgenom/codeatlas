// More than one design for each special part (round 22 follow-up: "at least 5 variations per possible piece").
//
// The seven special parts (agent, model, bot, queue, gateway, plugin, auth) each had one look per layout, and the
// agent three. Here each has a set of further designs, picked per part by the `heroes` knobs (`agentStyle`,
// `modelStyle`...; view/concepts.ts). A design is drawn from a few primitives on a `Kit` that knows the part's
// size and the layout's materials, so the same design serves the circuit (dark package, gold legs) and the factory
// (concrete pad, steel), and a new one is a few lines.
//
// Every design stands inside the part's own bounds, on its floor, so changing design never moves the layout.
import * as THREE from "three";
import { at, group, halo } from "./kit";
import type { Finish } from "./surfaces";
import { num, str, type BuildContext, type Params } from "./types";

export type Hero = "agent" | "model" | "bot" | "queue" | "gateway" | "plugin" | "auth";

/** The materials a layout draws a special part in. */
export interface Palette {
  /** The pad or carrier the part stands on. */
  base: string;
  /** Legs, rails, rims: gold on the circuit, steel in the factory. */
  metal: string;
  /** A second, quieter metal: tin or dark steel. */
  metal2: string;
  /** Near-black for screens, slots and vents. */
  ink: string;
  /** The part's own colour, as the layout finishes it. */
  body(p: Params, ctx: BuildContext): Finish;
  /** The part's own colour, darkened like a moulded package. */
  bodyDark(p: Params, ctx: BuildContext): Finish;
}

/** What a design draws with: the part's size, its floor, and primitives that stand on it. `y` is up from the floor. */
export interface Kit {
  w: number;
  h: number;
  d: number;
  out: THREE.Group;
  body: Finish;
  dark: Finish;
  base: Finish;
  metal: Finish;
  metal2: Finish;
  ink: Finish;
  /** The hero's own light colour (key.ts swatch). */
  accent: string;
  glow(color?: string, opacity?: number): Finish;
  /** A plain unlit finish in any colour (a brain's pink, a bubble's white). */
  tint(color: string, metal?: boolean): Finish;
  box(f: Finish, w: number, h: number, d: number, x: number, y: number, z: number, edge?: boolean): THREE.Mesh;
  cyl(f: Finish, r: number, h: number, x: number, y: number, z: number, opts?: { r2?: number; seg?: number; axis?: "x" | "y" | "z"; edge?: boolean }): THREE.Mesh;
  ball(f: Finish, r: number, x: number, y: number, z: number, seg?: number): THREE.Mesh;
  ring(f: Finish, r: number, tube: number, x: number, y: number, z: number, axis?: "x" | "y" | "z", arc?: number): THREE.Mesh;
  cone(f: Finish, r: number, h: number, x: number, y: number, z: number, seg?: number): THREE.Mesh;
  /** The pad the part stands on, `t` thick and this share of the footprint. */
  pad(t?: number, share?: number): void;
}

const ACCENT: Record<Hero, string> = {
  agent: "#38bdf8",
  model: "#c58cff",
  bot: "#4fd18b",
  queue: "#a78bfa",
  gateway: "#4fd18b",
  plugin: "#f59e0b",
  auth: "#ff6b6b",
};

export function kitFor(accent: string, p: Params, ctx: BuildContext, size: readonly [number, number, number], palette: Palette): Kit {
  const [w, h, d] = size;
  const floor = -h / 2;
  const out = group();
  const opacity = num(p, "opacity", 1);
  const solid = (color: string, metal = false) => ctx.finish(metal ? "metal" : "solid", color, opacity);
  const add = (geometry: THREE.BufferGeometry, f: Finish, x: number, y: number, z: number, edge = false): THREE.Mesh => {
    const m = new THREE.Mesh(geometry, f.fill);
    if (edge && f.edge) m.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 28), f.edge));
    out.add(at(m, x, floor + y, z));
    return m;
  };
  const turn = (g: THREE.BufferGeometry, axis: "x" | "y" | "z") => (axis === "x" ? g.rotateZ(Math.PI / 2) : axis === "z" ? g.rotateX(Math.PI / 2) : g);
  const kit: Kit = {
    w,
    h,
    d,
    out,
    body: palette.body(p, ctx),
    dark: palette.bodyDark(p, ctx),
    base: solid(palette.base),
    metal: solid(palette.metal, true),
    metal2: solid(palette.metal2, true),
    ink: solid(palette.ink),
    accent,
    glow: (color = accent, o = 1) => ctx.finish("solid", color, o * opacity, 1),
    tint: (color, metal = false) => solid(color, metal),
    box: (f, bw, bh, bd, x, y, z, edge = false) => add(new THREE.BoxGeometry(bw, bh, bd), f, x, y + bh / 2, z, edge),
    cyl: (f, r, ch, x, y, z, o = {}) => {
      const axis = o.axis ?? "y";
      const g = turn(new THREE.CylinderGeometry(r, o.r2 ?? r, ch, o.seg ?? 18), axis);
      return add(g, f, x, y + (axis === "y" ? ch / 2 : r), z, o.edge);
    },
    ball: (f, r, x, y, z, seg = 14) => add(new THREE.SphereGeometry(r, seg, Math.max(8, Math.round(seg * 0.7))), f, x, y + r, z),
    ring: (f, r, tube, x, y, z, axis = "y", arc = Math.PI * 2) => {
      const g = new THREE.TorusGeometry(r, tube, 8, 28, arc);
      if (axis === "y") g.rotateX(Math.PI / 2);
      else if (axis === "x") g.rotateY(Math.PI / 2);
      return add(g, f, x, y, z);
    },
    cone: (f, r, ch, x, y, z, seg = 16) => add(new THREE.ConeGeometry(r, ch, seg), f, x, y + ch / 2, z),
    pad: (t = 0.08, share = 1) => void kit.box(kit.base, w * share, t, d * share, 0, 0, 0, true),
  };
  return kit;
}

export type Design = (k: Kit) => void;

// ---------------------------------------------------------------- agent: something that acts on its own
const AGENT: Record<string, Design> = {
  /** Six legs and a low domed body, a sensor bar across its front. */
  spider(k) {
    k.pad(0.06, 0.95);
    const y = 0.22;
    for (const side of [-1, 1]) {
      for (const z of [-0.28, 0, 0.28]) {
        k.box(k.metal, 0.3, 0.035, 0.035, side * 0.3, y + 0.04, z * k.d);
        k.box(k.metal, 0.035, y + 0.04, 0.035, side * 0.45, 0.06, z * k.d);
      }
    }
    k.cyl(k.body, 0.3, 0.14, 0, y, 0, { r2: 0.34, edge: true });
    k.ball(k.dark, 0.26, 0, y + 0.02, 0, 18);
    k.box(k.glow(), 0.36, 0.05, 0.04, 0, y + 0.18, 0.27);
  },
  /** A quadcopter hovering over its landing pad, rotor discs lit. */
  drone(k) {
    k.pad(0.05, 0.9);
    k.ring(k.glow(undefined, 0.6), 0.32, 0.012, 0, 0.065, 0);
    const y = k.h * 0.55;
    k.box(k.body, 0.34, 0.1, 0.34, 0, y, 0, true);
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      k.box(k.metal2, 0.05, 0.03, 0.05, x * 0.17, y + 0.05, z * 0.17);
      k.box(k.metal, 0.26, 0.025, 0.04, x * 0.27, y + 0.06, z * 0.27);
      k.cyl(k.glow(undefined, 0.45), 0.17, 0.012, x * 0.38, y + 0.1, z * 0.32, { seg: 20 });
    }
    k.ball(k.ink, 0.06, 0, y - 0.11, 0.08);
  },
  /** One great eye on a mast, watching. */
  sentinel(k) {
    k.pad(0.08, 0.8);
    k.cyl(k.dark, 0.26, 0.12, 0, 0.08, 0, { r2: 0.32, edge: true });
    k.cyl(k.metal2, 0.05, k.h * 0.34, 0, 0.2, 0);
    const y = 0.2 + k.h * 0.34;
    k.ball(k.body, 0.2, 0, y, 0, 20);
    k.cyl(k.ink, 0.1, 0.04, 0, y + 0.2, 0.17, { axis: "z" });
    k.cyl(k.glow(), 0.06, 0.05, 0, y + 0.2, 0.18, { axis: "z" });
    k.ring(k.metal, 0.22, 0.015, 0, y + 0.2, 0, "y");
  },
  /** An articulated arm reaching over its base, gripper open. */
  arm(k) {
    k.pad(0.07, 0.85);
    k.cyl(k.dark, 0.26, 0.12, -0.2, 0.07, 0, { edge: true });
    k.cyl(k.body, 0.12, 0.3, -0.2, 0.19, 0);
    k.ball(k.metal, 0.08, -0.2, 0.45, 0);
    k.box(k.body, 0.48, 0.09, 0.1, 0.02, 0.5, 0, true);
    k.ball(k.metal, 0.06, 0.26, 0.49, 0);
    k.box(k.body, 0.08, 0.26, 0.08, 0.3, 0.27, 0);
    k.box(k.metal2, 0.04, 0.12, 0.03, 0.26, 0.15, 0.05);
    k.box(k.metal2, 0.04, 0.12, 0.03, 0.34, 0.15, -0.05);
    k.box(k.glow(), 0.1, 0.03, 0.11, -0.2, 0.31, 0);
  },
  /** A tracked rover with a camera head on a neck. */
  rover(k) {
    k.pad(0.04, 0.95);
    for (const z of [-0.32, 0.32]) {
      k.box(k.ink, k.w * 0.8, 0.16, 0.16, 0, 0.05, z * k.d);
      for (let i = 0; i < 4; i++) k.cyl(k.metal2, 0.055, 0.17, -k.w * 0.3 + i * k.w * 0.2, 0.07, z * k.d, { axis: "z" });
    }
    k.box(k.body, k.w * 0.62, 0.18, k.d * 0.5, 0, 0.17, 0, true);
    k.box(k.metal, 0.04, 0.22, 0.04, 0.18, 0.35, 0);
    k.box(k.dark, 0.2, 0.12, 0.14, 0.18, 0.56, 0);
    k.box(k.glow(), 0.12, 0.05, 0.02, 0.18, 0.6, 0.075);
    k.cyl(k.metal, 0.012, 0.2, -0.22, 0.35, -0.1);
  },
};

type P3 = [number, number, number];

/** A bar from one point to another, both measured like the kit's own (y up from the floor): a limb. */
function strut(k: Kit, f: Finish, a: P3, b: P3, t: number, edge = false): THREE.Mesh {
  const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = dir.length();
  const m = k.box(f, t, len, t, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - len / 2, (a[2] + b[2]) / 2, edge);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return m;
}

/**
 * Mechs (Chris, round 22: "make an AI agent more into an actual mech robot"): piloted walking machines, each
 * facing +z with its lit cockpit or visor on the front, so an agent reads as something that acts.
 */
const MECH: Record<string, Design> = {
  /** A two-legged walker: back-bent legs, a cockpit torso, a gun arm and a missile pod on one shoulder. */
  mech(k) {
    k.pad(0.04, 0.9);
    for (const sx of [-1, 1]) {
      const x = sx * 0.2;
      k.box(k.dark, 0.2, 0.06, 0.3, x, 0.04, 0.03, true);
      k.box(k.metal2, 0.16, 0.04, 0.08, x, 0.04, 0.2);
      strut(k, k.body, [x, 0.09, 0.0], [x, 0.34, -0.08], 0.1, true);
      k.ball(k.metal, 0.06, x, 0.3, -0.08);
      strut(k, k.dark, [x, 0.36, -0.08], [x * 0.85, 0.54, 0.03], 0.11, true);
      k.box(k.metal, 0.07, 0.1, 0.03, x, 0.12, 0.07);
    }
    k.box(k.metal2, 0.42, 0.08, 0.22, 0, 0.5, 0);
    k.box(k.body, 0.5, 0.26, 0.4, 0, 0.56, 0, true);
    k.box(k.dark, 0.4, 0.07, 0.06, 0, 0.58, 0.2);
    k.box(k.glow(), 0.3, 0.08, 0.03, 0, 0.69, 0.2);
    k.box(k.ink, 0.3, 0.08, 0.03, 0, 0.62, -0.21);
    for (const sx of [-1, 1]) k.box(k.dark, 0.13, 0.14, 0.24, sx * 0.32, 0.68, 0, true);
    // Gun arm on the right, missile pod on the left shoulder.
    k.box(k.body, 0.1, 0.1, 0.16, 0.33, 0.58, 0.04, true);
    k.cyl(k.metal, 0.035, 0.32, 0.33, 0.59, 0.24, { axis: "z" });
    k.box(k.body, 0.16, 0.12, 0.2, -0.32, 0.82, -0.02, true);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) k.box(k.glow(undefined, 0.9), 0.03, 0.03, 0.01, -0.37 + i * 0.05, 0.85 + j * 0.05, 0.085);
    k.cyl(k.metal, 0.008, 0.16, 0.16, 0.82, -0.14);
  },
  /** A heavy assault mech: squat and wide, twin cannons over broad shoulders, a small armoured head. */
  assault(k) {
    k.pad(0.04, 0.95);
    for (const sx of [-1, 1]) {
      k.box(k.dark, 0.24, 0.07, 0.34, sx * 0.22, 0.04, 0.02, true);
      k.box(k.body, 0.18, 0.26, 0.24, sx * 0.22, 0.1, 0, true);
      k.box(k.metal, 0.12, 0.06, 0.02, sx * 0.22, 0.22, 0.125);
    }
    k.box(k.metal2, 0.36, 0.08, 0.24, 0, 0.34, 0);
    k.box(k.body, 0.62, 0.3, 0.44, 0, 0.4, 0, true);
    k.box(k.glow(), 0.36, 0.04, 0.02, 0, 0.56, 0.225);
    k.box(k.ink, 0.22, 0.1, 0.02, 0, 0.44, 0.225);
    k.box(k.dark, 0.18, 0.11, 0.16, 0, 0.7, 0.05, true);
    k.box(k.glow(), 0.13, 0.03, 0.01, 0, 0.75, 0.135);
    for (const sx of [-1, 1]) {
      const x = sx * 0.43;
      k.box(k.dark, 0.2, 0.2, 0.32, x, 0.48, 0, true);
      k.cyl(k.metal, 0.045, 0.5, x, 0.68, 0.08, { axis: "z" });
      k.cyl(k.dark, 0.06, 0.07, x, 0.665, 0.33, { axis: "z" });
      k.box(k.body, 0.12, 0.24, 0.15, x, 0.24, 0.02, true);
      k.box(k.metal2, 0.13, 0.1, 0.15, x, 0.14, 0.03);
    }
  },
  /** A four-legged walker: legs arched high over a low hull, a turret cockpit with twin guns on top. */
  walker(k) {
    k.pad(0.04, 0.95);
    k.box(k.body, 0.46, 0.16, 0.5, 0, 0.42, 0, true);
    k.box(k.ink, 0.36, 0.04, 0.02, 0, 0.47, 0.255);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const hip: P3 = [sx * 0.24, 0.5, sz * 0.25];
        const knee: P3 = [sx * 0.42, 0.62, sz * 0.4];
        const foot: P3 = [sx * 0.48, 0.03, sz * 0.46];
        k.ball(k.metal, 0.05, hip[0], hip[1] - 0.05, hip[2]);
        strut(k, k.dark, hip, knee, 0.065, true);
        k.ball(k.metal, 0.045, knee[0], knee[1] - 0.045, knee[2]);
        strut(k, k.metal2, knee, foot, 0.05);
        k.box(k.dark, 0.11, 0.03, 0.11, foot[0], 0, foot[2]);
      }
    }
    k.cyl(k.dark, 0.16, 0.08, 0, 0.58, 0, { edge: true });
    k.box(k.body, 0.24, 0.13, 0.26, 0, 0.66, 0.02, true);
    k.box(k.glow(), 0.17, 0.05, 0.02, 0, 0.72, 0.15);
    for (const sx of [-1, 1]) k.cyl(k.metal, 0.022, 0.3, sx * 0.08, 0.66, 0.26, { axis: "z" });
  },
  /** A tall, slim humanoid frame: V-fin head, chest vents, a backpack of thrusters and a lit blade. */
  frame(k) {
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
  },
  /** A tank mech: tracks below, an armoured torso with a cockpit, claw arms reaching forward, radar on its back. */
  tank(k) {
    k.pad(0.03, 0.95);
    for (const sx of [-1, 1]) {
      k.box(k.ink, 0.18, 0.16, 0.72, sx * 0.29, 0.02, 0);
      for (let i = 0; i < 4; i++) k.cyl(k.metal2, 0.06, 0.19, sx * 0.29, 0.04, -0.24 + i * 0.16, { axis: "x" });
    }
    k.box(k.dark, 0.38, 0.12, 0.6, 0, 0.1, 0, true);
    k.box(k.body, 0.42, 0.26, 0.3, 0, 0.22, -0.02, true);
    k.box(k.glow(), 0.24, 0.06, 0.02, 0, 0.38, 0.135);
    k.box(k.ink, 0.3, 0.04, 0.02, 0, 0.27, 0.135);
    for (const sx of [-1, 1]) {
      k.ball(k.metal, 0.06, sx * 0.26, 0.35, 0);
      k.box(k.dark, 0.08, 0.08, 0.28, sx * 0.29, 0.34, 0.14, true);
      k.box(k.metal2, 0.03, 0.07, 0.07, sx * 0.29 - 0.03, 0.31, 0.3);
      k.box(k.metal2, 0.03, 0.07, 0.07, sx * 0.29 + 0.03, 0.31, 0.3);
    }
    k.box(k.body, 0.14, 0.1, 0.16, -0.12, 0.48, -0.08, true);
    k.cyl(k.metal, 0.015, 0.14, 0.12, 0.48, -0.12);
    k.ring(k.metal, 0.08, 0.012, 0.12, 0.66, -0.12, "z");
    k.ball(k.glow(), 0.02, 0.12, 0.64, -0.11);
  },
};

// ---------------------------------------------------------------- model: where the thinking is done
const MODEL: Record<string, Design> = {
  /** A brain under a glass dome: two folded hemispheres, temporal lobes, the cerebellum and stem, a few lit sparks. */
  brain(k) {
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
  },
  /** A tall black slab with lit strata, humming. */
  monolith(k) {
    k.pad(0.06, 0.8);
    k.box(k.ink, 0.36, k.h * 0.86, 0.16, 0, 0.06, 0, true);
    for (let i = 0; i < 6; i++) k.box(k.glow(undefined, 0.4 + i * 0.1), 0.3, 0.025, 0.17, 0, 0.14 + i * k.h * 0.12, 0);
    k.box(k.body, 0.5, 0.06, 0.3, 0, 0.06, 0);
  },
  /** A lattice of weights: a cube of cubes, the middle one lit. */
  tensor(k) {
    k.pad(0.06, 0.85);
    const s = 0.12;
    const gap = 0.2;
    for (let i = -1; i <= 1; i++) {
      for (let j = 0; j < 3; j++) {
        for (let l = -1; l <= 1; l++) {
          const lit = i === 0 && j === 1 && l === 0;
          k.box(lit ? k.glow() : k.body, s, s, s, i * gap, 0.1 + j * gap, l * gap, !lit);
        }
      }
    }
  },
  /** A glowing core held by three crossed rings. */
  reactor(k) {
    k.pad(0.08, 0.9);
    k.cyl(k.dark, 0.3, 0.1, 0, 0.08, 0, { r2: 0.36, edge: true });
    const y = 0.48;
    k.ball(k.glow(), 0.14, 0, y - 0.14, 0, 18);
    k.ring(k.metal, 0.3, 0.02, 0, y, 0, "y");
    k.ring(k.metal, 0.3, 0.02, 0, y, 0, "x");
    k.ring(k.body, 0.3, 0.025, 0, y, 0, "z");
  },
  /** A cut crystal turning on a pedestal. */
  crystal(k) {
    k.pad(0.06, 0.8);
    k.cyl(k.dark, 0.22, 0.16, 0, 0.06, 0, { r2: 0.28, seg: 6, edge: true });
    const g = new THREE.OctahedronGeometry(0.27, 0).scale(0.8, 1.3, 0.8);
    const m = new THREE.Mesh(g, k.glow(undefined, 0.75).fill);
    k.out.add(at(m, 0, -k.h / 2 + 0.22 + 0.35, 0));
    k.ring(k.metal, 0.3, 0.012, 0, 0.6, 0, "y");
  },
};

// ---------------------------------------------------------------- bot: talks to people in a chat
/**
 * A mech with a speech bubble over its shoulder (Chris, round 22: "for the chat bot, it should be the mechs with
 * the speech bubble"): the mech drawn a little smaller and to the left, the bubble with its three dots to the right.
 */
function talking(mech: Design): Design {
  return (k) => {
    mech(k);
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
}

const BOT: Record<string, Design> = {
  ...Object.fromEntries(Object.entries(MECH).map(([name, mech]) => [`talk-${name}`, talking(mech)])),
  /** A speech bubble with three dots, on a stem. */
  speech(k) {
    k.pad(0.06, 0.8);
    k.box(k.body, k.w * 0.7, 0.36, 0.18, 0, 0.2, 0, true);
    k.box(k.body, 0.14, 0.14, 0.18, -0.2, 0.1, 0);
    for (const x of [-0.15, 0, 0.15]) k.ball(k.glow(), 0.045, x, 0.33, 0.09);
  },
  /** A satellite dish tilted to the sky on a turntable. */
  dish(k) {
    k.pad(0.06, 0.85);
    k.cyl(k.dark, 0.2, 0.1, 0, 0.06, 0, { edge: true });
    k.box(k.metal2, 0.06, 0.24, 0.06, 0, 0.16, 0);
    const g = new THREE.SphereGeometry(0.34, 20, 10, 0, Math.PI * 2, 0, Math.PI / 3.2).rotateX(-Math.PI * 0.75);
    const dish = new THREE.Mesh(g, k.body.fill);
    (dish.material as THREE.Material).side = THREE.DoubleSide;
    k.out.add(at(dish, 0, -k.h / 2 + 0.62, 0.05));
    k.box(k.metal, 0.02, 0.22, 0.02, 0, 0.45, 0.12);
    k.ball(k.glow(), 0.04, 0, 0.62, 0.18);
  },
  /** An old terminal: a screen with a cursor, a keyboard before it. */
  terminal(k) {
    k.pad(0.05, 0.9);
    k.box(k.body, 0.56, 0.42, 0.42, 0, 0.05, -0.08, true);
    k.box(k.ink, 0.44, 0.3, 0.02, 0, 0.11, 0.135);
    k.box(k.glow(undefined, 0.8), 0.06, 0.03, 0.02, -0.12, 0.3, 0.145);
    k.box(k.glow(undefined, 0.5), 0.26, 0.02, 0.02, 0, 0.24, 0.145);
    k.box(k.dark, 0.6, 0.05, 0.2, 0, 0.05, 0.3, true);
  },
  /** A lattice radio mast with beacons up its height. */
  antenna(k) {
    k.pad(0.06, 0.7);
    const top = k.h - 0.08;
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) k.cyl(k.metal, 0.018, top, x * 0.08, 0.06, z * 0.08, { r2: 0.022 });
    for (let i = 1; i < 4; i++) k.box(k.metal2, 0.18, 0.015, 0.18, 0, 0.06 + (i * top) / 4, 0);
    k.ball(k.glow(), 0.05, 0, top, 0);
    k.ball(k.glow(undefined, 0.6), 0.035, 0.1, top * 0.55, 0.1);
  },
  /** A round smart speaker with a light ring on top. */
  puck(k) {
    k.pad(0.05, 0.75);
    k.cyl(k.body, 0.3, 0.34, 0, 0.05, 0, { edge: true, seg: 28 });
    k.cyl(k.dark, 0.27, 0.02, 0, 0.39, 0, { seg: 28 });
    k.ring(k.glow(), 0.24, 0.02, 0, 0.405, 0);
    for (let i = 0; i < 5; i++) k.box(k.ink, 0.42, 0.012, 0.005, 0, 0.1 + i * 0.05, 0.3);
  },
};

// ---------------------------------------------------------------- queue: holds work in order
const QUEUE: Record<string, Design> = {
  /** A clear tube with capsules lined up inside it. */
  tube(k) {
    k.pad(0.06, 0.95);
    for (const x of [-0.55, 0.55]) k.box(k.metal2, 0.06, 0.24, 0.12, x * k.w * 0.9, 0.06, 0);
    k.cyl(k.glow(k.accent, 0.25), 0.13, k.w * 0.9, 0, 0.15, 0, { axis: "x" });
    for (let i = 0; i < 5; i++) k.cyl(k.body, 0.09, 0.16, -0.48 + i * 0.22, 0.19, 0, { axis: "x", edge: true });
  },
  /** A short conveyor with parcels waiting their turn. */
  conveyor(k) {
    k.pad(0.04, 0.95);
    k.box(k.ink, k.w * 0.9, 0.06, k.d * 0.5, 0, 0.12, 0);
    for (let i = 0; i < 6; i++) k.cyl(k.metal2, 0.04, k.d * 0.52, -0.6 + i * 0.24, 0.1, 0, { axis: "z" });
    for (const x of [-0.55, 0.55]) k.box(k.metal, 0.05, 0.12, k.d * 0.5, x * k.w * 0.85, 0.04, 0);
    [-0.45, -0.15, 0.15].forEach((x, i) => k.box(k.body, 0.2, 0.14 + i * 0.03, 0.22, x, 0.18, 0, true));
    k.box(k.glow(), 0.05, 0.05, 0.05, 0.6, 0.2, 0.2);
  },
  /** Trays stacked one on the next: first in, first out. */
  stack(k) {
    k.pad(0.05, 0.8);
    for (let i = 0; i < 5; i++) k.box(i === 0 ? k.glow(undefined, 0.8) : k.body, k.w * 0.6 - i * 0.03, 0.06, k.d * 0.6, 0, 0.06 + i * 0.075, 0, i > 0);
    for (const x of [-1, 1]) k.box(k.metal, 0.03, 0.42, 0.03, x * k.w * 0.33, 0.05, k.d * 0.33);
  },
  /** A ring buffer: segments round a loop, one lit where it writes. */
  ring(k) {
    k.pad(0.05, 0.85);
    const n = 10;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      k.box(i === 0 ? k.glow() : k.body, 0.13, 0.14, 0.09, Math.cos(a) * 0.45, 0.06, Math.sin(a) * 0.3, i !== 0);
    }
    k.cyl(k.dark, 0.16, 0.08, 0, 0.06, 0);
  },
  /** A hopper funnel feeding a chute. */
  hopper(k) {
    k.pad(0.05, 0.8);
    k.box(k.metal2, 0.16, 0.14, 0.16, 0, 0.05, 0);
    k.cone(k.body, 0.38, 0.28, 0, 0.18, 0, 4).rotateY(Math.PI / 4);
    k.box(k.dark, 0.46, 0.04, 0.46, 0, 0.42, 0);
    for (let i = 0; i < 3; i++) k.ball(k.glow(undefined, 0.8), 0.05, -0.1 + i * 0.1, 0.42, 0.02 * i);
  },
};

// ---------------------------------------------------------------- gateway: everything comes in through it
const GATEWAY: Record<string, Design> = {
  /** A gate arch with a lit keystone. */
  arch(k) {
    k.pad(0.06, 0.95);
    for (const x of [-1, 1]) k.box(k.body, 0.16, k.h * 0.72, k.d * 0.5, x * k.w * 0.32, 0.06, 0, true);
    k.ring(k.body, k.w * 0.32, 0.07, 0, 0.06 + k.h * 0.72, 0, "z", Math.PI);
    k.box(k.glow(), 0.12, 0.1, 0.12, 0, k.h * 0.72 + k.w * 0.32 - 0.02, 0);
    k.box(k.metal2, k.w * 0.5, 0.02, k.d * 0.7, 0, 0.06, 0);
  },
  /** A turnstile: three arms, a post on each side. */
  turnstile(k) {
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
  },
  /** A portcullis half raised in a stone frame. */
  portcullis(k) {
    k.pad(0.05, 0.95);
    k.box(k.dark, k.w * 0.8, 0.14, k.d * 0.4, 0, k.h * 0.68, 0, true);
    for (const x of [-1, 1]) k.box(k.dark, 0.14, k.h * 0.68, k.d * 0.4, x * k.w * 0.33, 0.05, 0, true);
    for (let i = 0; i < 5; i++) k.box(k.metal, 0.03, k.h * 0.42, 0.03, -0.32 + i * 0.16, k.h * 0.28, 0);
    for (let j = 0; j < 3; j++) k.box(k.metal, k.w * 0.6, 0.025, 0.03, 0, k.h * 0.32 + j * 0.12, 0);
    k.box(k.glow(), 0.1, 0.05, 0.02, 0, k.h * 0.71, k.d * 0.21);
  },
  /** A pipe through a valve with a hand wheel. */
  valve(k) {
    k.pad(0.05, 0.95);
    k.cyl(k.metal2, 0.11, k.w * 0.95, 0, 0.12, 0, { axis: "x" });
    for (const x of [-0.5, 0.5]) k.cyl(k.metal, 0.15, 0.05, x * k.w * 0.8, 0.08, 0, { axis: "x" });
    k.box(k.body, 0.34, 0.3, 0.3, 0, 0.06, 0, true);
    k.cyl(k.metal2, 0.03, 0.16, 0, 0.36, 0);
    k.ring(k.glow(undefined, 0.9), 0.15, 0.02, 0, 0.52, 0, "y");
    for (let i = 0; i < 4; i++) k.box(k.metal, 0.3, 0.015, 0.015, 0, 0.52, 0).rotation.y = (i * Math.PI) / 4;
  },
  /** A router with a fan of antennas and a row of lit ports. */
  router(k) {
    k.pad(0.04, 0.95);
    k.box(k.body, k.w * 0.8, 0.16, k.d * 0.6, 0, 0.05, 0, true);
    for (let i = 0; i < 6; i++) k.box(i % 2 ? k.glow() : k.glow(undefined, 0.4), 0.06, 0.03, 0.02, -0.38 + i * 0.15, 0.1, k.d * 0.3);
    for (const [x, lean] of [[-0.42, -0.3], [-0.15, -0.1], [0.15, 0.1], [0.42, 0.3]] as const) {
      const a = k.cyl(k.ink, 0.025, 0.36, x, 0.21, -k.d * 0.2);
      a.rotation.z = lean;
    }
  },
};

// ---------------------------------------------------------------- plugin: something that slots in
const PLUGIN: Record<string, Design> = {
  /** A jigsaw piece with its tab out, about to click in. */
  puzzle(k) {
    k.pad(0.05, 0.9);
    k.box(k.dark, 0.5, 0.1, 0.5, -0.24, 0.05, 0, true);
    k.cyl(k.dark, 0.1, 0.1, -0.24, 0.05, 0.3);
    k.box(k.body, 0.46, 0.16, 0.46, 0.28, 0.05, 0, true);
    k.cyl(k.body, 0.1, 0.16, 0.0, 0.05, 0);
    k.box(k.glow(), 0.04, 0.04, 0.3, 0.02, 0.2, 0);
  },
  /** A socket with a plug just pulled out above it. */
  socket(k) {
    k.pad(0.05, 0.9);
    k.box(k.dark, 0.6, 0.1, 0.5, 0, 0.05, 0, true);
    for (const x of [-0.08, 0.08]) k.box(k.ink, 0.04, 0.02, 0.12, x, 0.15, 0);
    k.box(k.body, 0.34, 0.2, 0.3, 0, 0.3, 0, true);
    for (const x of [-0.08, 0.08]) k.box(k.metal, 0.03, 0.12, 0.06, x, 0.19, 0);
    k.cyl(k.ink, 0.04, 0.2, 0, 0.5, 0);
    k.box(k.glow(), 0.06, 0.03, 0.02, 0, 0.42, 0.16);
  },
  /** A dock with a card standing in its slot. */
  dock(k) {
    k.pad(0.05, 0.95);
    k.box(k.dark, k.w * 0.8, 0.16, k.d * 0.6, 0, 0.05, 0, true);
    k.box(k.ink, k.w * 0.5, 0.02, 0.06, 0, 0.21, 0);
    k.box(k.body, k.w * 0.46, 0.36, 0.05, 0, 0.2, 0, true);
    for (let i = 0; i < 6; i++) k.box(k.metal, 0.04, 0.05, 0.055, -0.22 + i * 0.09, 0.2, 0);
    k.box(k.glow(), 0.05, 0.05, 0.02, k.w * 0.34, 0.12, k.d * 0.3);
  },
  /** A building brick with its studs, one stacked on another. */
  brick(k) {
    k.pad(0.04, 0.9);
    k.box(k.dark, 0.72, 0.18, 0.4, 0, 0.04, 0, true);
    k.box(k.body, 0.44, 0.18, 0.4, 0.1, 0.22, 0, true);
    for (const x of [-0.24, -0.08]) for (const z of [-0.1, 0.1]) k.cyl(k.dark, 0.05, 0.05, x, 0.22, z);
    for (const x of [0.0, 0.2]) for (const z of [-0.1, 0.1]) k.cyl(k.glow(undefined, 0.85), 0.05, 0.05, x, 0.4, z);
  },
  /** A stick plugged into a port block, its light on. */
  stick(k) {
    k.pad(0.05, 0.9);
    k.box(k.dark, 0.36, 0.3, 0.5, -0.32, 0.05, 0, true);
    k.box(k.ink, 0.04, 0.08, 0.2, -0.13, 0.17, 0);
    k.box(k.metal, 0.14, 0.08, 0.18, -0.06, 0.17, 0);
    k.box(k.body, 0.44, 0.12, 0.24, 0.23, 0.15, 0, true);
    k.box(k.glow(), 0.05, 0.03, 0.05, 0.38, 0.27, 0);
  },
};

// ---------------------------------------------------------------- auth: who gets in
const AUTH: Record<string, Design> = {
  /** A padlock, shackle up. */
  padlock(k) {
    k.pad(0.05, 0.75);
    k.box(k.body, 0.46, 0.32, 0.2, 0, 0.05, 0, true);
    k.ring(k.metal, 0.15, 0.04, 0, 0.37, 0, "z", Math.PI);
    for (const x of [-0.15, 0.15]) k.cyl(k.metal, 0.04, 0.05, x, 0.35, 0);
    k.ball(k.ink, 0.04, 0, 0.18, 0.09);
    k.box(k.glow(), 0.025, 0.07, 0.02, 0, 0.11, 0.1);
  },
  /** A vault door with a spoked wheel. */
  vault(k) {
    k.pad(0.05, 0.9);
    k.box(k.dark, k.w * 0.7, k.h * 0.8, 0.2, 0, 0.05, -0.1, true);
    k.cyl(k.body, 0.24, 0.08, 0, k.h * 0.4 - 0.2, 0.02, { axis: "z", seg: 28, edge: true });
    k.ring(k.metal, 0.12, 0.018, 0, k.h * 0.4 + 0.04, 0.11, "z");
    for (let i = 0; i < 3; i++) k.box(k.metal, 0.26, 0.02, 0.02, 0, k.h * 0.4 + 0.03, 0.11).rotation.z = (i * Math.PI) / 3;
    k.box(k.glow(), 0.05, 0.05, 0.02, k.w * 0.28, k.h * 0.7, 0.01);
  },
  /** A card reader with a card halfway in its slot. */
  keycard(k) {
    k.pad(0.05, 0.85);
    k.box(k.body, 0.4, 0.42, 0.24, 0, 0.05, -0.05, true);
    k.box(k.ink, 0.3, 0.12, 0.02, 0, 0.3, 0.075);
    k.box(k.glow(), 0.24, 0.04, 0.02, 0, 0.34, 0.08);
    k.box(k.ink, 0.28, 0.02, 0.05, 0, 0.2, 0.07);
    const card = k.box(k.metal2, 0.24, 0.02, 0.2, 0, 0.21, 0.17);
    card.rotation.x = -0.2;
  },
  /** A heraldic shield with a lit band across it. */
  shield(k) {
    k.pad(0.05, 0.8);
    const s = new THREE.Shape();
    s.moveTo(-0.28, 0.5);
    s.lineTo(0.28, 0.5);
    s.lineTo(0.28, 0.2);
    s.quadraticCurveTo(0.26, -0.04, 0, -0.14);
    s.quadraticCurveTo(-0.26, -0.04, -0.28, 0.2);
    s.lineTo(-0.28, 0.5);
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.1, bevelEnabled: false }).translate(0, 0, -0.05);
    k.out.add(at(new THREE.Mesh(g, k.body.fill), 0, -k.h / 2 + 0.22, 0));
    k.box(k.glow(), 0.5, 0.05, 0.11, 0, 0.6, 0);
    k.box(k.metal, 0.06, 0.4, 0.105, 0, 0.18, 0);
  },
  /** A fingerprint pad: a lit oval of ridges on a reader. */
  print(k) {
    k.pad(0.05, 0.9);
    k.box(k.body, 0.6, 0.12, 0.5, 0, 0.05, 0, true);
    k.box(k.ink, 0.4, 0.02, 0.36, 0, 0.17, 0);
    for (let i = 1; i <= 4; i++) k.ring(k.glow(undefined, 0.35 + i * 0.15), i * 0.035, 0.008, 0, 0.19, 0, "y");
    k.box(k.glow(k.accent, 0.8), 0.06, 0.03, 0.03, 0.24, 0.17, 0.22);
  },
};

/** Every design but the layout's own, per special part. Today's design (and the agent's beam, visor, tower) is drawn by the layout. */
export const HERO_STYLES: Record<Hero, Record<string, Design>> = {
  agent: { ...MECH, ...AGENT },
  model: MODEL,
  bot: BOT,
  queue: QUEUE,
  gateway: GATEWAY,
  plugin: PLUGIN,
  auth: AUTH,
};

/** The design names for a special part, today's first: what a tuner row offers. */
export function heroStyleNames(hero: Hero): string[] {
  return [hero === "agent" ? "beam" : "today", ...(hero === "agent" ? ["visor", "tower"] : []), ...Object.keys(HERO_STYLES[hero])];
}

/** The part drawn in one of the further designs, or null when `style` is the layout's own. */
export function heroDesign(hero: Hero, style: string, p: Params, ctx: BuildContext, size: readonly [number, number, number], palette: Palette): THREE.Group | null {
  const design = HERO_STYLES[hero][style];
  if (!design) return null;
  const kit = kitFor(ACCENT[hero], p, ctx, size, palette);
  design(kit);
  return fitted(kit, size, p);
}

/**
 * A design drawn at about the part's size, with whatever sticks out brought in by one uniform scale and set back on
 * the floor and centred, so every design takes exactly the part's room; with the part's halo when it has one.
 */
export function fitted(kit: Kit, size: readonly [number, number, number], p: Params): THREE.Group {
  const [w, h, d] = size;
  const box = new THREE.Box3().setFromObject(kit.out);
  const out = group(kit.out);
  if (!box.isEmpty()) {
    const span = box.getSize(new THREE.Vector3());
    const scale = Math.min(1, w / Math.max(span.x, 1e-6), h / Math.max(span.y, 1e-6), d / Math.max(span.z, 1e-6));
    const centre = box.getCenter(new THREE.Vector3());
    kit.out.scale.setScalar(scale);
    kit.out.position.set(-centre.x * scale, -h / 2 - box.min.y * scale, -centre.z * scale);
  }
  const glowBox = halo(new THREE.BoxGeometry(w, h, d), p);
  if (glowBox) out.add(glowBox);
  return out;
}

/** Which design a part asks for: its `heroStyle` param (or the agent's `agentStyle`). */
export function styleOf(hero: Hero, p: Params): string {
  return hero === "agent" ? str(p, "agentStyle", "beam") : str(p, "heroStyle", "today");
}
