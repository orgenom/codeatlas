// The components that stand on a board. Each takes the same params as the
// core shape it replaces, so a look made for a `block` draws as a `chip`
// without the atlas knowing. All are centred on the origin and fill `bounds`.
//
//   chip    a unit of code: a moulded package on legs. More code is a bigger,
//           taller package, and the biggest carry a heat sink.
//   smd     a single symbol: a small two-ended part.
//   memory  a datastore: a metal-lidded module, one rib per band.
//   header  an interface: a pin header, one pair of pins per lane.
//   jack    an outside service: a shielded socket with two status lights.
//   rom     an artifact: a package with a window, as something written once and shipped.
//   module  a closed repository or system: a small board of its own.
import * as THREE from "three";
import { at, group, halo } from "../shapes/kit";
import { flag, num, str, type NodeShape, type Params } from "../shapes/types";
import { mixHex } from "../style/themes";
import { bodyColor, boxes, colored, GOLD, mesh, plain, TIN, type Box } from "./kit";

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
    const out = group();
    // A big package carries a heat sink, which takes the upper part of its height.
    const sink = h > 0.84;
    const fin = sink ? Math.min(0.5, h * 0.45) : 0;
    const bodyH = h - fin;
    const body = new THREE.BoxGeometry(w, bodyH, d);
    out.add(at(mesh(body, colored(p, ctx, bodyColor(p)), true), 0, floor + STANDOFF + bodyH / 2, 0));
    out.add(mesh(boxes(legs(w, d, floor)), plain(p, ctx, GOLD)));
    const face = colored(p, ctx);
    if (sink) {
      const count = Math.max(3, Math.round(w / 0.16));
      const fins: Box[] = [[w * 0.94, 0.03, d * 0.94, 0, top - fin + 0.015, 0]];
      for (let i = 0; i < count; i++) {
        fins.push([0.045, fin - 0.03, d * 0.9, (i - (count - 1) / 2) * ((w * 0.9) / count), top - (fin - 0.03) / 2, 0]);
      }
      out.add(mesh(boxes(fins), face));
    } else {
      // The printed face of the package, in the component's own colour.
      const inset = Math.min(0.09, Math.min(w, d) * 0.12);
      const lid = flag(p, "lid");
      out.add(at(mesh(new THREE.BoxGeometry(w - inset * 2, 0.02, d - inset * 2), lid ? plain(p, ctx, mixHex(str(p, "color", "#888888"), TIN, 0.6)) : face), 0, top + 0.004, 0));
      // The pin 1 mark.
      out.add(at(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.012, 12), plain(p, ctx, ctx.theme.tokens.ink ?? "#ffffff")), -w / 2 + inset + 0.07, top + 0.018, d / 2 - inset - 0.07));
    }
    if (flag(p, "led")) {
      // An entry point: a lamp on the package, lit.
      const lamp = new THREE.SphereGeometry(Math.min(0.16, Math.min(w, d) * 0.22), 16, 10, 0, Math.PI * 2, 0, Math.PI / 2);
      out.add(at(mesh(lamp, ctx.finish("solid", str(p, "color", "#888888"), num(p, "opacity", 1), 1)), 0, top, 0));
    }
    const glow = halo(body, p);
    if (glow) out.add(at(glow, 0, floor + STANDOFF + bodyH / 2, 0));
    return out;
  },
};

export const smd: NodeShape = {
  category: "node",
  bounds: (p) => [num(p, "size", 0.5) * 1.5, num(p, "size", 0.5) * 0.45, num(p, "size", 0.5) * 0.7],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const cap = w * 0.2;
    return group(
      mesh(new THREE.BoxGeometry(w - cap * 2, h * 0.92, d * 0.94), colored(p, ctx, bodyColor(p, 0.35)), true),
      mesh(boxes([[cap, h, d, -w / 2 + cap / 2, 0, 0], [cap, h, d, w / 2 - cap / 2, 0, 0]]), plain(p, ctx, TIN)),
    );
  },
};

export const memory: NodeShape = {
  category: "node",
  bounds: (p) => [num(p, "radius", 1) * 2.6, Math.min(1.1, 0.2 + num(p, "height", 1) * 0.22), num(p, "radius", 1) * 1.7],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const bands = Math.max(1, Math.round(num(p, "bands", 1)));
    const base = 0.06;
    const lidColor = mixHex(str(p, "color", "#888888"), TIN, 0.55);
    const ribs: Box[] = [];
    for (let i = 1; i <= bands; i++) ribs.push([w * 0.9, 0.025, 0.05, 0, h / 2 + 0.0125, -d * 0.42 + (d * 0.84 * i) / (bands + 1)]);
    // Contacts along the two long edges, as on a memory module.
    const pads: Box[] = [];
    const n = Math.max(3, Math.floor(w / PITCH));
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * (w / n);
      for (const side of [-1, 1]) pads.push([0.06, 0.02, 0.07, x, -h / 2 + base + 0.01, side * (d / 2 - 0.035)]);
    }
    return group(
      at(mesh(new THREE.BoxGeometry(w, base, d), colored(p, ctx, bodyColor(p)), true), 0, -h / 2 + base / 2, 0),
      at(mesh(new THREE.BoxGeometry(w * 0.94, h - base, d * 0.78), colored(p, ctx, lidColor), true), 0, base / 2, 0),
      mesh(boxes(ribs), plain(p, ctx, mixHex(lidColor, "#ffffff", 0.35))),
      mesh(boxes(pads), plain(p, ctx, GOLD)),
      halo(new THREE.BoxGeometry(w, h, d), p),
    );
  },
};

export const header: NodeShape = {
  category: "node",
  bounds: (p) => [num(p, "width", 1.5), 0.5, 0.42],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const lanes = Math.max(1, Math.round(num(p, "lanes", 1)));
    const count = Math.max(lanes, Math.floor((w - 0.1) / 0.16));
    const housing = h * 0.55;
    const pins: Box[] = [];
    for (let i = 0; i < count; i++) {
      const x = (i - (count - 1) / 2) * ((w - 0.14) / count);
      for (const z of [-0.08, 0.08]) pins.push([0.04, h, 0.04, x, 0, z]);
    }
    const shell = new THREE.BoxGeometry(w, housing, d);
    return group(
      at(mesh(shell, colored(p, ctx), true), 0, -h / 2 + housing / 2, 0),
      mesh(boxes(pins), plain(p, ctx, GOLD)),
      // The key: the notch that says which way round a plug goes.
      at(mesh(new THREE.BoxGeometry(w * 0.22, housing * 0.5, 0.04), colored(p, ctx, bodyColor(p, 0.5))), 0, -h / 2 + housing * 0.6, d / 2 + 0.02),
      halo(shell, p),
    );
  },
};

export const jack: NodeShape = {
  category: "node",
  bounds: (p) => [num(p, "radius", 0.7) * 1.7, num(p, "radius", 0.7) * 1.15, num(p, "radius", 0.7) * 1.9],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const shield = mixHex(str(p, "color", "#888888"), TIN, 0.5);
    const shell = new THREE.BoxGeometry(w, h, d);
    const lamp = Math.min(0.09, w * 0.1);
    const lights = (z: number) => [
      at(mesh(new THREE.BoxGeometry(lamp, lamp * 0.6, 0.02), ctx.finish("solid", ctx.theme.tokens.good ?? "#4fd18b", num(p, "opacity", 1), 0.9)), -w * 0.3, h * 0.33, z),
      at(mesh(new THREE.BoxGeometry(lamp, lamp * 0.6, 0.02), ctx.finish("solid", ctx.theme.tokens.warn ?? "#ffc857", num(p, "opacity", 1), 0.9)), w * 0.3, h * 0.33, z),
    ];
    const out = group(mesh(shell, colored(p, ctx, shield), true), halo(shell, p));
    // The same face on both ends, so the socket reads from either side of the board.
    for (const side of [-1, 1]) {
      const z = side * (d / 2 + 0.006);
      out.add(at(mesh(new THREE.BoxGeometry(w * 0.66, h * 0.5, 0.012), plain(p, ctx, "#07090c")), 0, -h * 0.08, z));
      for (const light of lights(z)) out.add(light);
    }
    return out;
  },
};

export const rom: NodeShape = {
  category: "node",
  bounds: (p) => [num(p, "width", 1) * 1.25 + LEG * 2, 0.3 + STANDOFF, num(p, "width", 1) * 0.7 + LEG * 2],
  build(p, ctx) {
    const [bw, total, bd] = this.bounds(p);
    const [w, d] = [bw - LEG * 2, bd - LEG * 2];
    const h = total - STANDOFF;
    const body = new THREE.BoxGeometry(w, h, d);
    const window = new THREE.CylinderGeometry(Math.min(w, d) * 0.28, Math.min(w, d) * 0.28, 0.03, 24);
    return group(
      at(mesh(body, colored(p, ctx, bodyColor(p, 0.6)), true), 0, STANDOFF / 2, 0),
      mesh(boxes(legs(w, d, -total / 2)), plain(p, ctx, GOLD)),
      at(mesh(window, ctx.finish(str(p, "surface", "solid"), str(p, "color", "#888888"), num(p, "opacity", 1), Math.max(0.5, num(p, "emphasis", 0)))), 0, total / 2 + 0.005, 0),
      halo(body, p),
    );
  },
};

export const module: NodeShape = {
  category: "node",
  bounds: (p) => [num(p, "width", 1) * 2.2, 0.42, num(p, "depth", 1) * 1.6],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const slab = 0.1;
    const fingers: Box[] = [];
    const n = Math.max(4, Math.floor((w * 0.7) / 0.12));
    for (let i = 0; i < n; i++) fingers.push([0.07, 0.012, 0.16, (i - (n - 1) / 2) * ((w * 0.7) / n), -h / 2 + slab + 0.006, d / 2 - 0.09]);
    const board = new THREE.BoxGeometry(w, slab, d);
    const can = new THREE.BoxGeometry(w * 0.62, h - slab, d * 0.5);
    return group(
      at(mesh(board, plain(p, ctx, str(p, "mask", "#0f5a40")), true), 0, -h / 2 + slab / 2, 0),
      at(mesh(can, colored(p, ctx, mixHex(str(p, "color", "#888888"), TIN, 0.35)), true), 0, slab / 2, -d * 0.12),
      mesh(boxes(fingers), plain(p, ctx, GOLD)),
      halo(new THREE.BoxGeometry(w, h, d), p),
    );
  },
};
