// More than one design for each family's own part (round 22 follow-up: "at least 5 variations per possible piece").
//
// At Fit every part draws as one of six families (view/families.ts): on the circuit a chip, a memory carrier, a pin
// header, a jack, a standee or a bus bar; on the factory a machine, racks, a gatehouse, a truck, a worker or the
// utility main. Each of those twelve parts has further designs here, picked per part by the `families` knobs
// (`chipStyle`, `memoryStyle`... `mainStyle`). A design is drawn on the same `Kit` as the special parts'
// (shapes/heroStyles.ts), in the layout's own materials, and fills the part's own bounds, so changing design never
// moves the layout. Only the far stand-in carries a design (the `famStyle` param); up close a part draws as itself.
import * as THREE from "three";
import { fitted, kitFor, type Design, type Kit, type Palette } from "./heroStyles";
import { str, type BuildContext, type NodeShape, type Params } from "./types";

export interface FamilyDesign {
  /** What a tuner row calls it. */
  label: string;
  draw: Design;
}

/** The family's light colour (ui/key.ts swatches). */
const ACCENT: Record<string, string> = {
  chip: "#5aa9ff",
  machine: "#5aa9ff",
  memory: "#38bdf8",
  racks: "#38bdf8",
  header: "#4fd18b",
  gatehouse: "#4fd18b",
  jack: "#c58cff",
  truck: "#c58cff",
  standee: "#ffc857",
  worker: "#ffc857",
  rail: "#e0a050",
  main: "#94a3b8",
};

/** `n` evenly spaced positions across `span`, centred on 0. */
const spread = (n: number, span: number): number[] => Array.from({ length: n }, (_, i) => (n === 1 ? 0 : -span / 2 + (span * i) / (n - 1)));
const short = (k: Kit) => Math.min(k.w, k.d);

// ---------------------------------------------------------------- people: shared by both layouts

const PEOPLE: Record<string, FamilyDesign> = {
  pawn: {
    label: "Game pawn",
    draw(k) {
      const r = short(k) * 0.4;
      k.cyl(k.dark, r, k.h * 0.08, 0, 0, 0, { edge: true });
      k.cone(k.body, r * 0.75, k.h * 0.6, 0, k.h * 0.08, 0, 20);
      k.ring(k.metal, r * 0.42, r * 0.07, 0, k.h * 0.62, 0);
      k.ball(k.body, r * 0.5, 0, k.h * 0.62, 0, 18);
    },
  },
  meeple: {
    label: "Blocky meeple",
    draw(k) {
      const u = Math.min(short(k) * 0.9, k.h * 0.55);
      k.box(k.dark, u * 0.22, u * 0.5, u * 0.3, -u * 0.17, 0, 0);
      k.box(k.dark, u * 0.22, u * 0.5, u * 0.3, u * 0.17, 0, 0);
      k.box(k.body, u * 0.6, u * 0.55, u * 0.34, 0, u * 0.5, 0, true);
      k.box(k.body, u * 1.0, u * 0.18, u * 0.3, 0, u * 0.82, 0);
      k.box(k.body, u * 0.36, u * 0.36, u * 0.34, 0, u * 1.06, 0, true);
      k.box(k.glow(), u * 0.24, u * 0.05, u * 0.02, 0, u * 1.22, u * 0.17);
    },
  },
  pin: {
    label: "Map pin",
    draw(k) {
      const r = short(k) * 0.3;
      k.ring(k.glow(undefined, 0.7), r * 1.1, r * 0.08, 0, 0.01, 0);
      const tip = k.cone(k.body, r * 0.95, k.h * 0.55, 0, 0, 0, 20);
      tip.rotation.x = Math.PI;
      k.ball(k.body, r * 1.05, 0, k.h * 0.45, 0, 20);
      k.ball(k.glow(), r * 0.42, 0, k.h * 0.45 + r * 0.6, r * 0.55);
    },
  },
};

// ---------------------------------------------------------------- the circuit

const CHIP: Record<string, FamilyDesign> = {
  qfp: {
    label: "Square, legs on four sides",
    draw(k) {
      const s = short(k) * 0.72;
      k.box(k.dark, s, k.h * 0.6, s, 0, k.h * 0.1, 0, true);
      for (const p of spread(6, s * 0.8)) {
        k.box(k.metal, s * 0.1, k.h * 0.08, s * 0.06, -s * 0.55, 0, p);
        k.box(k.metal, s * 0.1, k.h * 0.08, s * 0.06, s * 0.55, 0, p);
        k.box(k.metal, s * 0.06, k.h * 0.08, s * 0.1, p, 0, -s * 0.55);
        k.box(k.metal, s * 0.06, k.h * 0.08, s * 0.1, p, 0, s * 0.55);
      }
      k.cyl(k.glow(), s * 0.06, k.h * 0.02, -s * 0.34, k.h * 0.7, s * 0.34);
    },
  },
  bga: {
    label: "Die on a ball grid",
    draw(k) {
      for (const x of spread(6, k.w * 0.75)) for (const z of spread(4, k.d * 0.7)) k.ball(k.metal, short(k) * 0.045, x, 0, z, 8);
      k.box(k.base, k.w * 0.9, k.h * 0.18, k.d * 0.9, 0, short(k) * 0.08, 0, true);
      k.box(k.body, k.w * 0.48, k.h * 0.4, k.d * 0.48, 0, short(k) * 0.08 + k.h * 0.18, 0, true);
      k.box(k.glow(undefined, 0.8), k.w * 0.3, k.h * 0.03, k.d * 0.04, 0, short(k) * 0.08 + k.h * 0.58, 0);
    },
  },
  dip: {
    label: "Long body, two rows of legs",
    draw(k) {
      const bw = k.w * 0.9;
      const bd = k.d * 0.46;
      k.box(k.dark, bw, k.h * 0.55, bd, 0, k.h * 0.3, 0, true);
      for (const x of spread(7, bw * 0.85)) {
        for (const side of [-1, 1]) {
          k.box(k.metal, bw * 0.05, k.h * 0.45, bd * 0.12, x, 0, side * bd * 0.56);
          k.box(k.metal, bw * 0.05, bd * 0.06, bd * 0.2, x, k.h * 0.4, side * bd * 0.5);
        }
      }
      k.cyl(k.ink, bd * 0.14, k.h * 0.02, -bw * 0.5, k.h * 0.84, 0);
      k.cyl(k.glow(), bd * 0.06, k.h * 0.02, -bw * 0.36, k.h * 0.85, bd * 0.3);
    },
  },
  die: {
    label: "Bare die and bond wires",
    draw(k) {
      k.box(k.base, k.w * 0.95, k.h * 0.12, k.d * 0.95, 0, 0, 0, true);
      const s = short(k) * 0.38;
      k.box(k.glow(undefined, 0.75), s, k.h * 0.25, s, 0, k.h * 0.12, 0);
      for (const p of spread(5, s * 0.8)) {
        for (const [x, z, len, along] of [[-1, p, k.w * 0.46 - s / 2, "x"], [1, p, k.w * 0.46 - s / 2, "x"], [p, -1, k.d * 0.46 - s / 2, "z"], [p, 1, k.d * 0.46 - s / 2, "z"]] as const) {
          const cx = along === "x" ? x * (s / 2 + len / 2) : x;
          const cz = along === "z" ? z * (s / 2 + len / 2) : z;
          k.box(k.metal, along === "x" ? len : s * 0.03, k.h * 0.03, along === "z" ? len : s * 0.03, cx, k.h * 0.3, cz);
          k.box(k.metal, s * 0.1, k.h * 0.05, s * 0.1, along === "x" ? x * (s / 2 + len) : x, k.h * 0.12, along === "z" ? z * (s / 2 + len) : z);
        }
      }
    },
  },
  heatsink: {
    label: "Under a finned heat sink",
    draw(k) {
      k.box(k.dark, k.w * 0.85, k.h * 0.3, k.d * 0.85, 0, 0, 0, true);
      for (const z of spread(7, k.d * 0.75)) k.box(k.metal2, k.w * 0.8, k.h * 0.62, k.d * 0.045, 0, k.h * 0.3, z);
      k.box(k.glow(undefined, 0.7), k.w * 0.85, k.h * 0.04, k.d * 0.04, 0, k.h * 0.12, k.d * 0.43);
    },
  },
  stack: {
    label: "Stacked dies",
    draw(k) {
      const layers = [0.86, 0.72, 0.58, 0.44];
      layers.forEach((s, i) => k.box(i % 2 ? k.dark : k.body, k.w * s, k.h * 0.2, k.d * s, (i - 1.5) * k.w * 0.03, i * k.h * 0.21, 0, true));
      for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) k.cyl(k.metal, short(k) * 0.025, k.h * 0.84, x * k.w * 0.2, 0, z * k.d * 0.2, { seg: 8 });
      k.box(k.glow(), k.w * 0.2, k.h * 0.04, k.d * 0.2, 0, k.h * 0.84, 0);
    },
  },
};

const MEMORY: Record<string, FamilyDesign> = {
  cylinder: {
    label: "Database drums",
    draw(k) {
      const r = short(k) * 0.44;
      const t = k.h * 0.28;
      for (let i = 0; i < 3; i++) {
        k.cyl(i % 2 ? k.dark : k.body, r, t, 0, i * (t + k.h * 0.04), 0, { seg: 28, edge: true });
        if (i < 2) k.ring(k.glow(undefined, 0.8), r * 1.0, r * 0.04, 0, (i + 1) * (t + k.h * 0.04) - k.h * 0.02, 0);
      }
    },
  },
  platter: {
    label: "Open hard drive",
    draw(k) {
      k.box(k.dark, k.w * 0.92, k.h * 0.25, k.d * 0.92, 0, 0, 0, true);
      const r = short(k) * 0.36;
      k.cyl(k.metal2, r, k.h * 0.06, -k.w * 0.08, k.h * 0.25, 0, { seg: 32 });
      k.cyl(k.metal, r * 0.16, k.h * 0.1, -k.w * 0.08, k.h * 0.25, 0);
      const arm = k.box(k.metal, r * 1.1, k.h * 0.05, r * 0.12, k.w * 0.16, k.h * 0.34, r * 0.25);
      arm.rotation.y = 0.5;
      k.cyl(k.glow(), short(k) * 0.03, k.h * 0.04, k.w * 0.38, k.h * 0.25, k.d * 0.38);
    },
  },
  ssd: {
    label: "Flat flash sticks",
    draw(k) {
      for (const z of [-k.d * 0.24, k.d * 0.24]) {
        k.box(k.base, k.w * 0.9, k.h * 0.1, k.d * 0.4, 0, 0, z, true);
        for (const x of spread(3, k.w * 0.5)) k.box(k.dark, k.w * 0.18, k.h * 0.12, k.d * 0.3, x - k.w * 0.08, k.h * 0.1, z);
        for (const fz of spread(6, k.d * 0.32)) k.box(k.metal, k.w * 0.06, k.h * 0.11, k.d * 0.035, k.w * 0.42, 0, z + fz);
        k.box(k.glow(undefined, 0.8), k.w * 0.1, k.h * 0.02, k.d * 0.3, k.w * 0.25, k.h * 0.1, z);
      }
    },
  },
  cassette: {
    label: "Tape cassette",
    draw(k) {
      const t = k.d * 0.3;
      k.box(k.base, k.w * 0.95, k.h * 0.08, k.d * 0.7, 0, 0, 0, true);
      k.box(k.dark, k.w * 0.85, k.h * 0.8, t, 0, k.h * 0.08, 0, true);
      for (const x of [-k.w * 0.2, k.w * 0.2]) {
        k.ring(k.glow(undefined, 0.85), k.h * 0.16, k.h * 0.03, x, k.h * 0.48, t * 0.52, "z");
        k.cyl(k.metal2, k.h * 0.08, t * 0.1, x, k.h * 0.4, t * 0.5, { axis: "z" });
      }
      k.box(k.ink, k.w * 0.3, k.h * 0.18, t * 0.05, 0, k.h * 0.38, t * 0.5);
    },
  },
  cells: {
    label: "Array of cells",
    draw(k) {
      k.box(k.base, k.w * 0.95, k.h * 0.08, k.d * 0.95, 0, 0, 0, true);
      const xs = spread(4, k.w * 0.7);
      const zs = spread(3, k.d * 0.6);
      xs.forEach((x, i) => zs.forEach((z, j) => k.box((i + j) % 3 === 0 ? k.glow(undefined, 0.85) : k.body, k.w * 0.16, k.h * (0.35 + ((i * 7 + j * 3) % 4) * 0.12), k.d * 0.22, x, k.h * 0.08, z, true)));
    },
  },
  card: {
    label: "Card in a slot",
    draw(k) {
      k.box(k.metal2, k.w * 0.85, k.h * 0.2, k.d * 0.35, 0, 0, 0, true);
      k.box(k.body, k.w * 0.7, k.h * 0.78, k.d * 0.1, 0, k.h * 0.18, 0, true);
      k.box(k.ink, k.w * 0.18, k.h * 0.16, k.d * 0.11, k.w * 0.26, k.h * 0.8, 0);
      k.box(k.glow(), k.w * 0.4, k.h * 0.05, k.d * 0.11, -k.w * 0.06, k.h * 0.55, 0);
    },
  },
};

const HEADER: Record<string, FamilyDesign> = {
  usb: {
    label: "USB socket",
    draw(k) {
      k.box(k.metal2, k.w * 0.85, k.h * 0.8, k.d * 0.9, 0, 0, 0, true);
      k.box(k.ink, k.w * 0.06, k.h * 0.55, k.d * 0.75, -k.w * 0.41, k.h * 0.12, 0);
      k.box(k.body, k.w * 0.3, k.h * 0.14, k.d * 0.6, -k.w * 0.3, k.h * 0.4, 0);
      k.box(k.glow(), k.w * 0.4, k.h * 0.03, k.d * 0.08, 0, k.h * 0.8, 0);
      const head = k.box(k.glow(), k.w * 0.16, k.h * 0.03, k.d * 0.16, k.w * 0.22, k.h * 0.8, 0);
      head.rotation.y = Math.PI / 4;
    },
  },
  funnel: {
    label: "Funnel taking work in",
    draw(k) {
      const r = Math.min(k.h, k.d) * 0.48;
      k.cyl(k.body, r, k.w * 0.75, k.w * 0.08, 0, 0, { axis: "x", r2: r * 0.32, seg: 24, edge: true });
      k.ring(k.glow(), r, r * 0.07, -k.w * 0.3, r, 0, "x");
      k.cyl(k.metal, r * 0.3, k.w * 0.18, k.w * 0.4, r * 0.7, 0, { axis: "x" });
    },
  },
  chevrons: {
    label: "Arrows pointing in",
    draw(k) {
      k.box(k.base, k.w * 0.95, k.h * 0.15, k.d * 0.95, 0, 0, 0, true);
      const len = Math.min(k.w, k.d) * 0.42;
      for (const x of spread(3, k.w * 0.5)) {
        for (const side of [-1, 1]) {
          const bar = k.box(k.glow(undefined, 0.9), len, k.h * 0.25, len * 0.2, x, k.h * 0.15, side * len * 0.33);
          bar.rotation.y = side * Math.PI * 0.25;
        }
      }
    },
  },
  edge: {
    label: "Card-edge slot",
    draw(k) {
      k.box(k.dark, k.w * 0.6, k.h * 0.75, k.d * 0.95, 0, 0, 0, true);
      k.box(k.ink, k.w * 0.16, k.h * 0.06, k.d * 0.85, 0, k.h * 0.72, 0);
      for (const z of spread(8, k.d * 0.78)) {
        k.box(k.metal, k.w * 0.05, k.h * 0.06, k.d * 0.05, -k.w * 0.1, k.h * 0.73, z);
        k.box(k.metal, k.w * 0.05, k.h * 0.06, k.d * 0.05, k.w * 0.1, k.h * 0.73, z);
      }
      k.box(k.glow(), k.w * 0.6, k.h * 0.04, k.d * 0.04, 0, k.h * 0.3, k.d * 0.48);
    },
  },
  dsub: {
    label: "D-sub plug",
    draw(k) {
      k.box(k.metal2, k.w * 0.9, k.h * 0.3, k.d * 0.95, 0, 0, 0, true);
      const shell = k.cyl(k.dark, k.d * 0.42, k.w * 0.5, 0, k.h * 0.3, 0, { axis: "z", seg: 4, r2: k.d * 0.42 });
      shell.scale.set(0.9, 0.55, 1);
      for (const z of spread(5, k.d * 0.6)) k.ball(k.metal, short(k) * 0.05, -k.w * 0.1, k.h * 0.62, z, 8);
      for (const z of spread(4, k.d * 0.48)) k.ball(k.metal, short(k) * 0.05, k.w * 0.1, k.h * 0.62, z, 8);
      k.cyl(k.glow(), short(k) * 0.06, k.h * 0.03, 0, k.h * 0.3, k.d * 0.44);
    },
  },
  ramp: {
    label: "Ramp up onto the board",
    draw(k) {
      const ramp = k.box(k.body, k.w * 0.95, k.h * 0.12, k.d * 0.8, 0, k.h * 0.25, 0, true);
      ramp.rotation.z = Math.atan2(k.h * 0.5, k.w);
      for (const z of [-k.d * 0.42, k.d * 0.42]) {
        const rail = k.box(k.metal, k.w * 0.95, k.h * 0.18, k.d * 0.05, 0, k.h * 0.3, z);
        rail.rotation.z = ramp.rotation.z;
      }
      k.box(k.glow(), k.w * 0.25, k.h * 0.04, k.d * 0.5, k.w * 0.3, k.h * 0.62, 0);
    },
  },
};

const JACK: Record<string, FamilyDesign> = {
  rj45: {
    label: "Network jack",
    draw(k) {
      k.box(k.metal2, k.w * 0.85, k.h * 0.85, k.d * 0.85, 0, 0, 0, true);
      k.box(k.ink, k.w * 0.55, k.h * 0.06, k.d * 0.5, 0, k.h * 0.82, 0);
      k.box(k.dark, k.w * 0.2, k.h * 0.07, k.d * 0.16, 0, k.h * 0.83, -k.d * 0.2);
      k.box(k.glow("#4fd18b"), k.w * 0.12, k.h * 0.05, k.d * 0.08, -k.w * 0.3, k.h * 0.85, k.d * 0.34);
      k.box(k.glow(), k.w * 0.12, k.h * 0.05, k.d * 0.08, k.w * 0.3, k.h * 0.85, k.d * 0.34);
    },
  },
  cloud: {
    label: "Cloud",
    draw(k) {
      const r = short(k) * 0.2;
      k.ring(k.glow(undefined, 0.6), short(k) * 0.42, r * 0.08, 0, 0.01, 0);
      for (const [x, y, z, s] of [[-1.2, 0.3, 0, 1], [0, 0.6, 0, 1.35], [1.2, 0.3, 0, 1], [-0.5, 0.2, 0.7, 0.9], [0.6, 0.2, -0.6, 0.9], [0.3, 0.2, 0.8, 0.85]] as const) {
        k.ball(k.body, r * s, x * r, y * r, z * r, 16);
      }
    },
  },
  coax: {
    label: "Coax socket",
    draw(k) {
      const r = short(k) * 0.38;
      k.cyl(k.metal2, r, k.h * 0.22, 0, 0, 0, { seg: 6, edge: true });
      k.cyl(k.metal, r * 0.62, k.h * 0.5, 0, k.h * 0.22, 0, { seg: 20 });
      for (let i = 0; i < 4; i++) k.ring(k.metal2, r * 0.64, r * 0.04, 0, k.h * (0.3 + i * 0.1), 0);
      k.cyl(k.ink, r * 0.4, k.h * 0.02, 0, k.h * 0.72, 0);
      k.cyl(k.glow(), r * 0.1, k.h * 0.1, 0, k.h * 0.66, 0);
    },
  },
  dish: {
    label: "Dish facing out",
    draw(k) {
      const r = short(k) * 0.45;
      k.cyl(k.dark, r * 0.5, k.h * 0.1, 0, 0, 0, { edge: true });
      k.cyl(k.metal2, r * 0.08, k.h * 0.4, 0, k.h * 0.1, 0);
      const bowl = k.cyl(k.body, r, r * 0.35, 0, k.h * 0.4, 0, { r2: r * 0.2, seg: 28 });
      bowl.rotation.z = -0.6;
      k.ball(k.glow(), r * 0.12, r * 0.45, k.h * 0.75, 0);
    },
  },
  sfp: {
    label: "Fibre module",
    draw(k) {
      k.box(k.metal2, k.w * 0.85, k.h * 0.45, k.d * 0.5, -k.w * 0.05, 0, 0, true);
      k.box(k.dark, k.w * 0.15, k.h * 0.55, k.d * 0.55, k.w * 0.36, 0, 0, true);
      for (const z of [-k.d * 0.12, k.d * 0.12]) k.cyl(k.glow(), k.d * 0.07, k.w * 0.12, k.w * 0.48, k.h * 0.18, z, { axis: "x" });
      k.box(k.ink, k.w * 0.5, k.h * 0.02, k.d * 0.3, -k.w * 0.12, k.h * 0.45, 0);
    },
  },
  globe: {
    label: "Globe",
    draw(k) {
      const r = Math.min(short(k), k.h) * 0.42;
      k.cyl(k.dark, r * 0.5, k.h * 0.06, 0, 0, 0);
      k.ball(k.body, r, 0, k.h * 0.06, 0, 22);
      k.ring(k.metal, r * 1.02, r * 0.04, 0, k.h * 0.06 + r, 0);
      const meridian = k.ring(k.glow(undefined, 0.85), r * 1.04, r * 0.035, 0, k.h * 0.06 + r, 0, "x");
      meridian.rotation.z = 0.4;
    },
  },
};

const STANDEE: Record<string, FamilyDesign> = {
  ...PEOPLE,
  badge: {
    label: "ID badge",
    draw(k) {
      k.box(k.dark, k.w * 0.6, k.h * 0.05, k.d * 0.4, 0, 0, 0, true);
      k.box(k.body, k.w * 0.48, k.h * 0.7, k.d * 0.06, 0, k.h * 0.05, 0, true);
      k.cyl(k.glow(), k.w * 0.12, k.d * 0.02, 0, k.h * 0.5, k.d * 0.04, { axis: "z" });
      k.box(k.ink, k.w * 0.3, k.h * 0.04, k.d * 0.02, 0, k.h * 0.22, k.d * 0.035);
      k.ring(k.metal, k.w * 0.06, k.w * 0.015, 0, k.h * 0.82, 0, "z");
    },
  },
  bust: {
    label: "Head and shoulders",
    draw(k) {
      const r = short(k) * 0.36;
      k.box(k.dark, r * 1.6, k.h * 0.25, r * 1.6, 0, 0, 0, true);
      k.cyl(k.body, r, k.h * 0.25, 0, k.h * 0.25, 0, { r2: r * 1.1, seg: 22 });
      k.cyl(k.body, r * 0.25, k.h * 0.06, 0, k.h * 0.5, 0);
      k.ball(k.body, r * 0.55, 0, k.h * 0.54, 0, 18);
    },
  },
  headset: {
    label: "Head with a headset",
    draw(k) {
      const r = short(k) * 0.3;
      k.cyl(k.dark, r * 1.2, k.h * 0.08, 0, 0, 0, { edge: true });
      k.cyl(k.body, r * 0.7, k.h * 0.35, 0, k.h * 0.08, 0, { r2: r * 0.9 });
      const head = k.h * 0.43;
      k.ball(k.body, r * 0.75, 0, head, 0, 18);
      k.ring(k.metal, r * 0.82, r * 0.07, 0, head + r * 0.75, 0, "x", Math.PI);
      for (const side of [-1, 1]) k.cyl(k.glow(), r * 0.26, r * 0.18, 0, head + r * 0.5, side * r * 0.82, { axis: "z" });
      k.box(k.metal, r * 0.5, r * 0.06, r * 0.06, r * 0.25, head + r * 0.3, r * 0.82);
    },
  },
};

const RAIL: Record<string, FamilyDesign> = {
  busbar: {
    label: "Copper bar on bolts",
    draw(k) {
      k.box(k.metal, k.w * 0.98, k.h * 0.4, k.d * 0.45, 0, k.h * 0.3, 0, true);
      const n = Math.max(2, Math.round(k.w / (k.d * 1.6)));
      for (const x of spread(n, k.w * 0.85)) {
        k.box(k.dark, k.d * 0.5, k.h * 0.3, k.d * 0.7, x, 0, 0, true);
        k.cyl(k.metal2, k.d * 0.12, k.h * 0.12, x, k.h * 0.7, 0, { seg: 6 });
      }
    },
  },
  ribbon: {
    label: "Ribbon cable",
    draw(k) {
      const strands = 8;
      spread(strands, k.d * 0.6).forEach((z, i) => k.box(i === 0 ? k.glow() : i % 2 ? k.body : k.dark, k.w * 0.8, k.h * 0.2, (k.d * 0.6) / strands, 0, k.h * 0.1, z));
      for (const x of [-k.w * 0.44, k.w * 0.44]) k.box(k.dark, k.w * 0.1, k.h * 0.6, k.d * 0.85, x, 0, 0, true);
    },
  },
  heatpipe: {
    label: "Finned heat pipe",
    draw(k) {
      const r = Math.min(k.h, k.d) * 0.22;
      k.cyl(k.metal, r, k.w * 0.98, 0, k.h * 0.5 - r, 0, { axis: "x", seg: 14 });
      const n = Math.max(3, Math.round(k.w / (k.d * 0.35)));
      for (const x of spread(n, k.w * 0.8)) k.box(k.metal2, k.w * 0.015 + 0.01, k.h * 0.9, k.d * 0.85, x, 0, 0);
      k.box(k.glow(undefined, 0.7), k.w * 0.9, k.h * 0.04, k.d * 0.04, 0, k.h * 0.02, k.d * 0.43);
    },
  },
  slot: {
    label: "Long expansion slot",
    draw(k) {
      k.box(k.dark, k.w * 0.98, k.h * 0.6, k.d * 0.6, 0, 0, 0, true);
      k.box(k.ink, k.w * 0.92, k.h * 0.05, k.d * 0.16, 0, k.h * 0.58, 0);
      const n = Math.max(6, Math.round(k.w / (k.d * 0.25)));
      for (const x of spread(n, k.w * 0.88)) k.box(k.metal, k.w * 0.006 + 0.01, k.h * 0.05, k.d * 0.06, x, k.h * 0.59, -k.d * 0.11);
      k.box(k.body, k.w * 0.04, k.h * 0.9, k.d * 0.6, k.w * 0.47, 0, 0, true);
    },
  },
  spine: {
    label: "Spine with taps",
    draw(k) {
      k.box(k.body, k.w * 0.98, k.h * 0.4, k.d * 0.3, 0, 0, 0, true);
      const n = Math.max(3, Math.round(k.w / (k.d * 0.9)));
      spread(n, k.w * 0.85).forEach((x, i) => {
        const side = i % 2 ? 1 : -1;
        k.box(k.metal, k.d * 0.1, k.h * 0.15, k.d * 0.3, x, k.h * 0.12, side * k.d * 0.3);
        k.ball(k.glow(), k.d * 0.08, x, k.h * 0.06, side * k.d * 0.42, 10);
      });
    },
  },
};

// ---------------------------------------------------------------- the factory

const MACHINE: Record<string, FamilyDesign> = {
  press: {
    label: "Stamping press",
    draw(k) {
      k.box(k.dark, k.w * 0.9, k.h * 0.2, k.d * 0.8, 0, 0, 0, true);
      for (const x of [-k.w * 0.38, k.w * 0.38]) k.box(k.body, k.w * 0.12, k.h * 0.65, k.d * 0.5, x, k.h * 0.2, 0, true);
      k.box(k.body, k.w * 0.9, k.h * 0.18, k.d * 0.6, 0, k.h * 0.82, 0, true);
      k.box(k.metal, k.w * 0.5, k.h * 0.14, k.d * 0.45, 0, k.h * 0.52, 0, true);
      k.box(k.glow(), k.w * 0.5, k.h * 0.03, k.d * 0.03, 0, k.h * 0.6, k.d * 0.24);
    },
  },
  lathe: {
    label: "Lathe",
    draw(k) {
      k.box(k.dark, k.w * 0.95, k.h * 0.35, k.d * 0.55, 0, 0, 0, true);
      k.box(k.body, k.w * 0.25, k.h * 0.45, k.d * 0.6, -k.w * 0.35, k.h * 0.35, 0, true);
      k.cyl(k.metal, k.h * 0.18, k.w * 0.08, -k.w * 0.18, k.h * 0.42, 0, { axis: "x", seg: 6 });
      k.cyl(k.glow(undefined, 0.85), k.h * 0.07, k.w * 0.4, k.w * 0.06, k.h * 0.53, 0, { axis: "x" });
      k.box(k.body, k.w * 0.14, k.h * 0.32, k.d * 0.45, k.w * 0.36, k.h * 0.35, 0, true);
    },
  },
  kiln: {
    label: "Kiln with a chimney",
    draw(k) {
      const r = short(k) * 0.42;
      k.box(k.dark, k.w * 0.9, k.h * 0.2, k.d * 0.9, 0, 0, 0, true);
      const dome = k.ball(k.body, r, -k.w * 0.05, k.h * 0.2 - r * 0.35, 0, 22);
      dome.scale.y = 0.95;
      k.box(k.glow("#ff9a3c"), r * 0.6, r * 0.4, r * 0.2, -k.w * 0.05, k.h * 0.22, r * 0.85);
      k.cyl(k.metal2, short(k) * 0.08, k.h * 0.95, k.w * 0.32, 0, -k.d * 0.25);
    },
  },
  mixer: {
    label: "Mixing vat",
    draw(k) {
      const r = short(k) * 0.4;
      for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) k.box(k.metal2, r * 0.1, k.h * 0.25, r * 0.1, x * r * 0.7, 0, z * r * 0.7);
      k.cyl(k.body, r, k.h * 0.45, 0, k.h * 0.25, 0, { seg: 26, edge: true });
      k.ring(k.glow(), r * 1.01, r * 0.05, 0, k.h * 0.55, 0);
      k.box(k.dark, r * 0.6, k.h * 0.2, r * 0.6, 0, k.h * 0.7, 0, true);
      k.cyl(k.metal, r * 0.06, k.h * 0.1, 0, k.h * 0.9, 0);
    },
  },
  cnc: {
    label: "Enclosed mill with a window",
    draw(k) {
      k.box(k.body, k.w * 0.8, k.h * 0.85, k.d * 0.8, -k.w * 0.08, 0, 0, true);
      k.box(k.ink, k.w * 0.45, k.h * 0.4, k.d * 0.02, -k.w * 0.12, k.h * 0.3, k.d * 0.4);
      k.box(k.glow(undefined, 0.65), k.w * 0.4, k.h * 0.35, k.d * 0.02, -k.w * 0.12, k.h * 0.32, k.d * 0.41);
      const panel = k.box(k.dark, k.w * 0.14, k.h * 0.35, k.d * 0.3, k.w * 0.4, k.h * 0.3, k.d * 0.15, true);
      panel.rotation.y = -0.4;
    },
  },
  robocell: {
    label: "Robot cell behind a fence",
    draw(k) {
      k.box(k.base, k.w * 0.95, k.h * 0.04, k.d * 0.95, 0, 0, 0);
      for (const x of spread(4, k.w * 0.9)) for (const z of [-k.d * 0.45, k.d * 0.45]) k.box(k.metal2, k.w * 0.02 + 0.01, k.h * 0.4, 0.02, x, 0, z);
      for (const z of [-k.d * 0.45, k.d * 0.45]) k.box(k.metal2, k.w * 0.9, k.h * 0.03, 0.02, 0, k.h * 0.38, z);
      const r = short(k) * 0.12;
      k.cyl(k.dark, r, k.h * 0.12, 0, 0, 0);
      const upper = k.box(k.body, r * 0.6, k.h * 0.55, r * 0.6, 0, k.h * 0.12, 0, true);
      upper.rotation.z = 0.35;
      const fore = k.box(k.body, k.w * 0.28, r * 0.5, r * 0.5, k.w * 0.16, k.h * 0.62, 0, true);
      fore.rotation.z = -0.25;
      k.ball(k.glow(), r * 0.35, k.w * 0.3, k.h * 0.45, 0);
    },
  },
};

const RACKS: Record<string, FamilyDesign> = {
  silos: {
    label: "Silos",
    draw(k) {
      const xs = spread(3, k.w * 0.6);
      const r = Math.min(k.w * 0.15, k.d * 0.4);
      xs.forEach((x, i) => {
        k.cyl(i === 1 ? k.dark : k.body, r, k.h * 0.7, x, 0, 0, { seg: 22, edge: true });
        k.cone(k.metal2, r, k.h * 0.2, x, k.h * 0.7, 0, 22);
        k.ring(k.glow(undefined, 0.8), r * 1.01, r * 0.05, x, k.h * 0.5, 0);
      });
      k.box(k.metal, k.w * 0.7, k.h * 0.03, k.d * 0.08, 0, k.h * 0.88, 0);
    },
  },
  tanks: {
    label: "Tanks on saddles",
    draw(k) {
      const r = Math.min(k.h * 0.38, k.d * 0.22);
      for (const z of [-k.d * 0.24, k.d * 0.24]) {
        for (const x of [-k.w * 0.3, k.w * 0.3]) k.box(k.dark, k.w * 0.08, k.h * 0.25, r * 1.6, x, 0, z);
        k.cyl(k.body, r, k.w * 0.85, 0, k.h * 0.12, z, { axis: "x", seg: 22, edge: true });
        k.ring(k.glow(undefined, 0.8), r * 1.01, r * 0.05, k.w * 0.2, k.h * 0.12 + r, z, "x");
      }
    },
  },
  warehouse: {
    label: "Barrel-roofed store",
    draw(k) {
      const wall = k.h * 0.55;
      k.box(k.body, k.w * 0.92, wall, k.d * 0.9, 0, 0, 0, true);
      const r = k.d * 0.45;
      k.cyl(k.metal2, r, k.w * 0.94, 0, wall - r, 0, { axis: "x", seg: 24 });
      k.box(k.ink, k.w * 0.25, wall * 0.6, k.d * 0.02, 0, 0, k.d * 0.45);
      k.box(k.glow(), k.w * 0.25, k.h * 0.04, k.d * 0.03, 0, wall * 0.66, k.d * 0.46);
    },
  },
  pallets: {
    label: "Pallets of crates",
    draw(k) {
      const xs = spread(3, k.w * 0.6);
      const zs = spread(2, k.d * 0.5);
      xs.forEach((x, i) =>
        zs.forEach((z, j) => {
          k.box(k.metal2, k.w * 0.26, k.h * 0.08, k.d * 0.4, x, 0, z);
          const stack = 1 + ((i * 2 + j) % 3);
          for (let s = 0; s < stack; s++) k.box(s === stack - 1 && (i + j) % 2 === 0 ? k.glow(undefined, 0.8) : k.body, k.w * 0.22, k.h * 0.26, k.d * 0.34, x, k.h * 0.08 + s * k.h * 0.27, z, true);
        }),
      );
    },
  },
  carousel: {
    label: "Vertical carousel",
    draw(k) {
      k.box(k.body, k.w * 0.6, k.h * 0.95, k.d * 0.6, 0, 0, 0, true);
      for (const y of spread(5, k.h * 0.7)) k.box(k.dark, k.w * 0.5, k.h * 0.05, k.d * 0.02, 0, k.h * 0.45 + y, k.d * 0.3);
      k.box(k.glow(), k.w * 0.6, k.h * 0.05, k.d * 0.03, 0, k.h * 0.12, k.d * 0.31);
      k.box(k.dark, k.w * 0.9, k.h * 0.05, k.d * 0.9, 0, 0, 0);
    },
  },
  vault: {
    label: "Vault door",
    draw(k) {
      k.box(k.body, k.w * 0.9, k.h * 0.9, k.d * 0.75, 0, 0, -k.d * 0.1, true);
      const r = Math.min(k.w, k.h) * 0.34;
      k.cyl(k.metal2, r, k.d * 0.12, 0, k.h * 0.45 - r, k.d * 0.3, { axis: "z", seg: 28 });
      for (let i = 0; i < 3; i++) {
        const spoke = k.box(k.metal, r * 1.1, r * 0.08, r * 0.08, 0, k.h * 0.45 - r * 0.04, k.d * 0.38);
        spoke.rotation.z = (i * Math.PI) / 3;
      }
      k.ring(k.glow(), r * 0.95, r * 0.04, 0, k.h * 0.45, k.d * 0.37, "z");
    },
  },
};

const GATEHOUSE: Record<string, FamilyDesign> = {
  boom: {
    label: "Booth and boom",
    draw(k) {
      k.box(k.body, k.w * 0.25, k.h * 0.8, k.d * 0.85, -k.w * 0.36, 0, 0, true);
      k.box(k.glow(undefined, 0.6), k.w * 0.26, k.h * 0.2, k.d * 0.86, -k.w * 0.36, k.h * 0.45, 0);
      k.box(k.dark, k.w * 0.08, k.h * 0.4, k.d * 0.3, -k.w * 0.18, 0, 0);
      spread(6, k.w * 0.6).forEach((x, i) => k.box(i % 2 ? k.ink : k.glow("#ffc857"), k.w * 0.1, k.h * 0.06, k.d * 0.12, x + k.w * 0.16, k.h * 0.36, 0));
    },
  },
  rollerdoor: {
    label: "Roller door",
    draw(k) {
      k.box(k.body, k.w * 0.95, k.h * 0.95, k.d * 0.5, 0, 0, -k.d * 0.2, true);
      for (const y of spread(7, k.h * 0.6)) k.box(k.metal2, k.w * 0.55, k.h * 0.07, k.d * 0.05, 0, k.h * 0.35 + y, k.d * 0.07);
      for (const x of [-k.w * 0.32, k.w * 0.32]) k.box(k.glow("#ffc857"), k.w * 0.05, k.h * 0.2, k.d * 0.15, x, 0, k.d * 0.15);
      k.ball(k.glow(), k.h * 0.05, 0, k.h * 0.86, k.d * 0.1);
    },
  },
  turnstile: {
    label: "Turnstiles",
    draw(k) {
      for (const x of spread(3, k.w * 0.7)) {
        k.box(k.body, k.w * 0.1, k.h * 0.55, k.d * 0.35, x, 0, 0, true);
        for (let i = 0; i < 3; i++) {
          const arm = k.box(k.metal, k.w * 0.18, k.h * 0.03, k.d * 0.04, x + k.w * 0.09, k.h * 0.45, 0);
          arm.rotation.x = (i * Math.PI * 2) / 3;
        }
        k.box(k.glow(), k.w * 0.06, k.h * 0.04, k.d * 0.1, x, k.h * 0.55, 0);
      }
    },
  },
  archway: {
    label: "Arch with a sign",
    draw(k) {
      for (const x of [-k.w * 0.38, k.w * 0.38]) k.box(k.body, k.w * 0.14, k.h * 0.8, k.d * 0.8, x, 0, 0, true);
      k.box(k.body, k.w * 0.92, k.h * 0.18, k.d * 0.8, 0, k.h * 0.8, 0, true);
      k.box(k.glow(), k.w * 0.5, k.h * 0.1, k.d * 0.04, 0, k.h * 0.84, k.d * 0.41);
      k.box(k.metal2, k.w * 0.6, k.h * 0.02, k.d * 0.8, 0, 0, 0);
    },
  },
  hopper: {
    label: "Intake hopper",
    draw(k) {
      const r = Math.min(k.w, k.d) * 0.45;
      for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) k.box(k.metal2, r * 0.08, k.h * 0.45, r * 0.08, x * r * 0.55, 0, z * r * 0.55);
      k.cyl(k.body, r, k.h * 0.45, 0, k.h * 0.4, 0, { r2: r * 0.25, seg: 4, edge: true }).rotation.y = Math.PI / 4;
      k.ring(k.glow(), r * 0.72, r * 0.05, 0, k.h * 0.85, 0);
    },
  },
  ramp: {
    label: "Loading ramp",
    draw(k) {
      const ramp = k.box(k.body, k.w * 0.95, k.h * 0.1, k.d * 0.8, 0, k.h * 0.2, 0, true);
      ramp.rotation.z = Math.atan2(k.h * 0.4, k.w);
      for (const x of spread(3, k.w * 0.5)) {
        for (const side of [-1, 1]) {
          const bar = k.box(k.glow(undefined, 0.9), k.d * 0.25, k.h * 0.03, k.d * 0.06, x, k.h * 0.32 + x * 0.35 * (k.h / k.w), side * k.d * 0.09);
          bar.rotation.y = side * Math.PI * 0.25;
        }
      }
    },
  },
};

const TRUCK: Record<string, FamilyDesign> = {
  van: {
    label: "Van",
    draw(k) {
      const r = Math.min(k.h * 0.14, k.d * 0.16);
      k.box(k.body, k.w * 0.72, k.h * 0.6, k.d * 0.75, -k.w * 0.1, r, 0, true);
      k.box(k.body, k.w * 0.22, k.h * 0.4, k.d * 0.75, k.w * 0.36, r, 0, true);
      k.box(k.ink, k.w * 0.03, k.h * 0.18, k.d * 0.6, k.w * 0.47, r + k.h * 0.2, 0);
      for (const x of [-k.w * 0.3, k.w * 0.3]) for (const z of [-k.d * 0.38, k.d * 0.38]) k.cyl(k.ink, r, k.d * 0.08, x, 0, z, { axis: "z" });
      k.box(k.glow(), k.w * 0.6, k.h * 0.05, k.d * 0.02, -k.w * 0.1, r + k.h * 0.3, k.d * 0.38);
    },
  },
  train: {
    label: "Wagon on rails",
    draw(k) {
      for (const z of [-k.d * 0.3, k.d * 0.3]) k.box(k.metal, k.w * 0.98, k.h * 0.04, k.d * 0.05, 0, 0, z);
      for (const x of spread(5, k.w * 0.9)) k.box(k.dark, k.w * 0.05, k.h * 0.02, k.d * 0.8, x, 0, 0);
      const r = k.h * 0.1;
      for (const x of [-k.w * 0.3, k.w * 0.3]) for (const z of [-k.d * 0.3, k.d * 0.3]) k.cyl(k.metal2, r, k.d * 0.06, x, k.h * 0.04, z, { axis: "z" });
      k.box(k.body, k.w * 0.85, k.h * 0.55, k.d * 0.7, 0, k.h * 0.2, 0, true);
      for (const x of spread(4, k.w * 0.6)) k.box(k.dark, k.w * 0.02, k.h * 0.5, k.d * 0.02, x, k.h * 0.22, k.d * 0.35);
      k.box(k.glow(), k.w * 0.85, k.h * 0.04, k.d * 0.71, 0, k.h * 0.75, 0);
    },
  },
  ship: {
    label: "Container ship",
    draw(k) {
      k.box(k.dark, k.w * 0.8, k.h * 0.28, k.d * 0.8, -k.w * 0.05, 0, 0, true);
      const bow = k.cyl(k.dark, k.d * 0.4, k.w * 0.15, k.w * 0.42, 0, 0, { seg: 3 });
      bow.scale.set(1, k.h * 0.28 / (k.w * 0.15), 1);
      const colours = [k.body, k.glow(undefined, 0.8), k.metal2];
      spread(4, k.w * 0.5).forEach((x, i) => spread(2, k.d * 0.4).forEach((z, j) => k.box(colours[(i + j) % 3]!, k.w * 0.13, k.h * 0.18, k.d * 0.34, x - k.w * 0.1, k.h * 0.28 + ((i + j) % 2) * k.h * 0.18, z, true)));
      k.box(k.body, k.w * 0.1, k.h * 0.6, k.d * 0.5, -k.w * 0.4, k.h * 0.28, 0, true);
    },
  },
  plane: {
    label: "Cargo plane",
    draw(k) {
      const r = Math.min(k.h, k.d) * 0.16;
      k.cyl(k.body, r, k.w * 0.9, 0, k.h * 0.2, 0, { axis: "x", seg: 16, edge: true });
      k.box(k.body, k.w * 0.24, k.h * 0.04, k.d * 0.98, k.w * 0.02, k.h * 0.2 + r, 0, true);
      k.box(k.body, k.w * 0.1, k.h * 0.03, k.d * 0.4, -k.w * 0.4, k.h * 0.2 + r, 0);
      k.box(k.body, k.w * 0.1, k.h * 0.4, k.h * 0.03, -k.w * 0.4, k.h * 0.2 + r, 0, true);
      for (const z of [-k.d * 0.25, k.d * 0.25]) k.cyl(k.glow(), r * 0.5, k.w * 0.12, k.w * 0.06, k.h * 0.2 + r * 0.1, z, { axis: "x" });
      k.box(k.dark, k.w * 0.5, k.h * 0.02, k.d * 0.2, 0, 0, 0);
    },
  },
  crane: {
    label: "Port crane over a box",
    draw(k) {
      for (const x of [-k.w * 0.38, k.w * 0.38]) for (const z of [-k.d * 0.38, k.d * 0.38]) k.box(k.metal2, k.w * 0.05, k.h * 0.9, k.d * 0.06, x, 0, z);
      k.box(k.body, k.w * 0.95, k.h * 0.1, k.d * 0.8, 0, k.h * 0.86, 0, true);
      k.box(k.dark, k.w * 0.15, k.h * 0.1, k.d * 0.3, k.w * 0.1, k.h * 0.76, 0);
      k.box(k.metal, k.w * 0.01 + 0.01, k.h * 0.3, 0.01, k.w * 0.1, k.h * 0.46, 0);
      k.box(k.glow(undefined, 0.85), k.w * 0.4, k.h * 0.2, k.d * 0.35, k.w * 0.1, k.h * 0.26, 0, true);
    },
  },
  courier: {
    label: "Delivery drone with a parcel",
    draw(k) {
      const y = k.h * 0.6;
      k.box(k.body, k.w * 0.3, k.h * 0.12, k.d * 0.3, 0, y, 0, true);
      for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
        k.box(k.metal, k.w * 0.25, k.h * 0.03, k.d * 0.05, x * k.w * 0.2, y + k.h * 0.08, z * k.d * 0.2);
        k.cyl(k.glow(undefined, 0.5), Math.min(k.w, k.d) * 0.14, k.h * 0.02, x * k.w * 0.32, y + k.h * 0.12, z * k.d * 0.32, { seg: 18 });
      }
      k.box(k.metal2, 0.01, k.h * 0.15, 0.01, 0, y - k.h * 0.15, 0);
      k.box(k.dark, k.w * 0.28, k.h * 0.25, k.d * 0.28, 0, y - k.h * 0.4, 0, true);
      k.ring(k.glow(undefined, 0.5), Math.min(k.w, k.d) * 0.3, 0.01, 0, 0.01, 0);
    },
  },
};

const WORKER: Record<string, FamilyDesign> = {
  ...PEOPLE,
  vest: {
    label: "Hi-vis vest and hard hat",
    draw(k) {
      const r = short(k) * 0.34;
      k.cyl(k.dark, r * 0.8, k.h * 0.35, 0, 0, 0, { r2: r * 0.7 });
      k.cyl(k.body, r, k.h * 0.3, 0, k.h * 0.35, 0, { r2: r * 0.85 });
      for (const y of [0.42, 0.55]) k.ring(k.glow("#ffc857"), r * 0.95, r * 0.06, 0, k.h * y, 0);
      k.ball(k.body, r * 0.55, 0, k.h * 0.66, 0);
      k.cyl(k.glow("#ffc857"), r * 0.7, r * 0.3, 0, k.h * 0.66 + r * 0.7, 0, { r2: r * 0.62 });
    },
  },
  forklift: {
    label: "Driver on a forklift",
    draw(k) {
      const r = Math.min(k.h, short(k)) * 0.12;
      k.box(k.body, k.w * 0.55, k.h * 0.25, k.d * 0.6, -k.w * 0.05, r, 0, true);
      for (const x of [-k.w * 0.25, k.w * 0.15]) for (const z of [-k.d * 0.3, k.d * 0.3]) k.cyl(k.ink, r, k.d * 0.08, x, 0, z, { axis: "z" });
      k.box(k.metal2, k.w * 0.04, k.h * 0.85, k.d * 0.45, k.w * 0.28, 0, 0);
      for (const z of [-k.d * 0.15, k.d * 0.15]) k.box(k.metal, k.w * 0.25, k.h * 0.03, k.d * 0.06, k.w * 0.42, k.h * 0.05, z);
      k.ball(k.glow("#ffc857"), r * 1.1, -k.w * 0.08, k.h * 0.25 + r * 2.2, 0);
      for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) k.box(k.metal2, k.w * 0.02, k.h * 0.45, k.w * 0.02, -k.w * 0.08 + x * k.w * 0.18, k.h * 0.3, z * k.d * 0.25);
      k.box(k.dark, k.w * 0.42, k.h * 0.03, k.d * 0.55, -k.w * 0.08, k.h * 0.75, 0);
    },
  },
  desk: {
    label: "At a desk",
    draw(k) {
      const u = short(k);
      k.box(k.dark, u * 0.8, k.h * 0.04, u * 0.45, 0, k.h * 0.38, -u * 0.1, true);
      for (const x of [-u * 0.36, u * 0.36]) k.box(k.metal2, u * 0.04, k.h * 0.38, u * 0.4, x, 0, -u * 0.1);
      k.box(k.ink, u * 0.36, k.h * 0.2, u * 0.03, 0, k.h * 0.42, -u * 0.28);
      k.box(k.glow(), u * 0.32, k.h * 0.16, u * 0.01, 0, k.h * 0.44, -u * 0.26);
      k.cyl(k.body, u * 0.14, k.h * 0.5, 0, 0, u * 0.25, { r2: u * 0.12 });
      k.ball(k.body, u * 0.1, 0, k.h * 0.5, u * 0.25);
    },
  },
};

const MAIN: Record<string, FamilyDesign> = {
  pipes: {
    label: "Pipes on stands",
    draw(k) {
      const n = Math.max(2, Math.round(k.w / (k.d * 1.5)));
      for (const x of spread(n, k.w * 0.9)) k.box(k.metal2, k.d * 0.08, k.h * 0.6, k.d * 0.9, x, 0, 0);
      const r = Math.min(k.h, k.d) * 0.13;
      spread(3, k.d * 0.6).forEach((z, i) => k.cyl(i === 1 ? k.glow(undefined, 0.85) : k.body, r, k.w * 0.98, 0, k.h * 0.6, z, { axis: "x", seg: 14 }));
    },
  },
  tray: {
    label: "Cable ladder",
    draw(k) {
      for (const z of [-k.d * 0.42, k.d * 0.42]) k.box(k.metal2, k.w * 0.98, k.h * 0.3, k.d * 0.06, 0, k.h * 0.4, z);
      const n = Math.max(4, Math.round(k.w / (k.d * 0.5)));
      for (const x of spread(n, k.w * 0.92)) k.box(k.metal2, k.d * 0.05, k.h * 0.05, k.d * 0.84, x, k.h * 0.4, 0);
      spread(4, k.d * 0.6).forEach((z, i) => k.cyl(i === 0 ? k.glow() : k.body, k.d * 0.07, k.w * 0.94, 0, k.h * 0.45, z, { axis: "x", seg: 8 }));
      for (const x of spread(Math.max(2, Math.round(n / 3)), k.w * 0.8)) k.box(k.dark, k.d * 0.06, k.h * 0.4, k.d * 0.06, x, 0, 0);
    },
  },
  busduct: {
    label: "Bus duct with tap boxes",
    draw(k) {
      k.box(k.body, k.w * 0.98, k.h * 0.4, k.d * 0.45, 0, k.h * 0.45, 0, true);
      const n = Math.max(2, Math.round(k.w / (k.d * 1.4)));
      for (const x of spread(n, k.w * 0.8)) {
        k.box(k.dark, k.d * 0.45, k.h * 0.4, k.d * 0.35, x, k.h * 0.05, k.d * 0.15, true);
        k.box(k.glow(), k.d * 0.15, k.h * 0.06, k.d * 0.02, x, k.h * 0.3, k.d * 0.33);
      }
    },
  },
  hookline: {
    label: "Overhead hook line",
    draw(k) {
      const n = Math.max(2, Math.round(k.w / (k.d * 2)));
      for (const x of spread(n, k.w * 0.9)) k.box(k.metal2, k.d * 0.1, k.h * 0.95, k.d * 0.1, x, 0, 0);
      k.box(k.body, k.w * 0.98, k.h * 0.08, k.d * 0.25, 0, k.h * 0.88, 0, true);
      const m = Math.max(3, Math.round(k.w / (k.d * 0.8)));
      spread(m, k.w * 0.85).forEach((x, i) => {
        k.box(k.metal, 0.01, k.h * 0.3, 0.01, x, k.h * 0.58, 0);
        k.box(i % 3 === 0 ? k.glow(undefined, 0.85) : k.dark, k.d * 0.3, k.h * 0.2, k.d * 0.3, x, k.h * 0.38, 0, true);
      });
    },
  },
  steam: {
    label: "Lagged pipe with valves",
    draw(k) {
      const r = Math.min(k.h, k.d) * 0.3;
      k.cyl(k.body, r, k.w * 0.98, 0, k.h * 0.1, 0, { axis: "x", seg: 16, edge: true });
      const n = Math.max(2, Math.round(k.w / (k.d * 1.8)));
      for (const x of spread(n, k.w * 0.75)) {
        k.ring(k.metal2, r * 1.05, r * 0.08, x, k.h * 0.1 + r, 0, "x");
        k.cyl(k.metal, r * 0.12, r * 0.6, x, k.h * 0.1 + r * 1.8, 0);
        k.ring(k.glow("#ff6b6b"), r * 0.45, r * 0.07, x, k.h * 0.1 + r * 2.4, 0);
      }
    },
  },
};

/** Every design but the layout's own, per family part. */
export const FAMILY_STYLES: Record<string, Record<string, FamilyDesign>> = {
  chip: CHIP,
  memory: MEMORY,
  header: HEADER,
  jack: JACK,
  standee: STANDEE,
  rail: RAIL,
  machine: MACHINE,
  racks: RACKS,
  gatehouse: GATEHOUSE,
  truck: TRUCK,
  worker: WORKER,
  main: MAIN,
};

/** The parts that run long (a bus bar, a utility main): their designs are drawn along x and turned to fit. */
const LONG = new Set(["rail", "main"]);

/** The design names for a family part, today's first, with their row labels. */
export function familyStyleChoices(base: string): [string, string][] {
  return [["today", "Today"], ...Object.entries(FAMILY_STYLES[base] ?? {}).map(([name, d]): [string, string] => [name, d.label])];
}

/** A family part drawn in a design, or null when `style` is the layout's own. */
export function familyDesign(base: string, style: string, p: Params, ctx: BuildContext, size: readonly [number, number, number], palette: Palette): THREE.Group | null {
  const design = FAMILY_STYLES[base]?.[style];
  if (!design) return null;
  const turn = LONG.has(base) && size[2] > size[0];
  const drawn: readonly [number, number, number] = turn ? [size[2], size[1], size[0]] : size;
  const kit = kitFor(ACCENT[base] ?? "#94a3b8", p, ctx, drawn, palette);
  design.draw(kit);
  if (turn) {
    const inner = kit.out;
    const turned = new THREE.Group();
    inner.rotation.y = Math.PI / 2;
    turned.add(inner);
    kit.out = turned;
  }
  return fitted(kit, size, p);
}

/** A family part that draws a design when its far stand-in asks for one (`famStyle`), and itself otherwise. */
export function withDesigns(base: string, shape: NodeShape, palette: Palette): NodeShape {
  return {
    ...shape,
    bounds: (p) => shape.bounds(p),
    build(p, ctx) {
      const style = str(p, "famStyle", "");
      if (style) {
        const [w, h, d] = shape.bounds(p);
        const drawn = familyDesign(base, style, p, ctx, [w, h, d], palette);
        if (drawn) return drawn;
      }
      return shape.build.call(shape, p, ctx);
    },
  };
}
