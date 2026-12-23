// The components that stand on a board. Each takes the same params as the
// core shape it replaces, so a look made for a `block` draws as a `chip`
// without the atlas knowing. All are centred on the origin and fill `bounds`.
// The maintainer picked each look in shape review round 6; every part carries the same
// data as the factory shape it stands in for.
//
//   chip     a unit of code: a dark marked package. Its name is printed on the
//            top (circuit/marking.ts), the stripe down its left edge is its
//            colour, lit up to the gauge (`fill`) in its good-to-bad colour,
//            and it has one tick per part inside (`floors`). Its only legs
//            are the ones its links land on.
//   smd      a single symbol: the package says its kind (a two-ended part for a
//            function, a square chip for a class, a banded diode for a type, a
//            round part for a value). Public ones have gold ends and a lit dot.
//   memory   a datastore: a memory carrier, a small board with a column of
//            chips per schema, one chip per table, and a clear capacitor at the
//            end filled to how full the store is when it is monitored. A table
//            (`stick`) is one column, one chip per column of the table.
//   glasslid a closed area on a small board: smoked glass over a low model of
//            what is inside, each part where it stands when the area is open.
//   header   a way in: a shrouded socket with a short ribbon, one wire per lane,
//            glowing in time with incoming calls (`rate`) when monitored.
//   jack     an outside service: ganged network ports facing up, one per
//            endpoint you call. A plug sits in one port per caller group, its
//            cable bending back off the rear, and each port's activity light
//            blinks at the call rate (`rate`).
//   standee  someone who uses it: the factory's standee on a gold pad, with
//            one ring per story they start.
//   rom      an artifact: a package with a window, one lit line per file.
//   module   a closed repository or system: a daughterboard raised on pin
//            headers, one chip on it per thing inside.
//   package  a closed folder on a big board: a moulded package that fills the
//            folder's outline exactly, so opening it reveals what is inside
//            and moves nothing. It is taller the more it holds, and has one
//            row of balls along each side per level of folders inside.
//   rail     something almost everything links to (view/rails.ts): a copper
//            bus bar. Links to it are not drawn as wires.
//   crystal  a coordinator: a clock crystal on a base. Its links land on the
//            base, and the light on the can beats at the dispatch rate.
//   led      an entry point: an LED on two legs that flashes once per run.
import * as THREE from "three";
import { lidInside } from "./lids";
import { at, group, halo } from "../shapes/kit";
import { stacks, tank } from "../shapes/core/drum";
import { figure } from "../shapes/core/figure";
import { flag, num, str, type BuildContext, type NodeShape, type Params } from "../shapes/types";
import { unpackMini } from "../shapes/mini";
import { parseActivity, type Activity } from "../shapes/activity";
import { mixHex } from "../style/themes";
import { bodyColor, boxes, colored, COPPER, GOLD, mesh, PACKAGE, plain, TIN, type Box } from "./kit";

const LEG = 0.1; // How far a leg reaches out from the body.
const LEG_W = 0.05;
const LEG_H = 0.045;
const PITCH = 0.14;
const STANDOFF = 0.035; // The gap under a package.

/** Legs along all four sides of a w by d body, feet on the floor at `y`. */
function legs(w: number, d: number, y: number): Box[] {
  const out: Box[] = [];
  const along = (length: number) => Math.max(2, Math.floor((length - 0.08) / PITCH));
  const nx = along(w);
  for (let i = 0; i < nx; i++) {
    const x = (i - (nx - 1) / 2) * PITCH;
    for (const side of [-1, 1]) out.push([LEG_W, LEG_H, LEG, x, y + LEG_H / 2, side * (d / 2 + LEG / 2 - 0.01)]);
  }
  const nz = along(d);
  for (let i = 0; i < nz; i++) {
    const z = (i - (nz - 1) / 2) * PITCH;
    for (const side of [-1, 1]) out.push([LEG, LEG_H, LEG_W, side * (w / 2 + LEG / 2 - 0.01), y + LEG_H / 2, z]);
  }
  return out;
}

/** Body size of a chip from a block's params: the footprint grows with the height the atlas gave. */
function chipBody(p: Params): [number, number, number] {
  const tall = num(p, "height", 1);
  const grow = 0.75 + 0.28 * Math.sqrt(Math.max(0.1, tall));
  return [num(p, "width", 1) * grow, Math.min(1.6, 0.16 + 0.17 * tall), num(p, "depth", 1) * grow];
}

/** The package a plain module is drawn as (circuit/variety.ts picks it from a fact). */
const FAMILIES = new Set(["gull", "sop", "qfn", "bga"]);
function familyOf(p: Params): string {
  const family = str(p, "family", "gull");
  return FAMILIES.has(family) ? family : "gull";
}

/** Good to bad for a 0 to 1 measure where more is better (health, coverage). */
function gaugeColor(v: number, ctx: BuildContext): string {
  const t = ctx.theme.tokens;
  return v > 0.7 ? (t.good ?? "#4fd18b") : v > 0.4 ? (t.warn ?? "#ffc857") : (t.bad ?? "#ff6b6b");
}

const clampInt = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));
const MAX_DIES = 12;

/** A light with a material of its own, so it can blink without touching shared ones. Decoration: never picked. */
function blinker(geometry: THREE.BufferGeometry, color: string, opacity: number, dark: boolean): THREE.Mesh {
  const m = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: dark ? THREE.AdditiveBlending : THREE.NormalBlending }),
  );
  m.userData.decoration = true;
  return m;
}
const setOpacity = (m: THREE.Mesh, v: number) => ((m.material as THREE.MeshBasicMaterial).opacity = v);

/** Reads cool, writes warm, failing red: the colour a busy part lights in. */
function activityColor(a: Activity, ctx: BuildContext, base: string): string {
  if (a.bad) return ctx.theme.tokens.bad ?? "#ff6b6b";
  return a.write ? "#ffb347" : base;
}
const READ = "#5ad1ff";

/** Several lights, each flashing at its own rate, out of step with each other: one `tick` for a shape. */
function flasher(lights: { mesh: THREE.Mesh; rate: number; peak: number }[], duty = 0.3, rest = 0): ((t: number) => void) | null {
  const busy = lights.filter((l) => l.rate > 0);
  if (!busy.length) return null;
  return (t: number) => busy.forEach((l, i) => setOpacity(l.mesh, ((t * l.rate + i * 0.37) % 1 < duty ? 1 : rest) * l.peak));
}

/** Join tick functions: a shape has one `userData.tick`. */
function ticks(...fns: (((t: number) => void) | null | undefined)[]): ((t: number) => void) | undefined {
  const all = fns.filter((f): f is (t: number) => void => Boolean(f));
  if (!all.length) return undefined;
  return all.length === 1 ? all[0] : (t: number) => all.forEach((f) => f(t));
}

/** How wide the colour stripe down a marked package's left edge is. */
const stripeOf = (w: number) => Math.min(0.16, w * 0.14);

/**
 * Where a part's top can be written on, for the layer that marks names on parts (circuit/marking.ts):
 * the free rectangle of its top face, relative to the part's centre, and the height of that face.
 */
export interface Face {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  y: number;
}

export function chipFace(p: Params): Face {
  const [w, h, d] = chipBody(p);
  return { x0: -w / 2 + stripeOf(w) + 0.05, x1: w / 2 - 0.05, z0: -d / 2 + 0.04, z1: d / 2 - 0.04, y: (h + STANDOFF) / 2 };
}

export const chip: NodeShape = {
  category: "node",
  bounds(p) {
    const [w, h, d] = chipBody(p);
    return [w + LEG * 2, h + STANDOFF, d + LEG * 2];
  },
  build(p, ctx) {
    const [w, h, d] = chipBody(p);
    const total = h + STANDOFF;
    const floor = -total / 2;
    const top = total / 2;
    const opacity = num(p, "opacity", 1);
    const out = group();
    // A moulded package, dark and tinted by the part's colour. Its name is marked on the top (circuit/marking.ts).
    const body = new THREE.BoxGeometry(w, h, d);
    out.add(at(mesh(body, colored(p, ctx, bodyColor(p, 0.38)), true), 0, floor + STANDOFF + h / 2, 0));
    // The top is darker than the sides, set in from the rim: the colour carries from the side and from far, the print from above.
    const rim = Math.min(0.035, Math.min(w, d) * 0.05);
    out.add(mesh(boxes([[w - stripeOf(w) - rim, 0.008, d - rim * 2, stripeOf(w) / 2 - rim / 2, total / 2 + 0.004, 0]]), plain(p, ctx, bodyColor(p, 0.74))));
    // No legs of its own: each link brings the leg it lands on (circuit/trace.ts), so a leg always means a link. Four corner
    // pads hold the package to the board.
    const foot = Math.min(0.12, Math.min(w, d) * 0.16);
    out.add(mesh(boxes([-1, 1].flatMap((sx) => [-1, 1].map((sz): Box => [foot, LEG_H * 0.5, foot, sx * (w / 2 - foot / 2), floor + LEG_H * 0.25, sz * (d / 2 - foot / 2)]))), plain(p, ctx, GOLD)));
    // The stripe down the left edge is the part's colour. With a gauge (`fill` under 1) it is lit from the near end up
    // to the gauge, in its good-to-bad colour, and dark beyond.
    const stripe = stripeOf(w);
    const fill = Math.min(1, Math.max(0, num(p, "fill", 1)));
    const x = -w / 2 + stripe / 2;
    const lit = d * fill;
    const t = 0.014;
    if (fill < 1) {
      if (lit > 0.01) out.add(mesh(boxes([[stripe, t, lit, x, top + t / 2, d / 2 - lit / 2]]), ctx.finish("solid", gaugeColor(fill, ctx), opacity, 0.7)));
      out.add(mesh(boxes([[stripe, t, d - lit, x, top + t / 2, -d / 2 + (d - lit) / 2]]), plain(p, ctx, bodyColor(p, 0.55))));
    } else out.add(mesh(boxes([[stripe, t, d, x, top + t / 2, 0]]), colored(p, ctx)));
    // One tick along the near edge per part inside (`floors`), so a module of many files reads apart from a module of one.
    const inside = clampInt(num(p, "floors", 1), 1, MAX_DIES);
    if (inside > 1) {
      const pitch = Math.min(0.09, (w - stripe - 0.1) / inside);
      const ticks: Box[] = [];
      for (let i = 0; i < inside; i++) ticks.push([pitch * 0.55, t, 0.03, w / 2 - 0.05 - pitch * (i + 0.5), top + t / 2, d / 2 - 0.035]);
      out.add(mesh(boxes(ticks), plain(p, ctx, TIN)));
    }
    // A package family other than the gull-wing chip: the feet are the package's, one per link the module has, so
    // the part still says how busy it is when its role is unknown (circuit/variety.ts picks the family).
    const family = familyOf(p);
    if (family !== "gull") {
      const links = clampInt(num(p, "links", 0), 0, 25);
      const feet: Box[] = [];
      if (family === "sop") {
        // A small-outline package: two rows of gull-wing feet down its long sides, one a link.
        const per = Math.ceil(links / 2);
        const pitch = Math.min(0.22, (w - 0.2) / Math.max(1, per));
        for (let i = 0; i < links; i++) {
          const x = (Math.floor(i / 2) - (per - 1) / 2) * pitch;
          feet.push([LEG_W, LEG_H, LEG, x, floor + LEG_H / 2, (i % 2 ? 1 : -1) * (d / 2 + LEG / 2 - 0.01)]);
        }
        // The dimple that marks pin one, on the top corner the stripe leaves free: a part with no links still reads
        // as this package.
        out.add(at(mesh(new THREE.SphereGeometry(0.032, 10, 8), plain(p, ctx, mixHex(bodyColor(p, 0.5), "#ffffff", 0.3))), w / 2 - 0.1, top + 0.008, -d / 2 + 0.09));
      } else if (family === "qfn") {
        // A quad flat no-lead package: a pad on each side just under the body edge, and one exposed pad beneath.
        const per = Math.ceil(links / 4);
        for (let i = 0; i < links; i++) {
          const side = i % 4;
          const k = Math.floor(i / 4);
          const t = per <= 1 ? 0 : k / (per - 1) - 0.5;
          const along = t * ((side % 2 === 0 ? w : d) - 0.2);
          if (side === 0) feet.push([0.09, 0.02, 0.06, along, floor + 0.012, -d / 2 + 0.03]);
          else if (side === 1) feet.push([0.06, 0.02, 0.09, w / 2 - 0.03, floor + 0.012, along]);
          else if (side === 2) feet.push([0.09, 0.02, 0.06, along, floor + 0.012, d / 2 - 0.03]);
          else feet.push([0.06, 0.02, 0.09, -w / 2 + 0.03, floor + 0.012, along]);
        }
        out.add(mesh(boxes([[Math.min(w, d) * 0.4, 0.02, Math.min(w, d) * 0.4, 0, floor + 0.012, 0]]), plain(p, ctx, GOLD)));
        // The corner mark a QFN carries on top, at pin one.
        out.add(mesh(boxes([[0.12, 0.01, 0.12, -w / 2 + 0.08, top + 0.004, -d / 2 + 0.08]]), plain(p, ctx, mixHex(bodyColor(p, 0.6), "#000000", 0.4))));
      } else {
        // A ball grid: a square of gold balls under the body, rounded up from the links, at most five a side.
        const side = Math.max(2, Math.min(5, Math.ceil(Math.sqrt(links))));
        const pitch = Math.min(0.2, (Math.min(w, d) - 0.3) / Math.max(1, side - 1));
        for (let i = 0; i < side; i++) {
          for (let k = 0; k < side; k++) feet.push([0.07, 0.02, 0.07, (i - (side - 1) / 2) * pitch, floor + 0.012, (k - (side - 1) / 2) * pitch]);
        }
      }
      if (feet.length) out.add(mesh(boxes(feet), plain(p, ctx, GOLD)));
    }
    const glow = halo(body, p);
    if (glow) out.add(at(glow, 0, floor + STANDOFF + h / 2, 0));
    return out;
  },
};

type Symbol = "function" | "class" | "type" | "value";
const SMD_BOUNDS: Record<Symbol, [number, number, number]> = { function: [1.5, 0.45, 0.7], class: [1, 0.4, 1], type: [1.5, 0.45, 0.6], value: [1.3, 0.5, 0.5] };

export const smd: NodeShape = {
  category: "node",
  bounds(p) {
    const s = num(p, "size", 0.5);
    const b = SMD_BOUNDS[(str(p, "symbol", "function") as Symbol)] ?? SMD_BOUNDS.function;
    return [b[0] * s, b[1] * s, b[2] * s];
  },
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const symbol = (str(p, "symbol", "function") as Symbol) in SMD_BOUNDS ? (str(p, "symbol", "function") as Symbol) : "function";
    const pub = flag(p, "public");
    const metal = plain(p, ctx, pub ? GOLD : TIN);
    const out = group();
    if (symbol === "class") {
      // A small square chip: legs on all four sides.
      const bh = h * 0.6;
      const box = new THREE.BoxGeometry(w * 0.7, bh, d * 0.7);
      out.add(at(mesh(box, colored(p, ctx, bodyColor(p, 0.45)), true), 0, -h / 2 + bh / 2 + 0.01, 0));
      const pins: Box[] = [];
      for (let i = 0; i < 3; i++) {
        const u = (i - 1) * w * 0.2;
        pins.push([w * 0.08, h * 0.12, d * 0.15, u, -h / 2 + h * 0.06, d * 0.42], [w * 0.08, h * 0.12, d * 0.15, u, -h / 2 + h * 0.06, -d * 0.42]);
        pins.push([w * 0.15, h * 0.12, d * 0.08, w * 0.42, -h / 2 + h * 0.06, u], [w * 0.15, h * 0.12, d * 0.08, -w * 0.42, -h / 2 + h * 0.06, u]);
      }
      out.add(mesh(boxes(pins), metal));
    } else if (symbol === "type") {
      // A diode: a dark body with a band in the symbol's colour at one end.
      const bw = w * 0.7;
      out.add(mesh(new THREE.BoxGeometry(bw, h * 0.8, d), plain(p, ctx, PACKAGE), true));
      out.add(at(mesh(new THREE.BoxGeometry(bw * 0.16, h * 0.82, d * 1.01), colored(p, ctx)), bw * 0.3, 0, 0));
      out.add(mesh(boxes([[w * 0.15, h * 0.3, d * 0.45, -w / 2 + w * 0.075, -h / 2 + h * 0.15, 0], [w * 0.15, h * 0.3, d * 0.45, w / 2 - w * 0.075, -h / 2 + h * 0.15, 0]]), metal));
    } else if (symbol === "value") {
      // A round part lying down, metal caps at both ends.
      const r = Math.min(h, d) / 2;
      out.add(mesh(new THREE.CylinderGeometry(r * 0.92, r * 0.92, w * 0.62, 20).rotateZ(Math.PI / 2), colored(p, ctx, bodyColor(p, 0.35)), true));
      for (const side of [-1, 1]) out.add(at(mesh(new THREE.CylinderGeometry(r, r, w * 0.19, 20).rotateZ(Math.PI / 2), metal), side * (w / 2 - w * 0.095), 0, 0));
    } else {
      // A function: the two-ended part.
      const cap = w * 0.2;
      out.add(mesh(new THREE.BoxGeometry(w - cap * 2, h * 0.92, d * 0.94), colored(p, ctx, bodyColor(p, 0.35)), true));
      out.add(mesh(boxes([[cap, h, d, -w / 2 + cap / 2, 0, 0], [cap, h, d, w / 2 - cap / 2, 0, 0]]), metal));
    }
    const r = Math.min(w, d) * 0.09;
    const dotX = symbol === "type" ? -w * 0.1 : 0;
    if (pub) {
      // A lit dot on top: exported, reachable from outside.
      out.add(at(mesh(new THREE.CylinderGeometry(r, r, 0.01, 12), ctx.finish("solid", str(p, "color", "#888888"), num(p, "opacity", 1), 1)), dotX, h / 2 + 0.005, 0));
    }
    // Live calls landing here (`rate`): the dot flashes white once per call.
    const rate = Math.max(0, num(p, "rate", 0));
    if (rate > 0) {
      const flash = blinker(new THREE.CylinderGeometry(r * 1.3, r * 1.3, 0.012, 12), "#ffffff", 0, ctx.theme.dark);
      out.add(at(flash, dotX, h / 2 + 0.008, 0));
      out.userData.tick = flasher([{ mesh: flash, rate, peak: num(p, "opacity", 1) }], 0.25);
    }
    const glow = halo(new THREE.BoxGeometry(w, h, d), p);
    if (glow) out.add(glow);
    return out;
  },
};

const STICK_PITCH = 0.34;
const MAX_CHIPS = 8;

/** A datastore's parts: tables per schema (or the columns of one table), and the level tank when monitored. */
function memoryLayout(p: Params): { sticks: number[]; tank: boolean; s: number } {
  const s = num(p, "radius", 1) * 0.8;
  if (flag(p, "stick")) return { sticks: [clampInt(num(p, "columns", 4), 1, MAX_CHIPS)], tank: false, s };
  return { sticks: stacks(p), tank: flag(p, "monitored"), s };
}

/** How much of a carrier's depth, at the near edge, is left clear for its name. */
const CARRIER_NAME = 0.2;

export function memoryFace(p: Params): Face {
  const { sticks, tank: hasTank, s } = memoryLayout(p);
  const w = (sticks.length * STICK_PITCH + (hasTank ? 0.5 : 0)) * s + 0.05;
  const d = 1.1 * s;
  const h = 0.62 * s;
  return { x0: -w / 2 + 0.05 * s, x1: w / 2 - 0.05 * s, z0: d / 2 - CARRIER_NAME * s, z1: d / 2 - 0.02 * s, y: -h / 2 + 0.07 * s };
}

/** Where each table's chip stands on a carrier, relative to the part's centre, in the order of the tables. `y` is its top. */
export function memoryChips(p: Params): { x: number; z: number; w: number; d: number; y: number }[] {
  const { sticks, tank: hasTank, s } = memoryLayout(p);
  const w = (sticks.length * STICK_PITCH + (hasTank ? 0.5 : 0)) * s + 0.05;
  const [h, d] = [0.62 * s, 1.1 * s];
  const room = d * (1 - CARRIER_NAME) - 0.1 * s;
  const top = -h / 2 + 0.07 * s + Math.min(h - 0.07 * s, 0.16 * s);
  const out: { x: number; z: number; w: number; d: number; y: number }[] = [];
  sticks.forEach((tables, i) => {
    const x = -w / 2 + 0.025 + (i + 0.5) * STICK_PITCH * s;
    const n = Math.min(MAX_CHIPS, tables);
    const pitch = Math.min(0.24 * s, room / n);
    for (let j = 0; j < n; j++) out.push({ x, z: -d / 2 + 0.05 * s + pitch * (j + 0.5), w: STICK_PITCH * s * 0.78, d: pitch * 0.78, y: top });
  });
  return out;
}

export const memory: NodeShape = {
  category: "node",
  bounds(p) {
    const { sticks, tank: hasTank, s } = memoryLayout(p);
    return [(sticks.length * STICK_PITCH + (hasTank ? 0.5 : 0)) * s + 0.05, 0.62 * s, 1.1 * s];
  },
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const { tank: hasTank, s } = memoryLayout(p);
    const floor = -h / 2;
    const color = str(p, "color", "#888888");
    // The carrier: a small board of its own in the store's colour, with a gold edge where links plug in.
    const slab = 0.07 * s;
    const carrier = new THREE.BoxGeometry(w, slab, d);
    const out = group(at(mesh(carrier, colored(p, ctx, mixHex(color, PACKAGE, 0.55)), true), 0, floor + slab / 2, 0), halo(new THREE.BoxGeometry(w, h, d), p));
    const subtype = str(p, "subtype", "generic");
    if (subtype === "kv" || subtype === "queue" || subtype === "search" || subtype === "vector") {
      const accent = subtype === "kv" ? TIN : subtype === "queue" ? COPPER : subtype === "search" ? GOLD : "#c58cff";
      out.add(mesh(boxes([[w * 0.72, 0.015, 0.04, 0, floor + slab + 0.008, -d * 0.42]]), plain(p, ctx, accent)));
    }
    // The gold edge links plug into. With a connection pool (`pool`, the share in use) it is a row of
    // contact fingers, one lit per eighth in use: yellow from 75%, red from 90%.
    const pool = num(p, "pool", -1);
    const edgeX = -w / 2 + 0.035 * s;
    if (pool < 0) out.add(mesh(boxes([[0.05 * s, 0.012, d * 0.8, edgeX, floor + slab + 0.006, 0]]), plain(p, ctx, GOLD)));
    else {
      const fingers = 8;
      const lit = Math.round(Math.min(1, pool) * fingers);
      const pitch = (d * 0.8) / fingers;
      const on: Box[] = [];
      const off: Box[] = [];
      for (let i = 0; i < fingers; i++) (i < lit ? on : off).push([0.05 * s, 0.014, pitch * 0.7, edgeX, floor + slab + 0.007, d * 0.4 - pitch * (i + 0.5)]);
      const t = ctx.theme.tokens;
      const tone = pool >= 0.9 ? (t.bad ?? "#ff6b6b") : pool >= 0.75 ? (t.warn ?? "#ffc857") : GOLD;
      if (on.length) out.add(mesh(boxes(on), ctx.finish("solid", tone, num(p, "opacity", 1), 0.9)));
      if (off.length) out.add(mesh(boxes(off), plain(p, ctx, mixHex(GOLD, PACKAGE, 0.6))));
    }
    // One chip per table, in a column per schema. A table (`stick`) is one column of its columns.
    const chipH = Math.min(h - slab, 0.16 * s);
    const bodies: Box[] = [];
    const faces: Box[] = [];
    for (const c of memoryChips(p)) {
      bodies.push([c.w, chipH, c.d, c.x, floor + slab + chipH / 2, c.z]);
      faces.push([c.w * 0.86, 0.012, c.d * 0.8, c.x, floor + slab + chipH + 0.006, c.z]);
    }
    out.add(mesh(boxes(bodies), plain(p, ctx, PACKAGE), true));
    out.add(mesh(boxes(faces), colored(p, ctx)));
    // Live calls per table (`activity`): a chip's face flashes cool for reads, warm for writes, red when failing.
    // A single token lights every chip: a table drawn as one stick, or a store that did not say which table.
    const act = parseActivity(p.activity);
    const lights: { mesh: THREE.Mesh; rate: number; peak: number }[] = [];
    if (act.length) {
      const chips = memoryChips(p);
      chips.forEach((c, i) => {
        const a = act.length === 1 ? act[0] : act[i];
        if (!a || a.rate <= 0) return;
        const m = blinker(new THREE.BoxGeometry(c.w * 0.9, 0.014, c.d * 0.86), activityColor(a, ctx, READ), 0, ctx.theme.dark);
        out.add(at(m, c.x, floor + slab + chipH + 0.01, c.z));
        lights.push({ mesh: m, rate: a.rate, peak: num(p, "opacity", 1) });
      });
    }
    const flashing = flasher(lights);
    if (flashing) out.userData.tick = flashing;
    if (hasTank) {
      // The capacitor: the factory's level tank, with a metal top.
      const r = 0.18 * s;
      const x = w / 2 - 0.25 * s;
      out.add(at(tank(p, ctx, r, h - slab - 0.03, floor + slab), x, 0, -0.08 * s));
      out.add(at(mesh(new THREE.CylinderGeometry(r, r, 0.03, 32), plain(p, ctx, TIN)), x, h / 2 - 0.015, -0.08 * s));
    }
    return out;
  },
};

const MAX_LANES = 16;
const WIRE = 0.09;

export const header: NodeShape = {
  category: "node",
  bounds(p) {
    const lanes = clampInt(num(p, "lanes", 1), 1, MAX_LANES);
    return [lanes * WIRE + 0.24, 0.3, 1.2];
  },
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const lanes = clampInt(num(p, "lanes", 1), 1, MAX_LANES);
    const floor = -h / 2;
    const socketD = 0.35;
    const shell = new THREE.BoxGeometry(w, h * 0.87, socketD);
    const z0 = d / 2 - socketD / 2;
    const out = group(
      at(mesh(shell, colored(p, ctx), true), 0, floor + (h * 0.87) / 2, z0),
      at(mesh(new THREE.BoxGeometry(w - 0.06, 0.02, socketD - 0.06), plain(p, ctx, "#07090c")), 0, floor + h * 0.87 + 0.005, z0),
      halo(new THREE.BoxGeometry(w, h, d), p),
    );
    const proto = str(p, "subtype", "generic");
    if (proto !== "generic" && proto !== "http") {
      const keyColor = proto === "grpc" ? "#38bdf8" : proto === "graphql" ? "#e879f9" : proto === "mcp" ? "#c58cff" : GOLD;
      out.add(mesh(boxes([[w * 0.5, 0.022, 0.05, 0, floor + h * 0.87 + 0.012, z0]]), plain(p, ctx, keyColor)));
    }
    // The ribbon: one wire per lane, the first one red as on a real ribbon.
    const length = d - socketD - 0.16;
    const wires: Box[] = [];
    for (let i = 0; i < lanes; i++) {
      if (i === 0 && lanes > 1) continue;
      wires.push([WIRE * 0.85, 0.025, length, (i - (lanes - 1) / 2) * WIRE, floor + 0.0125, z0 - socketD / 2 - length / 2]);
    }
    if (wires.length) out.add(mesh(boxes(wires), plain(p, ctx, mixHex(str(p, "color", "#888888"), "#9aa3b2", 0.6))));
    if (lanes > 1) out.add(at(mesh(new THREE.BoxGeometry(WIRE * 0.85, 0.025, length), plain(p, ctx, ctx.theme.tokens.bad ?? "#ff6b6b")), -((lanes - 1) / 2) * WIRE, floor + 0.0125, z0 - socketD / 2 - length / 2));
    // Incoming traffic glows along the ribbon in time with it: per lane when the calls say which lane
    // they used (`activity`, red for a failing lane), else along the whole ribbon (`rate`).
    const rate = Math.max(0, num(p, "rate", 0));
    const lanesBusy = parseActivity(p.activity).slice(0, lanes);
    if (lanesBusy.some((a) => a.rate > 0)) {
      const opacity = num(p, "opacity", 1);
      const glows: THREE.Mesh[] = [];
      const rates: number[] = [];
      lanesBusy.forEach((a, i) => {
        if (a.rate <= 0) return;
        const glow = blinker(new THREE.BoxGeometry(WIRE * 0.9, 0.03, length), activityColor(a, ctx, mixHex(str(p, "color", "#888888"), "#ffffff", 0.3)), 0, ctx.theme.dark);
        out.add(at(glow, (i - (lanes - 1) / 2) * WIRE, floor + 0.016, z0 - socketD / 2 - length / 2));
        glows.push(glow);
        rates.push(a.rate);
      });
      out.userData.tick = (t: number) => glows.forEach((g, i) => setOpacity(g, opacity * 0.8 * Math.max(0, Math.sin((((t * rates[i]! + i * 0.37) % 1) * Math.PI)))));
    } else if (rate > 0) {
      const glow = blinker(new THREE.BoxGeometry(lanes * WIRE, 0.03, length), mixHex(str(p, "color", "#888888"), "#ffffff", 0.3), 0, ctx.theme.dark);
      out.add(at(glow, 0, floor + 0.016, z0 - socketD / 2 - length / 2));
      const opacity = num(p, "opacity", 1);
      out.userData.tick = (t: number) => setOpacity(glow, opacity * 0.7 * Math.max(0, Math.sin((t * rate) % 1 * Math.PI)));
    }
    // The plug at the ribbon's far end.
    out.add(at(mesh(new THREE.BoxGeometry(w - 0.04, 0.12, 0.16), colored(p, ctx, bodyColor(p, 0.5)), true), 0, floor + 0.06, -d / 2 + 0.08));
    return out;
  },
};

const MAX_PORTS = 8;
/** The jack's proportions, in units of a radius-0.7 jack: body height, front-to-back depth, plug and boot heights. */
export const JACK = { body: 0.3, depth: 0.6, plug: 0.22, boot: 0.2 };

export const jack: NodeShape = {
  category: "node",
  // The ports face up, as on a board-mounted jack block seen from above: every
  // mouth, light and plug reads from the camera, which looks down on the board.
  bounds(p) {
    const s = num(p, "radius", 0.7) / 0.7;
    const ports = clampInt(num(p, "endpoints", 1) || 1, 1, MAX_PORTS);
    const plugs = Math.min(ports, clampInt(num(p, "callers", 0), 0, MAX_PORTS));
    return [ports * 0.42 * s, (JACK.body + (plugs ? JACK.plug + JACK.boot : 0)) * s, JACK.depth * s];
  },
  build(p, ctx) {
    const [w, total, d] = this.bounds(p);
    const s = num(p, "radius", 0.7) / 0.7;
    const ports = clampInt(num(p, "endpoints", 1) || 1, 1, MAX_PORTS);
    const plugs = Math.min(ports, clampInt(num(p, "callers", 0), 0, MAX_PORTS));
    const rate = Math.max(0, num(p, "rate", 0));
    const opacity = num(p, "opacity", 1);
    const pw = 0.42 * s;
    const h = JACK.body * s;
    const floor = -total / 2;
    const top = floor + h;
    const shield = mixHex(str(p, "color", "#888888"), TIN, 0.5);
    const shell = new THREE.BoxGeometry(w, h, d);
    const out = group(at(mesh(shell, colored(p, ctx, shield), true), 0, floor + h / 2, 0), at(halo(shell, p) ?? new THREE.Group(), 0, floor + h / 2, 0));
    // Each mouth sits towards the back of the top, its two lights along the front edge.
    const mouthZ = -d * 0.08;
    const lightZ = d / 2 - d * 0.12;
    const mouths: Box[] = [];
    const links: Box[] = [];
    const xOf = (i: number) => -w / 2 + pw * (i + 0.5);
    for (let i = 0; i < ports; i++) {
      mouths.push([pw * 0.62, 0.012, d * 0.6, xOf(i), top + 0.006, mouthZ]);
      links.push([pw * 0.17, 0.02, pw * 0.1, xOf(i) - pw * 0.3, top + 0.01, lightZ]);
    }
    out.add(mesh(boxes(mouths), plain(p, ctx, "#07090c")));
    // The link light: steady, the port is there.
    out.add(mesh(boxes(links), ctx.finish("solid", ctx.theme.tokens.good ?? "#4fd18b", opacity, 0.9)));
    // The activity lights: each blinks at its port's call rate (`activity`, red when that endpoint fails),
    // or all at the service's rate (`rate`), ports out of step with each other.
    const perPort = parseActivity(p.activity);
    const activity: THREE.Mesh[] = [];
    const lamp = new THREE.BoxGeometry(pw * 0.17, 0.02, pw * 0.1);
    for (let i = 0; i < ports; i++) {
      const color = perPort[i]?.bad ? (ctx.theme.tokens.bad ?? "#ff6b6b") : (ctx.theme.tokens.warn ?? "#ffc857");
      const m = blinker(lamp, color, opacity, ctx.theme.dark);
      activity.push(at(m, xOf(i) + pw * 0.3, top + 0.012, lightZ));
      out.add(m);
    }
    const portRate = (i: number) => (perPort.length ? (perPort[i]?.rate ?? 0) : rate);
    let blink: ((t: number) => void) | null = null;
    if (perPort.some((a) => a.rate > 0) || rate > 0) {
      blink = (t: number) => activity.forEach((m, i) => setOpacity(m, (portRate(i) > 0 && (t * portRate(i) + i * 0.37) % 1 < 0.35 ? 1 : 0.12) * opacity));
    }
    // One plug per caller group, pushed in from above. Its cable rises out of the boot and
    // bends back, running off the rear of the jack.
    if (plugs) {
      const plugH = JACK.plug * s;
      const bodies: Box[] = [];
      for (let i = 0; i < plugs; i++) bodies.push([pw * 0.55, plugH, d * 0.5, xOf(i), top + plugH / 2, mouthZ]);
      out.add(mesh(boxes(bodies), ctx.finish("solid", mixHex(str(p, "color", "#888888"), "#ffffff", 0.6), opacity * 0.6), true));
      const r = 0.04 * s;
      const rise = JACK.boot * s - r;
      const back = mouthZ + d / 2;
      for (let i = 0; i < plugs; i++) {
        const x = xOf(i);
        out.add(at(mesh(new THREE.CylinderGeometry(r, r, rise, 10), colored(p, ctx)), x, top + plugH + rise / 2, mouthZ));
        out.add(at(mesh(new THREE.SphereGeometry(r, 10, 6), colored(p, ctx)), x, top + plugH + rise, mouthZ));
        out.add(at(mesh(new THREE.CylinderGeometry(r, r, back, 10).rotateX(Math.PI / 2), colored(p, ctx)), x, top + plugH + rise, mouthZ - back / 2));
      }
      // An AI service's tokens (`tokens`, a second): a collar on each plug glows brighter the more it spends,
      // breathing slowly so it reads as alive.
      const tokens = Math.max(0, num(p, "tokens", 0));
      if (tokens > 0) {
        const glow = Math.min(1, 0.25 + Math.log10(tokens + 1) / 4);
        const collars: THREE.Mesh[] = [];
        for (let i = 0; i < plugs; i++) {
          const m = blinker(new THREE.CylinderGeometry(r * 1.8, r * 1.8, plugH * 0.25, 14), "#c58cff", glow * opacity, ctx.theme.dark);
          collars.push(at(m, xOf(i), top + plugH + plugH * 0.12, mouthZ));
          out.add(m);
        }
        out.userData.tick = ticks(blink, (t: number) => collars.forEach((m) => setOpacity(m, glow * opacity * (0.7 + 0.3 * Math.sin(t * 2)))));
        return out;
      }
    }
    if (blink) out.userData.tick = blink;
    return out;
  },
};

export const standee: NodeShape = {
  category: "node",
  bounds(p) {
    const [fw, fh] = figure.bounds(p);
    const rings = clampInt(num(p, "stories", 0), 0, 6);
    const r = fw * 0.62 + rings * fw * 0.17;
    return [r * 2, fh + 0.02, r * 2];
  },
  build(p, ctx) {
    const h = this.bounds(p)[1];
    const [fw] = figure.bounds(p);
    const rings = clampInt(num(p, "stories", 0), 0, 6);
    const floor = -h / 2;
    const out = group(
      at(mesh(new THREE.CylinderGeometry(fw * 0.55, fw * 0.55, 0.02, 40), plain(p, ctx, GOLD)), 0, floor + 0.01, 0),
      at(figure.build(p, ctx), 0, 0.01, 0),
    );
    // One ring on the pad per story this person starts.
    const ring = ctx.finish("solid", str(p, "color", "#888888"), num(p, "opacity", 1), 0.9);
    for (let i = 0; i < rings; i++) {
      const r = fw * 0.62 + i * fw * 0.17;
      const g = new THREE.RingGeometry(r, r + fw * 0.06, 48).rotateX(-Math.PI / 2);
      out.add(at(mesh(g, ring), 0, floor + 0.004, 0));
    }
    // Live requests this person starts (`rate`): a ripple runs out across the rings, once per request.
    const rate = Math.max(0, num(p, "rate", 0));
    if (rate > 0) {
      const waves: THREE.Mesh[] = [];
      const count = Math.max(1, rings);
      for (let i = 0; i < count; i++) {
        // Over the story rings, or round the pad's edge for someone who starts no story.
        const r = rings ? fw * 0.62 + i * fw * 0.17 : fw * 0.45;
        const m = blinker(new THREE.RingGeometry(r - fw * 0.02, r + fw * 0.07, 48).rotateX(-Math.PI / 2), "#ffffff", 0, ctx.theme.dark);
        waves.push(at(m, 0, floor + 0.006, 0));
        out.add(m);
      }
      const opacity = num(p, "opacity", 1);
      out.userData.tick = (t: number) => {
        const phase = (t * rate) % 1;
        waves.forEach((m, i) => setOpacity(m, opacity * 0.8 * Math.max(0, 1 - Math.abs(phase * count - i - 0.5) * 1.5)));
      };
    }
    return out;
  },
};

const MAX_PAGES = 12;

export const rom: NodeShape = {
  category: "node",
  bounds: (p) => [num(p, "width", 1) * 1.25 + LEG * 2, 0.3 + STANDOFF, num(p, "width", 1) * 0.7 + LEG * 2],
  build(p, ctx) {
    const [bw, total, bd] = this.bounds(p);
    const [w, d] = [bw - LEG * 2, bd - LEG * 2];
    const h = total - STANDOFF;
    const top = total / 2;
    const body = new THREE.BoxGeometry(w, h, d);
    const pages = clampInt(num(p, "pages", 1), 1, MAX_PAGES);
    const [ww, wd] = [w * 0.56, d * 0.66];
    const out = group(
      at(mesh(body, colored(p, ctx, bodyColor(p, 0.6)), true), 0, STANDOFF / 2, 0),
      mesh(boxes(legs(w, d, -total / 2)), plain(p, ctx, GOLD)),
      at(mesh(new THREE.BoxGeometry(ww, 0.012, wd), plain(p, ctx, "#07090c")), 0, top + 0.006, 0),
      halo(body, p),
    );
    // Through the window: one lit line per file.
    const lines: Box[] = [];
    const pitch = pages > 1 ? (wd * 0.82) / (pages - 1) : 0;
    for (let i = 0; i < pages; i++) lines.push([ww * 0.8, 0.014, Math.min(0.034, wd / pages / 2), 0, top + 0.01, -wd * 0.41 + i * pitch]);
    out.add(mesh(boxes(lines), ctx.finish("solid", mixHex(str(p, "color", "#888888"), "#ffffff", 0.4), num(p, "opacity", 1), 1)));
    // Live reads (`rate`): each one lights the next line in the window, as if a page were read.
    const rate = Math.max(0, num(p, "rate", 0));
    if (rate > 0) {
      const read = blinker(new THREE.BoxGeometry(ww * 0.84, 0.016, Math.min(0.04, wd / pages / 1.6)), "#ffffff", 0, ctx.theme.dark);
      out.add(at(read, 0, top + 0.012, 0));
      const opacity = num(p, "opacity", 1);
      out.userData.tick = (t: number) => {
        const step = t * rate;
        read.position.z = -wd * 0.41 + (Math.floor(step) % pages) * pitch;
        setOpacity(read, opacity * Math.max(0, 1 - (step % 1) * 2));
      };
    }
    return out;
  },
};

const MAX_INSIDE = 20;

export const module: NodeShape = {
  category: "node",
  bounds: (p) => [num(p, "width", 1) * 2.2, 0.55, num(p, "depth", 1) * 1.6],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const slab = 0.08;
    const floor = -h / 2;
    const lift = h - slab - 0.07; // Height of the daughterboard's underside.
    // Two pin headers hold it up.
    const posts: Box[] = [];
    for (const side of [-1, 1]) posts.push([0.16, lift, d * 0.62, side * (w / 2 - 0.14), floor + lift / 2, 0]);
    const board = new THREE.BoxGeometry(w, slab, d);
    const out = group(
      mesh(boxes(posts), plain(p, ctx, PACKAGE), true),
      at(mesh(board, plain(p, ctx, str(p, "mask", "#0f5a40")), true), 0, floor + lift + slab / 2, 0),
      halo(new THREE.BoxGeometry(w, h, d), p),
    );
    // One chip per thing inside, in rows.
    const n = clampInt(num(p, "floors", 1), 1, MAX_INSIDE);
    const cols = Math.min(5, n);
    const rows = Math.ceil(n / cols);
    const cw = Math.min(0.22, (w * 0.8) / cols - 0.06);
    const cd = Math.min(0.22, (d * 0.8) / rows - 0.06);
    const bodies: Box[] = [];
    const faces: Box[] = [];
    const y = floor + lift + slab;
    for (let i = 0; i < n; i++) {
      const x = ((i % cols) - (cols - 1) / 2) * ((w * 0.8) / cols);
      const z = (Math.floor(i / cols) - (rows - 1) / 2) * ((d * 0.8) / rows);
      bodies.push([cw, 0.06, cd, x, y + 0.03, z]);
      faces.push([cw * 0.66, 0.01, cd * 0.66, x, y + 0.065, z]);
    }
    out.add(mesh(boxes(bodies), colored(p, ctx, bodyColor(p, 0.5))));
    out.add(mesh(boxes(faces), colored(p, ctx)));
    // Live calls into what it holds (`rate`): each lights the next chip, so a busy module twinkles.
    const rate = Math.max(0, num(p, "rate", 0));
    if (rate > 0) {
      const spark = blinker(new THREE.BoxGeometry(cw * 0.7, 0.012, cd * 0.7), "#ffffff", 0, ctx.theme.dark);
      out.add(spark);
      const opacity = num(p, "opacity", 1);
      out.userData.tick = (t: number) => {
        const step = t * rate;
        const [, , , x, , z] = faces[Math.floor(step) % n]!;
        spark.position.set(x, y + 0.072, z);
        setOpacity(spark, opacity * Math.max(0, 1 - (step % 1) * 2.5));
      };
    }
    return out;
  },
};

/** How much of a crystal's footprint its can covers. The rest is the base the links land on. */
const CAN = 0.62;

export function crystalFace(p: Params): Face {
  const s = num(p, "size", 1);
  const [w, h, d] = [s * 1.5, s * 0.3, s * 1.1];
  // The strip of base in front of the can.
  return { x0: -w / 2 + 0.04, x1: w / 2 - 0.04, z0: (d * CAN) / 2 + 0.01, z1: d / 2 - 0.01, y: -h / 2 + h * 0.3 };
}

export const crystal: NodeShape = {
  category: "node",
  bounds: (p) => {
    const s = num(p, "size", 1);
    return [s * 1.5, s * 0.3, s * 1.1];
  },
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const speed = num(p, "speed", 1);
    const color = str(p, "color", "#888888");
    const opacity = num(p, "opacity", 1);
    const floor = -h / 2;
    // A dark base as big as the footprint, so a link's leg lands on the part itself, and the can on top of it.
    const base = new THREE.BoxGeometry(w, h * 0.3, d);
    const canH = h * 0.7;
    const can = new THREE.CylinderGeometry(0.5, 0.5, canH, 32).scale(w * CAN, 1, d * CAN);
    const out = group(
      at(mesh(base, colored(p, ctx, bodyColor(p, 0.72)), true), 0, floor + h * 0.15, 0),
      at(mesh(can, colored(p, ctx, mixHex(color, TIN, 0.45)), true), 0, floor + h * 0.3 + canH / 2, 0),
      at(halo(can, p) ?? new THREE.Group(), 0, floor + h * 0.3 + canH / 2, 0),
    );
    // The light on the can beats at the dispatch rate. Still and dark when the rate is unknown.
    if (speed > 0) {
      const beat = blinker(new THREE.CylinderGeometry(0.5, 0.5, 0.012, 32).scale(w * CAN * 0.7, 1, d * CAN * 0.7), mixHex(color, "#ffffff", 0.3), opacity, ctx.theme.dark);
      out.add(at(beat, 0, floor + h + 0.007, 0));
      out.userData.tick = (t: number) => setOpacity(beat, (0.15 + 0.85 * Math.max(0, 1 - ((t * speed) % 1) * 3)) * opacity);
    }
    return out;
  },
};

export const led: NodeShape = {
  category: "node",
  bounds: (p) => {
    const h = Math.min(1.2, 0.3 + num(p, "height", 2) * 0.22);
    return [h * 0.5, h, h * 0.5];
  },
  build(p, ctx) {
    const [w, h] = this.bounds(p);
    const rate = Math.max(0, num(p, "pulse_rate", 0));
    const color = str(p, "color", "#888888");
    const opacity = num(p, "opacity", 1);
    const floor = -h / 2;
    const r = w * 0.4;
    const legH = h * 0.38;
    const bodyH = h - legH - r;
    const epoxy = ctx.finish(str(p, "surface", "solid"), color, opacity * 0.8, 0.3);
    const out = group(
      mesh(boxes([[w * 0.06, legH, w * 0.06, -w * 0.15, floor + legH / 2, 0], [w * 0.06, legH, w * 0.06, w * 0.15, floor + legH / 2, 0]]), plain(p, ctx, TIN)),
      at(mesh(new THREE.CylinderGeometry(r * 1.15, r * 1.15, h * 0.04, 24), epoxy), 0, floor + legH, 0),
      at(mesh(new THREE.CylinderGeometry(r, r, bodyH, 24), epoxy, true), 0, floor + legH + bodyH / 2, 0),
      at(mesh(new THREE.SphereGeometry(r, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), epoxy), 0, floor + legH + bodyH, 0),
      halo(new THREE.CylinderGeometry(r, r, h - legH, 16), p),
    );
    // The die inside: it flashes once per run.
    const die = blinker(new THREE.SphereGeometry(r * 0.55, 16, 10), mixHex(color, "#ffffff", 0.4), opacity * 0.15, ctx.theme.dark);
    out.add(at(die, 0, floor + legH + bodyH * 0.8, 0));
    if (rate > 0) out.userData.tick = (t: number) => setOpacity(die, ((t * rate) % 1 < 0.15 ? 1 : 0.1) * opacity);
    return out;
  },
};

export const lid: NodeShape = {
  category: "node",
  bounds: (p) => [num(p, "w", 2), num(p, "h", 0.5), num(p, "d", 2)],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const rim = Math.min(0.14, Math.min(w, d) * 0.07);
    // A dark moulded base with a cap in the folder's colour set in from the rim. The two never share a
    // face, so they read apart from any distance.
    const base = (h - STANDOFF) * 0.55;
    const cap = h - STANDOFF - base;
    const body = new THREE.BoxGeometry(w, base, d);
    const lidTop = new THREE.BoxGeometry(w - rim * 2, cap, d - rim * 2);
    const out = group(
      at(mesh(body, colored(p, ctx, bodyColor(p, 0.7)), true), 0, floor + STANDOFF + base / 2, 0),
      at(mesh(lidTop, colored(p, ctx), true), 0, floor + STANDOFF + base + cap / 2, 0),
    );
    // Pin 1: a gold corner post, the way a package marks which way round it goes.
    const dot = Math.min(0.3, Math.min(w, d) * 0.1);
    const marks: Box[] = [[dot, cap, dot, -w / 2 + dot / 2, floor + STANDOFF + base + cap / 2, -d / 2 + dot / 2]];
    // One gold band round the base per level of folders inside: how deep it goes.
    const levels = clampInt(num(p, "levels", 1), 1, 4);
    const step = base / (levels + 1);
    for (let i = 1; i <= levels; i++) {
      const y = floor + STANDOFF + step * i;
      const t = Math.min(0.03, step * 0.4);
      marks.push([w + 0.03, t, 0.03, 0, y, -d / 2], [w + 0.03, t, 0.03, 0, y, d / 2], [0.03, t, d + 0.03, -w / 2, y, 0], [0.03, t, d + 0.03, w / 2, y, 0]);
    }
    out.add(mesh(boxes(marks), plain(p, ctx, GOLD)));
    const glow = halo(new THREE.BoxGeometry(w, h, d), p);
    if (glow) out.add(glow);
    return out;
  },
};

export function glassFace(p: Params): Face {
  const [w, h, d] = [num(p, "w", 2), num(p, "h", 0.5), num(p, "d", 2)];
  return { x0: -w / 2 + 0.12, x1: w / 2 - 0.12, z0: -d / 2 + 0.08, z1: d / 2 - 0.08, y: h / 2 };
}

/**
 * A closed area on a small board: a smoked glass lid over a low model of what is inside (`mini`), each
 * part where it stands when the area is open and in its own colour. So a closed area shows what it
 * holds, how much, and of what kind, and opening it lifts the lid off the same arrangement. With `says`
 * the model is the fuller one of circuit/lids.ts.
 */
export const glasslid: NodeShape = {
  category: "node",
  bounds: (p) => [num(p, "w", 2), num(p, "h", 0.5), num(p, "d", 2)],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const color = str(p, "color", "#888888");
    const opacity = num(p, "opacity", 1);
    const tray = 0.03;
    const out = group(
      // The tray the model stands on: dark, so the colours of the parts carry.
      at(mesh(new THREE.BoxGeometry(w, tray, d), plain(p, ctx, mixHex(color, "#05080c", 0.82))), 0, floor + STANDOFF + tray / 2, 0),
    );
    const room = h - STANDOFF - tray - 0.05;
    const base = floor + STANDOFF + tray;
    const says = str(p, "says", "") !== "";
    if (says) for (const piece of lidInside(p, ctx, base, room)) out.add(piece);
    const items = says ? [] : unpackMini(str(p, "mini", ""));
    const byColor = new Map<string, Box[]>();
    const lines: Box[] = [];
    // `quiet` (FIRST.minis): the model in one tone of the lid's colour, so from afar it reads as what the area holds, not as parts.
    const quiet = flag(p, "quiet") ? mixHex(color, "#8a94a3", 0.55) : null;
    for (const item of items) {
      if (item.h <= 0) {
        lines.push(...outline(item.w, item.d, 0.02, 0.006, base + 0.003).map((b): Box => [b[0], b[1], b[2], b[3] + item.x, b[4], b[5] + item.z]));
        continue;
      }
      const tall = Math.max(0.03, Math.min(room, item.h * 0.4));
      const tint = quiet ?? item.color;
      const list = byColor.get(tint) ?? [];
      list.push([Math.max(0.04, item.w - 0.08), tall, Math.max(0.04, item.d - 0.08), item.x, base + tall / 2, item.z]);
      byColor.set(tint, list);
    }
    for (const [tint, list] of byColor) out.add(mesh(boxes(list), ctx.finish("solid", tint, opacity, quiet ? 0 : 0.35)));
    if (lines.length) out.add(mesh(boxes(lines), plain(p, ctx, mixHex(color, "#ffffff", 0.6))));
    // The glass: the area's own colour, thin enough to see through, with a bright rim.
    const glass = new THREE.BoxGeometry(w, h - STANDOFF, d);
    out.add(at(mesh(glass, ctx.finish(str(p, "surface", "solid"), mixHex(color, "#ffffff", 0.35), opacity * 0.16, num(p, "emphasis", 0)), true), 0, floor + STANDOFF + (h - STANDOFF) / 2, 0));
    // A frame round the top, and pin 1 in gold.
    const post = Math.min(0.2, Math.min(w, d) * 0.08);
    out.add(mesh(boxes(outline(w, d, 0.03, 0.02, h / 2 - 0.01)), colored(p, ctx, mixHex(color, "#ffffff", 0.25))));
    out.add(mesh(boxes([[post, 0.03, post, -w / 2 + post / 2, floor + STANDOFF / 2 + 0.005, -d / 2 + post / 2], [post, 0.03, post, w / 2 - post / 2, floor + STANDOFF / 2 + 0.005, d / 2 - post / 2], [post, 0.03, post, -w / 2 + post / 2, floor + STANDOFF / 2 + 0.005, d / 2 - post / 2], [post, 0.03, post, w / 2 - post / 2, floor + STANDOFF / 2 + 0.005, -d / 2 + post / 2]]), plain(p, ctx, GOLD)));
    const glow = halo(new THREE.BoxGeometry(w, h, d), p);
    if (glow) out.add(glow);
    return out;
  },
};

/** Four bars round a w by d rectangle, centred at height y. */
function outline(w: number, d: number, bar: number, height: number, y: number): Box[] {
  return [
    [w, height, bar, 0, y, -d / 2 + bar / 2],
    [w, height, bar, 0, y, d / 2 - bar / 2],
    [bar, height, Math.max(0.01, d - bar * 2), -w / 2 + bar / 2, y, 0],
    [bar, height, Math.max(0.01, d - bar * 2), w / 2 - bar / 2, y, 0],
  ];
}

/**
 * One cell of an array: a look-alike part standing with its family
 * (circuit/floorplan.ts `arrays`). Real boards put a run of identical parts
 * in one package, a resistor network or a memory bank, and a reader takes it
 * in as one thing. Each cell is still its own part and answers to the pointer;
 * it is flat, has no legs, and nearly touches its neighbours, so a folder of
 * two hundred source files reads as one tiled block and not two hundred chips.
 * A stripe along one edge says which family, so `.c` and `.h` read apart.
 */
export const cell: NodeShape = {
  category: "node",
  bounds: (p) => [num(p, "side", 1.2), 0.16 + 0.07 * (num(p, "stripe", 0) % 3), num(p, "side", 1.2)],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const out = group(at(mesh(new THREE.BoxGeometry(w, h, d), colored(p, ctx), true), 0, 0, 0));
    const mark = Math.min(0.16, w * 0.14);
    // The family stripe: gold along the near edge, at one of three places across it.
    const lane = (num(p, "stripe", 0) % 3) - 1;
    out.add(mesh(boxes([[w * 0.3, 0.012, mark, lane * w * 0.3, h / 2 + 0.006, d / 2 - mark]]), plain(p, ctx, GOLD)));
    const glow = halo(new THREE.BoxGeometry(w, h, d), p);
    if (glow) out.add(glow);
    return out;
  },
};

export const rail: NodeShape = {
  category: "node",
  bounds: (p) => {
    const [w, , d] = chipBody(p);
    return [w + LEG * 2, 0.34, d + LEG * 2];
  },
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    // A bar of bare copper on two posts, with a tap hole per hundred users, up to eight.
    const bar = new THREE.BoxGeometry(w, 0.12, d * 0.62);
    const out = group(
      at(mesh(bar, plain(p, ctx, COPPER), true), 0, floor + h - 0.06, 0),
      mesh(boxes([[0.14, h - 0.12, d * 0.4, -w / 2 + 0.14, floor + (h - 0.12) / 2, 0], [0.14, h - 0.12, d * 0.4, w / 2 - 0.14, floor + (h - 0.12) / 2, 0]]), plain(p, ctx, TIN)),
    );
    const taps = clampInt(num(p, "users", 100) / 100, 1, 8);
    const holes: Box[] = [];
    for (let i = 0; i < taps; i++) holes.push([0.07, 0.012, 0.07, ((i + 0.5) / taps - 0.5) * (w - 0.3), floor + h + 0.004, 0]);
    out.add(mesh(boxes(holes), colored(p, ctx)));
    const glow = halo(bar, p);
    if (glow) out.add(at(glow, 0, floor + h - 0.06, 0));
    return out;
  },
};
