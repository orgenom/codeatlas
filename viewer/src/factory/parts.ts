// The factory's parts: what each thing in the atlas stands on the floor as.
//
//   machine   a module. Raw work drops into the hopper on its intake side (-x,
//             where belts arrive), the finished work leaves down the chute on
//             the far side (+x). A panel across the front carries the part's
//             colour, a stack light at the back corner its gauge, the height
//             its size.
//   shed      a closed container: a building with clerestory glass and a
//             sawtooth roof, over a model of what is inside where it stands
//             when open (`mini`). The fascia along the front carries its name.
//             `says: glass` gives it a flat glass roof instead.
//   tanks     a datastore: a farm of tanks on a bunded pad, one per table.
//             `racks` is a pallet rack, one pallet per table.
//   truck     an outside service: a truck backed up to its own bay.
//   cabinet   a document or config: a filing cabinet, one drawer per page.
//   main      something almost everything uses: a utility main on stands with
//             a drop valve per user, and no belts (view/rails.ts).
//
// Every size comes from the skin as `w`, `h`, `d`, so a part takes the room the
// atlas's own rules gave it and the layout does not change under a look.
import * as THREE from "three";
import { at, group, halo } from "../shapes/kit";
import { unpackMini } from "../shapes/mini";
import { num, str, type NodeShape, type Params } from "../shapes/types";
import { mixHex } from "../style/themes";
import { bodyOf, boxes, clampInt, CONCRETE, lampOf, LAMPS, mesh, own, plain, ring, SAFETY, sized, STEEL_DARK, tooth, type Box } from "./kit";

const glowOf = (p: Params) => halo(new THREE.BoxGeometry(...sized(p)), p);

/** Where the name goes on a machine: its flat top, clear of the hopper. */
export function machineFace(p: Params) {
  const [w, h, d] = sized(p);
  return { x0: -w * 0.43 + w * 0.2, x1: w * 0.43 - w * 0.04, z0: -d * 0.26, z1: d * 0.4, y: h / 2 };
}

export const machine: NodeShape = {
  category: "node",
  bounds: (p) => sized(p),
  build(p, ctx) {
    const [w, h, d] = sized(p);
    const floor = -h / 2;
    const family = str(p, "family", "sop");
    const body = h;
    const color = str(p, "color", "#888888");
    const plinth = Math.min(0.05, body * 0.12);
    const [bw, bd] = [w * 0.86, d * 0.8];
    const top = floor + body;
    const dark: Box[] = [[w, plinth, d * 0.92, 0, floor + plinth / 2, 0]];
    if (family === "gull") {
      // Gull-wing side skids along both flanks.
      for (const s of [-1, 1]) {
        for (let i = -1; i <= 1; i++) dark.push([w * 0.14, plinth * 1.4, d * 0.1, i * w * 0.3, floor + plinth * 0.7, s * (bd / 2 + d * 0.05)]);
      }
    } else if (family === "qfn") {
      // Low-profile chamfered shoulder + corner pads.
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) dark.push([w * 0.12, plinth * 1.5, d * 0.12, sx * (w * 0.44), floor + plinth * 0.75, sz * (d * 0.4)]);
    } else if (family === "bga") {
      // Elevated pedestal feet + cooling louvers across the deck.
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) dark.push([w * 0.14, plinth * 1.6, d * 0.14, sx * (bw * 0.36), floor + plinth * 0.8, sz * (bd * 0.36)]);
      for (let i = -1; i <= 1; i++) dark.push([bw * 0.65, 0.015, d * 0.06, 0, top + 0.008, i * bd * 0.22]);
    }
    // Hopper on the intake side, chute on the far side.
    const hop = Math.min(bw * 0.22, bd * 0.5);
    const GUARD = 0.025;
    const steel: Box[] = [[bw, body - plinth - GUARD, bd, 0, floor + plinth + (body - plinth - GUARD) / 2, 0]];
    const out = group(glowOf(p));
    // The hopper: a funnel standing on the top at the intake end.
    const funnel = new THREE.CylinderGeometry(hop * 0.75, hop * 0.35, Math.min(0.3, body * 0.4), 4, 1, true).rotateY(Math.PI / 4);
    out.add(at(mesh(funnel, plain(p, ctx, STEEL_DARK)), -bw / 2 + hop * 0.6, top + Math.min(0.15, body * 0.2), 0));
    // The chute: a slide down from the top of the far side to the floor.
    const chute = Math.min(w * 0.07, 0.12);
    const slide = new THREE.BoxGeometry(chute * 2.2, 0.02, bd * 0.4).rotateZ(-0.7);
    out.add(at(mesh(slide, plain(p, ctx, STEEL_DARK)), bw / 2 + chute * 0.7, floor + body * 0.35, 0));
    // The panel across the front: the part's colour, lit a little.
    const panelH = Math.min(body * 0.28, 0.22);
    const panel: Box[] = [[bw * 0.92, panelH, 0.02, 0, floor + body * 0.62, bd / 2 + 0.01]];
    // A housing on top at the back: the motor.
    const motor: Box = [bw * 0.3, Math.min(0.12, body * 0.18), bd * 0.18, bw * 0.12, top + 0.025 + Math.min(0.06, body * 0.09), -bd * 0.4];
    dark.push(motor);
    out.add(mesh(boxes(steel), own(p, ctx, bodyOf(p, ctx)), true));
    // A dark guard over the top, where the name is painted (factory/signs.ts).
    out.add(mesh(boxes([[bw * 1.02, GUARD, bd * 1.02, 0, top - GUARD / 2, 0]]), plain(p, ctx, mixHex(STEEL_DARK, color, 0.18))));
    out.add(mesh(boxes(dark), plain(p, ctx, STEEL_DARK)));
    out.add(mesh(boxes(panel), own(p, ctx, color, 0.35)));
    // The stack light at the back corner: lit by the gauge when one is bound, else a steady dim green.
    const lamp = lampOf(p);
    const pole = Math.min(0.03, w * 0.04);
    const lampH = Math.min(0.07, body * 0.15);
    const lx = bw / 2 - pole * 2;
    const lz = -bd / 2 + pole * 2;
    out.add(mesh(boxes([[pole * 0.5, lampH, pole * 0.5, lx, top + lampH / 2, lz]]), plain(p, ctx, STEEL_DARK)));
    out.add(mesh(boxes([[pole * 1.6, lampH, pole * 1.6, lx, top + lampH * 1.5, lz]]), plain(p, ctx, lamp ?? mixHex(LAMPS.good, "#0b0f14", 0.45), lamp ? 0.9 : 0.2)));
    return out;
  },
};

/** The fascia along a shed's front, where its name is painted. */
export function shedFace(p: Params) {
  const [w, h, d] = sized(p);
  const fascia = Math.min(0.9, d * 0.16);
  return { x0: -w / 2 + 0.1, x1: w / 2 - 0.1, z0: d / 2 - fascia, z1: d / 2 - 0.04, y: h / 2 };
}

export const shed: NodeShape = {
  category: "node",
  bounds: (p) => sized(p, 2, 0.8, 2),
  build(p, ctx) {
    const [w, h, d] = sized(p, 2, 0.8, 2);
    const floor = -h / 2;
    const color = str(p, "color", "#888888");
    const opacity = num(p, "opacity", 1);
    const glazed = str(p, "says", "") === "glass"; // A flat glass roof, so what is inside shows in its own colours.
    const out = group(glowOf(p));
    const slab = 0.04;
    const wall = mixHex("#c9ced6", color, 0.3);
    const sill = h * 0.32;
    const eave = glazed ? h * 0.88 : h * 0.66;
    // The floor slab and the solid lower wall, as one mesh.
    out.add(mesh(boxes([[w, slab, d, 0, floor + slab / 2, 0], ...ring(w, d, 0.05, sill, floor + slab + sill / 2)]), plain(p, ctx, mixHex(wall, "#1a1e24", 0.35)), true));
    // What is inside, where it stands when open.
    const items = unpackMini(str(p, "mini", ""));
    const base = floor + slab;
    const byColor = new Map<string, Box[]>();
    const lines: Box[] = [];
    for (const item of items) {
      if (item.h <= 0) {
        lines.push(...ring(item.w, item.d, 0.03, 0.006, base + 0.004, item.x, item.z));
        continue;
      }
      const tall = Math.max(0.03, Math.min(eave - slab - 0.05, item.h * 0.42));
      const list = byColor.get(item.color) ?? [];
      list.push([Math.max(0.04, item.w - 0.06), tall, Math.max(0.04, item.d - 0.06), item.x, base + tall / 2, item.z]);
      byColor.set(item.color, list);
    }
    for (const [tint, list] of byColor) out.add(mesh(boxes(list), ctx.finish("solid", tint, opacity, 0.3)));
    if (lines.length) out.add(mesh(boxes(lines), plain(p, ctx, mixHex(color, "#ffffff", 0.5))));
    // Clerestory glass from the sill to the eaves, in the area's colour.
    const glass = new THREE.BoxGeometry(w - 0.02, eave - sill - slab, d - 0.02);
    out.add(at(mesh(glass, ctx.finish(str(p, "surface", "solid"), mixHex(color, "#ffffff", 0.35), opacity * 0.14, num(p, "emphasis", 0)), true), 0, floor + slab + sill + (eave - sill - slab) / 2, 0));
    // Corner posts and the ring beam at the eaves.
    const post = Math.min(0.08, Math.min(w, d) * 0.04);
    const frame: Box[] = [...ring(w, d, post, post, floor + eave)];
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) frame.push([post, eave - sill, post, (x * (w - post)) / 2, floor + sill + (eave - sill) / 2, (z * (d - post)) / 2]);
    out.add(mesh(boxes(frame), plain(p, ctx, mixHex(wall, "#1a1e24", 0.2))));
    const fascia = Math.min(0.9, d * 0.16);
    if (glazed) {
      const parapet: Box[] = [...ring(w, d, 0.05, h - eave, floor + eave + (h - eave) / 2), [w, 0.02, fascia, 0, h / 2 - 0.01, d / 2 - fascia / 2]];
      out.add(mesh(boxes(parapet), plain(p, ctx, mixHex(wall, "#1a1e24", 0.1))));
      out.add(at(mesh(new THREE.BoxGeometry(w - 0.06, 0.03, d - 0.06), ctx.finish("solid", mixHex(color, "#ffffff", 0.5), opacity * 0.12)), 0, h / 2 - 0.02, 0));
      return out;
    }
    // Sawtooth roof: teeth across the width, each a solid slope facing back and a glass face facing front.
    const teeth = clampInt(w / 1.2, 2, 14);
    const span = w / teeth;
    const rise = Math.max(0.05, h - eave);
    const roof = tooth(span, rise, d - fascia);
    const slope = plain(p, ctx, mixHex(wall, color, 0.4));
    for (let i = 0; i < teeth; i++) out.add(at(mesh(roof, slope), -w / 2 + span * (i + 0.5), floor + eave, -fascia / 2));
    // The fascia: a flat strip at the front, the full height, where the name is painted.
    out.add(mesh(boxes([[w, h - eave, fascia, 0, floor + eave + (h - eave) / 2, d / 2 - fascia / 2]]), plain(p, ctx, mixHex(color, "#141820", 0.55))));
    return out;
  },
};

/** Where a tank farm's name is painted: its pad's front strip. */
export function tanksFace(p: Params) {
  const [w, h, d] = sized(p);
  return { x0: -w / 2 + 0.05, x1: w / 2 - 0.05, z0: d / 2 - Math.min(0.22, d * 0.2), z1: d / 2 - 0.02, y: -h / 2 + 0.05 };
}

/** How many tanks or pallets a store shows: one per table, at least one. */
const unitsOf = (p: Params) => clampInt(num(p, "tables", 0) || 1, 1, 12);

export const tanks: NodeShape = {
  category: "node",
  bounds: (p) => sized(p),
  build(p, ctx) {
    const [w, h, d] = sized(p);
    const floor = -h / 2;
    const color = str(p, "color", "#888888");
    const n = unitsOf(p);
    const out = group(glowOf(p));
    const pad = 0.05;
    const front = Math.min(0.22, d * 0.2);
    // A bunded pad: a slab with a low wall round it.
    out.add(mesh(boxes([[w, pad, d, 0, floor + pad / 2, 0], ...ring(w, d, 0.04, 0.08, floor + pad + 0.04)]), plain(p, ctx, CONCRETE), true));
    const cols = Math.ceil(Math.sqrt((n * w) / Math.max(0.1, d - front)));
    const rows = Math.ceil(n / cols);
    const cw = (w * 0.92) / cols;
    const cd = ((d - front) * 0.92) / rows;
    const r = Math.max(0.05, Math.min(cw, cd) * 0.42);
    const tall = Math.max(0.15, h - pad - r * 0.5);
    const shell = new THREE.CylinderGeometry(r, r, tall, 16);
    const cap = new THREE.SphereGeometry(r, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.45, 1);
    const band = new THREE.CylinderGeometry(r * 1.02, r * 1.02, Math.min(0.08, tall * 0.18), 16, 1, true);
    const fill = Math.min(1, Math.max(0, num(p, "fill", 1)));
    const finish = own(p, ctx, bodyOf(p, ctx));
    for (let i = 0; i < n; i++) {
      const x = -w * 0.46 + cw * ((i % cols) + 0.5);
      const z = -d / 2 + 0.04 * d + cd * (Math.floor(i / cols) + 0.5);
      out.add(at(mesh(shell, finish, true), x, floor + pad + tall / 2, z));
      out.add(at(mesh(cap, finish), x, floor + pad + tall, z));
      // A band in the store's colour, at the level a bound gauge reads.
      out.add(at(mesh(band, own(p, ctx, color, 0.4)), x, floor + pad + tall * (fill < 1 ? Math.max(0.08, fill) : 0.7), z));
    }
    return out;
  },
};

export const racks: NodeShape = {
  category: "node",
  bounds: (p) => sized(p),
  build(p, ctx) {
    const [w, h, d] = sized(p);
    const floor = -h / 2;
    const color = str(p, "color", "#888888");
    const n = unitsOf(p);
    const out = group(glowOf(p));
    const levels = Math.min(3, Math.max(1, Math.ceil(n / 4)));
    const per = Math.ceil(n / levels);
    const post = Math.min(0.04, w * 0.04);
    const frame: Box[] = [];
    const bays = per;
    const bw = w / bays;
    for (let i = 0; i <= bays; i++) for (const z of [-d / 2 + post, d / 2 - post]) frame.push([post, h, post, -w / 2 + bw * i + (i === 0 ? post / 2 : i === bays ? -post / 2 : 0), 0, z]);
    const shelf = h / levels;
    const beams: Box[] = [];
    for (let l = 0; l < levels; l++) {
      const y = floor + shelf * l + 0.03;
      beams.push([w, 0.03, 0.03, 0, y, -d / 2 + post], [w, 0.03, 0.03, 0, y, d / 2 - post]);
    }
    out.add(mesh(boxes(frame), plain(p, ctx, "#3d74c4")));
    out.add(mesh(boxes(beams), plain(p, ctx, "#e07b2a")));
    const pallets: Box[] = [];
    const loads: Box[] = [];
    for (let i = 0; i < n; i++) {
      const l = Math.floor(i / per);
      const b = i % per;
      const x = -w / 2 + bw * (b + 0.5);
      const y = floor + shelf * l + 0.045;
      pallets.push([bw * 0.8, 0.03, d * 0.8, x, y + 0.015, 0]);
      const load = Math.min(shelf * 0.6, 0.3);
      loads.push([bw * 0.7, load, d * 0.7, x, y + 0.03 + load / 2, 0]);
    }
    out.add(mesh(boxes(pallets), plain(p, ctx, "#8a6a3e")));
    out.add(mesh(boxes(loads), own(p, ctx, color), true));
    return out;
  },
};

export const truck: NodeShape = {
  category: "node",
  bounds: (p) => sized(p),
  build(p, ctx) {
    const [w, h, d] = sized(p);
    const floor = -h / 2;
    const color = str(p, "color", "#888888");
    const out = group(glowOf(p));
    // A box trailer in the service's colour, its back to the building (-x), the cab at the far end.
    const wheel = Math.min(0.12, h * 0.16);
    const trailerW = w * 0.72;
    const trailer: Box = [trailerW, h * 0.7, d * 0.62, -w / 2 + trailerW / 2, floor + wheel * 1.6 + h * 0.35, 0];
    out.add(mesh(boxes([trailer]), own(p, ctx, color, 0.1), true));
    const cab: Box[] = [[w * 0.22, h * 0.55, d * 0.56, w / 2 - w * 0.11, floor + wheel * 1.4 + h * 0.27, 0]];
    out.add(mesh(boxes(cab), plain(p, ctx, mixHex(color, "#e8ecf2", 0.55)), true));
    const wheels: Box[] = [];
    for (const x of [-w / 2 + trailerW * 0.15, -w / 2 + trailerW * 0.32, w / 2 - w * 0.12]) for (const z of [-d * 0.3, d * 0.3]) wheels.push([wheel * 2, wheel * 2, 0.05, x, floor + wheel, z]);
    out.add(mesh(boxes(wheels), plain(p, ctx, "#15181d")));
    // Callers: a stripe on the trailer per group of callers, up to four.
    const callers = clampInt(num(p, "callers", 0), 0, 4);
    if (callers) {
      const stripes: Box[] = [];
      for (let i = 0; i < callers; i++) stripes.push([trailerW * 0.9, 0.025, d * 0.63, trailer[3], trailer[4] - trailer[1] / 2 + 0.05 + i * 0.05, 0]);
      out.add(mesh(boxes(stripes), plain(p, ctx, SAFETY)));
    }
    return out;
  },
};

export const cabinet: NodeShape = {
  category: "node",
  bounds: (p) => sized(p),
  build(p, ctx) {
    const [w, h, d] = sized(p);
    const color = str(p, "color", "#888888");
    const drawers = clampInt(num(p, "pages", 3), 1, 6);
    const out = group(glowOf(p));
    out.add(mesh(boxes([[w, h, d * 0.8, 0, 0, -d * 0.1]]), own(p, ctx, bodyOf(p, ctx)), true));
    const fronts: Box[] = [];
    const step = (h * 0.9) / drawers;
    for (let i = 0; i < drawers; i++) fronts.push([w * 0.86, step * 0.8, 0.03, 0, -h * 0.45 + step * (i + 0.5), d * 0.3 + 0.015]);
    out.add(mesh(boxes(fronts), own(p, ctx, color, 0.25)));
    return out;
  },
};

export const main: NodeShape = {
  category: "node",
  bounds: (p) => sized(p),
  build(p, ctx) {
    const [w, h, d] = sized(p);
    const floor = -h / 2;
    const color = str(p, "color", "#888888");
    const out = group(glowOf(p));
    const r = Math.min(d * 0.25, h * 0.2);
    const pipe = new THREE.CylinderGeometry(r, r, w, 12).rotateZ(Math.PI / 2);
    out.add(at(mesh(pipe, own(p, ctx, color, 0.2), true), 0, h / 2 - r, 0));
    const stands: Box[] = [];
    const n = clampInt(w / 1.2, 2, 12);
    for (let i = 0; i < n; i++) stands.push([0.04, h - r * 2, 0.04, -w / 2 + (w * (i + 0.5)) / n, floor + (h - r * 2) / 2, 0], [0.04, 0.04, d * 0.6, -w / 2 + (w * (i + 0.5)) / n, floor + 0.02, 0]);
    out.add(mesh(boxes(stands), plain(p, ctx, STEEL_DARK)));
    // A drop valve per user, up to forty, in a row under the pipe.
    const users = clampInt(num(p, "users", 0), 0, 40);
    if (users) {
      const valves: Box[] = [];
      for (let i = 0; i < users; i++) valves.push([0.03, r * 1.4, 0.03, -w / 2 + (w * (i + 0.5)) / users, h / 2 - r * 2.4, r * 0.6]);
      out.add(mesh(boxes(valves), plain(p, ctx, SAFETY)));
    }
    return out;
  },
};
