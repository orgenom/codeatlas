// The components that stand on a board. Each takes the same params as the
// core shape it replaces, so a look made for a `block` draws as a `chip`
// without the atlas knowing. All are centred on the origin and fill `bounds`.
// Chris picked each look in shape review round 6; every part carries the same
// data as the factory shape it stands in for.
//
//   chip     a unit of code: a clear package on legs with one die per part
//            inside (`floors`), lit up to the gauge (`fill`) in its
//            good-to-bad colour.
//   smd      a single symbol: the package says its kind (a two-ended part for a
//            function, a square chip for a class, a banded diode for a type, a
//            round part for a value). Public ones have gold ends and a lit dot.
//   memory   a datastore: one memory stick per schema standing in a row of
//            slots, one chip on it per table, and a clear capacitor at the end
//            filled to how full the store is when it is monitored. A table
//            (`stick`) is one stick, one chip per column.
//   header   a way in: a shrouded socket with a short ribbon, one wire per lane,
//            glowing in time with incoming calls (`rate`) when monitored.
//   jack     an outside service: ganged network ports, one per endpoint you
//            call. A plug sits in one port per caller group, and each port's
//            activity light blinks at the call rate (`rate`).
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
//   crystal  a coordinator: a clock crystal with one trace per connection;
//            light runs out along them in turn at the dispatch rate.
//   led      an entry point: an LED on two legs that flashes once per run.
import * as THREE from "three";
import { at, group, halo } from "../shapes/kit";
import { stacks, tank } from "../shapes/core/drum";
import { figure } from "../shapes/core/figure";
import { flag, num, str, type BuildContext, type NodeShape, type Params } from "../shapes/types";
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
    const opacity = num(p, "opacity", 1);
    const color = str(p, "color", "#888888");
    const out = group();
    // The package is clear, so what is inside reads from any side.
    const body = new THREE.BoxGeometry(w, h, d);
    out.add(at(mesh(body, ctx.finish(str(p, "surface", "solid"), color, opacity * 0.2, num(p, "emphasis", 0)), true), 0, floor + STANDOFF + h / 2, 0));
    out.add(mesh(boxes(legs(w, d, floor)), plain(p, ctx, GOLD)));
    // One die per part inside, lit from the bottom up to the gauge. With no gauge (fill 1) every die is lit in the chip's colour.
    const dies = clampInt(num(p, "floors", 1), 1, MAX_DIES);
    const fill = Math.min(1, Math.max(0, num(p, "fill", 1)));
    const gauge = fill < 1;
    const litCount = gauge ? Math.round(fill * dies) : dies;
    const step = (h - 0.06) / dies;
    const lit: Box[] = [];
    const dark: Box[] = [];
    for (let i = 0; i < dies; i++) {
      (i < litCount ? lit : dark).push([w * 0.72, step * 0.55, d * 0.72, 0, floor + STANDOFF + 0.03 + step * (i + 0.5), 0]);
    }
    if (lit.length) out.add(mesh(boxes(lit), gauge ? ctx.finish("solid", gaugeColor(fill, ctx), opacity, 0.7) : colored(p, ctx)));
    if (dark.length) out.add(mesh(boxes(dark), plain(p, ctx, bodyColor(p, 0.6))));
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
    if (pub) {
      // A lit dot on top: exported, reachable from outside.
      const r = Math.min(w, d) * 0.09;
      out.add(at(mesh(new THREE.CylinderGeometry(r, r, 0.01, 12), ctx.finish("solid", str(p, "color", "#888888"), num(p, "opacity", 1), 1)), symbol === "type" ? -w * 0.1 : 0, h / 2 + 0.005, 0));
    }
    const glow = halo(new THREE.BoxGeometry(w, h, d), p);
    if (glow) out.add(glow);
    return out;
  },
};

const STICK_PITCH = 0.34;
const MAX_CHIPS = 8;

/** Memory sticks: one per schema (or one for a table), and the level tank when monitored. */
function memoryLayout(p: Params): { sticks: number[]; tank: boolean; s: number } {
  const s = num(p, "radius", 1) * 0.8;
  if (flag(p, "stick")) return { sticks: [clampInt(num(p, "columns", 4), 1, MAX_CHIPS)], tank: false, s };
  return { sticks: stacks(p), tank: flag(p, "monitored"), s };
}

export const memory: NodeShape = {
  category: "node",
  bounds(p) {
    const { sticks, tank: hasTank, s } = memoryLayout(p);
    return [(sticks.length * STICK_PITCH + (hasTank ? 0.5 : 0)) * s + 0.05, 0.62 * s, 1.1 * s];
  },
  build(p, ctx) {
    const [w, h] = this.bounds(p);
    const { sticks, tank: hasTank, s } = memoryLayout(p);
    const floor = -h / 2;
    const slot = 0.09 * s;
    const stickH = 0.46 * s;
    const stickL = 1.0 * s;
    const slots: Box[] = [];
    const boards: Box[] = [];
    const fingers: Box[] = [];
    const chips: Box[] = [];
    sticks.forEach((tables, i) => {
      const x = -w / 2 + (i + 0.5) * STICK_PITCH * s;
      slots.push([0.14 * s, slot, 1.1 * s, x, floor + slot / 2, 0]);
      boards.push([0.035 * s, stickH, stickL, x, floor + slot + stickH / 2, 0]);
      fingers.push([0.037 * s, 0.03 * s, stickL * 0.95, x, floor + slot + 0.015 * s, 0]);
      // One chip per table, on both faces, in rows of four.
      for (let j = 0; j < Math.min(MAX_CHIPS, tables); j++) {
        const row = j < 4 ? 0 : 1;
        const col = j % 4;
        for (const side of [-1, 1]) chips.push([0.02 * s, 0.1 * s, 0.17 * s, x + side * 0.027 * s, floor + slot + 0.33 * s - row * 0.15 * s, -0.32 * s + col * 0.21 * s]);
      }
    });
    const out = group(
      mesh(boxes(slots), plain(p, ctx, PACKAGE), true),
      mesh(boxes(boards), colored(p, ctx, mixHex(str(p, "color", "#888888"), PACKAGE, 0.25)), true),
      mesh(boxes(fingers), plain(p, ctx, GOLD)),
      mesh(boxes(chips), plain(p, ctx, PACKAGE)),
      halo(new THREE.BoxGeometry(w, h, 1.1 * s), p),
    );
    if (hasTank) {
      // The capacitor: the factory's level tank, with a metal top.
      const r = 0.18 * s;
      const x = w / 2 - 0.25 * s;
      out.add(at(tank(p, ctx, r, h - 0.03, floor), x, 0, 0));
      out.add(at(mesh(new THREE.CylinderGeometry(r, r, 0.03, 32), plain(p, ctx, TIN)), x, h / 2 - 0.015, 0));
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
    // The ribbon: one wire per lane, the first one red as on a real ribbon.
    const length = d - socketD - 0.16;
    const wires: Box[] = [];
    for (let i = 0; i < lanes; i++) {
      if (i === 0 && lanes > 1) continue;
      wires.push([WIRE * 0.85, 0.025, length, (i - (lanes - 1) / 2) * WIRE, floor + 0.0125, z0 - socketD / 2 - length / 2]);
    }
    if (wires.length) out.add(mesh(boxes(wires), plain(p, ctx, mixHex(str(p, "color", "#888888"), "#9aa3b2", 0.6))));
    if (lanes > 1) out.add(at(mesh(new THREE.BoxGeometry(WIRE * 0.85, 0.025, length), plain(p, ctx, ctx.theme.tokens.bad ?? "#ff6b6b")), -((lanes - 1) / 2) * WIRE, floor + 0.0125, z0 - socketD / 2 - length / 2));
    // Incoming traffic (`rate`, calls per second) glows along the whole ribbon in time with it.
    const rate = Math.max(0, num(p, "rate", 0));
    if (rate > 0) {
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

export const jack: NodeShape = {
  category: "node",
  bounds(p) {
    const s = num(p, "radius", 0.7) / 0.7;
    const ports = clampInt(num(p, "endpoints", 1) || 1, 1, MAX_PORTS);
    const plugs = Math.min(ports, clampInt(num(p, "callers", 0), 0, MAX_PORTS));
    return [ports * 0.42 * s, 0.42 * s, (0.6 + (plugs ? 0.62 : 0)) * s];
  },
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const s = num(p, "radius", 0.7) / 0.7;
    const ports = clampInt(num(p, "endpoints", 1) || 1, 1, MAX_PORTS);
    const plugs = Math.min(ports, clampInt(num(p, "callers", 0), 0, MAX_PORTS));
    const rate = Math.max(0, num(p, "rate", 0));
    const opacity = num(p, "opacity", 1);
    const pw = 0.42 * s;
    const depth = 0.6 * s;
    const z0 = -d / 2 + depth / 2;
    const face = z0 + depth / 2;
    const shield = mixHex(str(p, "color", "#888888"), TIN, 0.5);
    const shell = new THREE.BoxGeometry(w, h, depth);
    const out = group(at(mesh(shell, colored(p, ctx, shield), true), 0, 0, z0), at(halo(shell, p) ?? new THREE.Group(), 0, 0, z0));
    const mouths: Box[] = [];
    const links: Box[] = [];
    for (let i = 0; i < ports; i++) {
      const x = -w / 2 + pw * (i + 0.5);
      mouths.push([pw * 0.62, h * 0.52, 0.012, x, -h * 0.07, face + 0.006]);
      links.push([pw * 0.17, pw * 0.1, 0.02, x - pw * 0.3, h * 0.36, face + 0.01]);
    }
    out.add(mesh(boxes(mouths), plain(p, ctx, "#07090c")));
    // The link light: steady, the port is there.
    out.add(mesh(boxes(links), ctx.finish("solid", ctx.theme.tokens.good ?? "#4fd18b", opacity, 0.9)));
    // The activity lights: each blinks at the call rate, ports out of step with each other.
    const activity: THREE.Mesh[] = [];
    const lamp = new THREE.BoxGeometry(pw * 0.17, pw * 0.1, 0.02);
    for (let i = 0; i < ports; i++) {
      const m = blinker(lamp, ctx.theme.tokens.warn ?? "#ffc857", opacity, ctx.theme.dark);
      activity.push(at(m, -w / 2 + pw * (i + 0.5) + pw * 0.3, h * 0.36, face + 0.012));
      out.add(m);
    }
    if (rate > 0) {
      out.userData.tick = (t: number) => {
        activity.forEach((m, i) => setOpacity(m, ((t * rate + i * 0.37) % 1 < 0.35 ? 1 : 0.12) * opacity));
      };
    }
    // One plug per caller group, with its cable leaving forward.
    if (plugs) {
      const bodies: Box[] = [];
      for (let i = 0; i < plugs; i++) bodies.push([pw * 0.55, h * 0.43, 0.3 * s, -w / 2 + pw * (i + 0.5), -h * 0.07, face + 0.15 * s]);
      out.add(mesh(boxes(bodies), ctx.finish("solid", mixHex(str(p, "color", "#888888"), "#ffffff", 0.6), opacity * 0.6), true));
      for (let i = 0; i < plugs; i++) {
        out.add(at(mesh(new THREE.CylinderGeometry(0.04 * s, 0.04 * s, 0.32 * s, 10).rotateX(Math.PI / 2), colored(p, ctx)), -w / 2 + pw * (i + 0.5), -h * 0.07, face + 0.46 * s));
      }
    }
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
    return out;
  },
};

const MAX_SPOKES = 12;

export const crystal: NodeShape = {
  category: "node",
  bounds: (p) => {
    const s = num(p, "size", 1);
    return [s * 2.2, s * 0.26, s * 1.8];
  },
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const s = num(p, "size", 1);
    const spokes = clampInt(num(p, "spokes", 6), 3, MAX_SPOKES);
    const speed = num(p, "speed", 1);
    const color = str(p, "color", "#888888");
    const opacity = num(p, "opacity", 1);
    const floor = -h / 2;
    const can = new THREE.CylinderGeometry(s * 0.3, s * 0.3, h * 0.85, 32).scale(1.4, 1, 0.8);
    const out = group(at(mesh(can, colored(p, ctx, mixHex(color, TIN, 0.45)), true), 0, floor + (h * 0.85) / 2, 0), at(halo(can, p) ?? new THREE.Group(), 0, floor + (h * 0.85) / 2, 0));
    // One trace out per connection, and the light that runs along it.
    const [rx, rz] = [w / 2, d / 2];
    const [ix, iz] = [s * 0.42, s * 0.25];
    const traces = new THREE.Group();
    const pulses: { m: THREE.Mesh; a: number }[] = [];
    const dot = new THREE.BoxGeometry(s * 0.08, 0.02, s * 0.08);
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * Math.PI * 2;
      const [ca, sa] = [Math.cos(a), Math.sin(a)];
      const [ax, az, bx, bz] = [ca * ix, sa * iz, ca * rx * 0.95, sa * rz * 0.95];
      const length = Math.hypot(bx - ax, bz - az);
      const m = at(mesh(new THREE.BoxGeometry(length, 0.012, s * 0.05), plain(p, ctx, mixHex(color, COPPER, 0.5))), (ax + bx) / 2, floor + 0.006, (az + bz) / 2);
      m.rotation.y = -Math.atan2(bz - az, bx - ax);
      traces.add(m);
      if (speed > 0) {
        const pulse = blinker(dot, mixHex(color, "#ffffff", 0.3), opacity, ctx.theme.dark);
        pulse.visible = false;
        pulses.push({ m: pulse, a });
        out.add(pulse);
      }
    }
    out.add(traces);
    if (pulses.length) {
      out.userData.tick = (t: number) => {
        for (const [i, { m, a }] of pulses.entries()) {
          const ph = (t * speed + i / spokes) % 1;
          m.visible = ph < 0.7;
          const u = ph / 0.7;
          m.position.set(Math.cos(a) * (ix + (rx * 0.95 - ix) * u), floor + 0.015, Math.sin(a) * (iz + (rz * 0.95 - iz) * u));
        }
      };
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
