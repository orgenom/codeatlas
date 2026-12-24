// The far stand-ins: what a part draws as at Fit, when it is too small to say more than which of the six families it is
// (view/families.ts). A family with no design here (the factory's truck; a person: the standee, the worker) stands in as its own plain part.
import type { Design, Kit } from "./kit";
import { designs } from "./registry";

/** `n` evenly spaced positions across `span`, centred on 0. */
const spread = (n: number, span: number): number[] => Array.from({ length: n }, (_, i) => (n === 1 ? 0 : -span / 2 + (span * i) / (n - 1)));
const short = (k: Kit) => Math.min(k.w, k.d);

/** Code on the circuit: a square package with legs on four sides. */
const chip: Design = (k) => {
  const s = short(k) * 0.72;
  k.box(k.dark, s, k.h * 0.6, s, 0, k.h * 0.1, 0, true);
  for (const p of spread(6, s * 0.8)) {
    k.box(k.metal, s * 0.1, k.h * 0.08, s * 0.06, -s * 0.55, 0, p);
    k.box(k.metal, s * 0.1, k.h * 0.08, s * 0.06, s * 0.55, 0, p);
    k.box(k.metal, s * 0.06, k.h * 0.08, s * 0.1, p, 0, -s * 0.55);
    k.box(k.metal, s * 0.06, k.h * 0.08, s * 0.1, p, 0, s * 0.55);
  }
  k.cyl(k.glow(), s * 0.06, k.h * 0.02, -s * 0.34, k.h * 0.7, s * 0.34);
};

/** A store on the circuit: database drums. */
const memory: Design = (k) => {
  const r = short(k) * 0.44;
  const t = k.h * 0.28;
  for (let i = 0; i < 3; i++) {
    k.cyl(i % 2 ? k.dark : k.body, r, t, 0, i * (t + k.h * 0.04), 0, { seg: 28, edge: true });
    if (i < 2) k.ring(k.glow(undefined, 0.8), r * 1.0, r * 0.04, 0, (i + 1) * (t + k.h * 0.04) - k.h * 0.02, 0);
  }
};

/** An entry on the circuit: arrows pointing in. */
const header: Design = (k) => {
  k.box(k.base, k.w * 0.95, k.h * 0.15, k.d * 0.95, 0, 0, 0, true);
  const len = Math.min(k.w, k.d) * 0.42;
  for (const x of spread(3, k.w * 0.5)) {
    for (const side of [-1, 1]) {
      const bar = k.box(k.glow(undefined, 0.9), len, k.h * 0.25, len * 0.2, x, k.h * 0.15, side * len * 0.33);
      bar.rotation.y = side * Math.PI * 0.25;
    }
  }
};

/** An outside service on the circuit: a network jack. */
const jack: Design = (k) => {
  k.box(k.metal2, k.w * 0.85, k.h * 0.85, k.d * 0.85, 0, 0, 0, true);
  k.box(k.ink, k.w * 0.55, k.h * 0.06, k.d * 0.5, 0, k.h * 0.82, 0);
  k.box(k.dark, k.w * 0.2, k.h * 0.07, k.d * 0.16, 0, k.h * 0.83, -k.d * 0.2);
  k.box(k.glow("#4fd18b"), k.w * 0.12, k.h * 0.05, k.d * 0.08, -k.w * 0.3, k.h * 0.85, k.d * 0.34);
  k.box(k.glow(), k.w * 0.12, k.h * 0.05, k.d * 0.08, k.w * 0.3, k.h * 0.85, k.d * 0.34);
};

/** A shared part on the circuit: a ribbon cable. */
const rail: Design = (k) => {
  const strands = 8;
  spread(strands, k.d * 0.6).forEach((z, i) => k.box(i === 0 ? k.glow() : i % 2 ? k.body : k.dark, k.w * 0.8, k.h * 0.2, (k.d * 0.6) / strands, 0, k.h * 0.1, z));
  for (const x of [-k.w * 0.44, k.w * 0.44]) k.box(k.dark, k.w * 0.1, k.h * 0.6, k.d * 0.85, x, 0, 0, true);
};

/** Code in the factory: a mixing vat. */
const machine: Design = (k) => {
  const r = short(k) * 0.4;
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) k.box(k.metal2, r * 0.1, k.h * 0.25, r * 0.1, x * r * 0.7, 0, z * r * 0.7);
  k.cyl(k.body, r, k.h * 0.45, 0, k.h * 0.25, 0, { seg: 26, edge: true });
  k.ring(k.glow(), r * 1.01, r * 0.05, 0, k.h * 0.55, 0);
  k.box(k.dark, r * 0.6, k.h * 0.2, r * 0.6, 0, k.h * 0.7, 0, true);
  k.cyl(k.metal, r * 0.06, k.h * 0.1, 0, k.h * 0.9, 0);
};

/** A store in the factory: silos. */
const racks: Design = (k) => {
  const xs = spread(3, k.w * 0.6);
  const r = Math.min(k.w * 0.15, k.d * 0.4);
  xs.forEach((x, i) => {
    k.cyl(i === 1 ? k.dark : k.body, r, k.h * 0.7, x, 0, 0, { seg: 22, edge: true });
    k.cone(k.metal2, r, k.h * 0.2, x, k.h * 0.7, 0, 22);
    k.ring(k.glow(undefined, 0.8), r * 1.01, r * 0.05, x, k.h * 0.5, 0);
  });
  k.box(k.metal, k.w * 0.7, k.h * 0.03, k.d * 0.08, 0, k.h * 0.88, 0);
};

/** An entry in the factory: a loading ramp with arrows up it. */
const gatehouse: Design = (k) => {
  const ramp = k.box(k.body, k.w * 0.95, k.h * 0.1, k.d * 0.8, 0, k.h * 0.2, 0, true);
  ramp.rotation.z = Math.atan2(k.h * 0.4, k.w);
  for (const x of spread(3, k.w * 0.5)) {
    for (const side of [-1, 1]) {
      const bar = k.box(k.glow(undefined, 0.9), k.d * 0.25, k.h * 0.03, k.d * 0.06, x, k.h * 0.32 + x * 0.35 * (k.h / k.w), side * k.d * 0.09);
      bar.rotation.y = side * Math.PI * 0.25;
    }
  }
};

/** A shared part in the factory: an overhead hook line. */
const main: Design = (k) => {
  const n = Math.max(2, Math.round(k.w / (k.d * 2)));
  for (const x of spread(n, k.w * 0.9)) k.box(k.metal2, k.d * 0.1, k.h * 0.95, k.d * 0.1, x, 0, 0);
  k.box(k.body, k.w * 0.98, k.h * 0.08, k.d * 0.25, 0, k.h * 0.88, 0, true);
  const m = Math.max(3, Math.round(k.w / (k.d * 0.8)));
  spread(m, k.w * 0.85).forEach((x, i) => {
    k.box(k.metal, 0.01, k.h * 0.3, 0.01, x, k.h * 0.58, 0);
    k.box(i % 3 === 0 ? k.glow(undefined, 0.85) : k.dark, k.d * 0.3, k.h * 0.2, k.d * 0.3, x, k.h * 0.38, 0, true);
  });
};

designs
  .register("chip", { accent: "#5aa9ff", draw: chip })
  .register("memory", { accent: "#38bdf8", draw: memory })
  .register("header", { accent: "#4fd18b", draw: header })
  .register("jack", { accent: "#c58cff", draw: jack })
  .register("rail", { accent: "#e0a050", draw: rail, long: true })
  .register("machine", { accent: "#5aa9ff", draw: machine })
  .register("racks", { accent: "#38bdf8", draw: racks })
  .register("gatehouse", { accent: "#4fd18b", draw: gatehouse })
  .register("main", { accent: "#94a3b8", draw: main, long: true });
