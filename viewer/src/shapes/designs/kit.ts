// The drawing kit for designs (shapes/designs): a few primitives that know the part's size and the layout's materials.
//
// The same design serves every layout: the circuit hands the kit a dark package and gold legs, the factory a concrete
// pad and steel. What sticks out of the part's bounds is brought in, so a design never moves the layout.
import * as THREE from "three";
import { at, group, halo } from "../kit";
import type { Finish } from "../surfaces";
import { num, type BuildContext, type Params } from "../types";

export type Size = readonly [number, number, number];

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
  /** The part's own light colour. */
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

export function kitFor(accent: string, p: Params, ctx: BuildContext, size: Size, palette: Palette): Kit {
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

/** Draws one part on a kit. */
export type Design = (k: Kit) => void;

/**
 * A design drawn at about the part's size, with whatever sticks out brought in by one uniform scale and set back on
 * the floor and centred, so every design takes exactly the part's room; with the part's halo when it has one.
 */
export function fitted(kit: Kit, size: Size, p: Params): THREE.Group {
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
