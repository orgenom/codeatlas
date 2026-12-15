// What the factory's things stand on.
//
//   yard      the open system: an asphalt lot the buildings stand on, with a
//             painted road round its edge.
//   building  an open repository: a concrete slab, the back and left walls
//             standing (a cut-away, so the camera sees in from the front), a
//             low kerb on the open sides and a column grid. Each building's
//             walls carry its own colour, so buildings tell apart.
//   bay       an open package: an area of floor painted in its own colour with
//             a tape line round it, its name stencilled in the corner
//             (factory/signs.ts). `partitions` adds low walls on its back and
//             left, as a fenced cell.
//
// Each reads `thickness` from its params: how far above its own floor its
// children stand. The layout engine and the router read the same number.
import * as THREE from "three";
import { at, group } from "../shapes/kit";
import { flag, num, str, type BuildContext, type EnclosureShape, type Params } from "../shapes/types";
import { printed } from "../circuit/print";
import { mixHex } from "../style/themes";
import { ASPHALT, boxes, CONCRETE, CONCRETE_LIGHT, mesh, plain, ring, SAFETY, STEEL_DARK, type Box } from "./kit";

export const YARD = { thickness: 0.06, road: 0.5 };
export const BUILDING = { thickness: 0.14, wall: 1.1, grid: 4 };
export const BAY = { thickness: 0.02, tape: 0.05 };

export const yard: EnclosureShape = {
  category: "enclosure",
  build(p, ctx) {
    const [w, h, d] = ctx.size;
    const floor = -h / 2;
    const t = YARD.thickness;
    const out = group(mesh(boxes([[w, t, d, 0, floor + t / 2, 0]]), plain(p, ctx, ctx.theme.dark ? ASPHALT : "#9aa0a8")));
    // A road round the edge: two white lines, dashed down the middle.
    const road = Math.min(YARD.road, Math.min(w, d) * 0.08);
    const paint: Box[] = [...ring(w - 0.1, d - 0.1, 0.03, 0.004, floor + t + 0.002), ...ring(w - road * 2, d - road * 2, 0.03, 0.004, floor + t + 0.002)];
    for (let x = -w / 2 + road; x < w / 2 - road; x += 0.9) paint.push([0.45, 0.004, 0.03, x + 0.22, floor + t + 0.002, -d / 2 + road / 2 + 0.05], [0.45, 0.004, 0.03, x + 0.22, floor + t + 0.002, d / 2 - road / 2 - 0.05]);
    out.add(mesh(boxes(paint), plain(p, ctx, "#d8dde4")));
    return out;
  },
};

export const building: EnclosureShape = {
  category: "enclosure",
  build(p, ctx) {
    const [w, h, d] = ctx.size;
    const floor = -h / 2;
    const t = BUILDING.thickness;
    const color = str(p, "color", "#888888");
    const opacity = num(p, "opacity", 1);
    const slab = ctx.theme.dark ? CONCRETE : CONCRETE_LIGHT;
    const out = group(at(new THREE.Mesh(new THREE.BoxGeometry(w, t, d), plain(p, ctx, slab).fill), 0, floor + t / 2, 0));
    // Back and left walls stand; front and right are a low kerb, so the camera looks in.
    const wall = Math.min(BUILDING.wall, Math.max(0.4, Math.min(w, d) * 0.12));
    const thick = 0.08;
    const tone = mixHex("#c9ced6", color, 0.35);
    const walls: Box[] = [
      [w, wall, thick, 0, floor + t + wall / 2, -d / 2 + thick / 2],
      [thick, wall, d - thick, -w / 2 + thick / 2, floor + t + wall / 2, thick / 2],
    ];
    out.add(mesh(boxes(walls), ctx.finish("solid", tone, opacity * 0.92), true));
    // A band in the building's colour along the top of the walls.
    out.add(mesh(boxes([[w, 0.08, thick * 1.2, 0, floor + t + wall - 0.04, -d / 2 + thick / 2], [thick * 1.2, 0.08, d - thick, -w / 2 + thick / 2, floor + t + wall - 0.04, thick / 2]]), plain(p, ctx, color, 0.3)));
    const kerb: Box[] = [[w - thick, 0.08, thick, thick / 2, floor + t + 0.04, d / 2 - thick / 2], [thick, 0.08, d - thick * 2, w / 2 - thick / 2, floor + t + 0.04, 0]];
    out.add(mesh(boxes(kerb), plain(p, ctx, mixHex(tone, "#1a1e24", 0.3))));
    // The column grid: a small square footing every few units, as a plant is drawn.
    const step = BUILDING.grid;
    const feet: Box[] = [];
    for (let x = -w / 2 + step; x < w / 2 - 0.5; x += step) for (let z = -d / 2 + step; z < d / 2 - 0.5; z += step) feet.push([0.1, 0.006, 0.1, x, floor + t + 0.003, z]);
    if (feet.length) out.add(mesh(boxes(feet), plain(p, ctx, mixHex(slab, "#ffffff", 0.18))));
    if (flag(p, "dressed")) dress(out, p, ctx, w, d, floor + t);
    return out;
  },
};

/** Most dock doors drawn on a building's kerb, and how far apart. */
export const DOCKS = { max: 8, pitch: 0.6 };

/**
 * The building's furniture (the review's factory board pick C, round 21): a floor plan sign by the door with the name and
 * the facts (`sign`, `facts`), a dock door in the right-hand kerb per link that leaves the building (`docks`), yellow
 * bollards at the corners and painted walkway lines along the front.
 */
function dress(out: THREE.Group, p: Params, ctx: BuildContext, w: number, d: number, top: number): void {
  const sign = str(p, "sign", "");
  if (sign && w > 5 && d > 3) {
    const sw = Math.min(2.4, w * 0.3);
    const board = new THREE.Group();
    for (const sx of [-1, 1]) board.add(at(new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.7, 0.06), plain(p, ctx, STEEL_DARK).fill), sx * (sw / 2 - 0.2), 0.35, 0));
    const face = new THREE.Group();
    face.position.set(0, 0.95, 0);
    face.rotation.x = -0.35;
    face.add(new THREE.Mesh(new THREE.BoxGeometry(sw, 0.7, 0.05), plain(p, ctx, "#1d3b66").fill));
    face.add(at(printed(sign, sw * 0.9, 0.22, "#e8edf6", { bold: true, align: "left" }), 0, 0.14, 0.027).rotateX(Math.PI / 2));
    const facts = str(p, "facts", "");
    if (facts) face.add(at(printed(facts, sw * 0.9, 0.15, "#b9c2d3", { align: "left", mono: true }), 0, -0.1, 0.027).rotateX(Math.PI / 2));
    board.add(face);
    board.position.set(w / 2 - sw / 2 - 0.5, top, d / 2 - 0.45);
    out.add(board);
  }
  const docks = Math.min(DOCKS.max, Math.max(0, Math.round(num(p, "docks", 0))));
  if (docks) {
    const frames: Box[] = [];
    const aprons: Box[] = [];
    for (let i = 0; i < docks; i++) {
      const z = -d * 0.12 + (i - (docks - 1) / 2) * DOCKS.pitch;
      frames.push([0.06, 0.02, 0.46, w / 2 - 0.05, top + 0.012, z]);
      aprons.push([0.4, 0.008, 0.46, w / 2 - 0.3, top + 0.005, z]);
    }
    out.add(mesh(boxes(frames), plain(p, ctx, SAFETY)), mesh(boxes(aprons), plain(p, ctx, mixHex(SAFETY, "#1b1f25", 0.55))));
  }
  if (w > 3 && d > 3) {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) out.add(at(new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.5, 14), plain(p, ctx, SAFETY).fill), sx * (w / 2 - 0.4), top + 0.25, sz * (d / 2 - 0.4)));
    out.add(mesh(boxes([[w - 1.4, 0.004, 0.05, 0, top + 0.004, d / 2 - 0.9], [w - 1.4, 0.004, 0.05, 0, top + 0.004, d / 2 - 1.3]]), plain(p, ctx, "#e8c33a")));
  }
}

export const bay: EnclosureShape = {
  category: "enclosure",
  build(p, ctx) {
    const [w, h, d] = ctx.size;
    const floor = -h / 2;
    const t = BAY.thickness;
    const color = str(p, "color", "#888888");
    const tape = BAY.tape;
    // The painted floor, the area's colour darkened so parts stand out on it, and a tape line round it.
    const paint = mixHex(color, ctx.theme.dark ? "#111419" : "#e8ebef", ctx.theme.dark ? 0.6 : 0.55);
    const out = group(mesh(boxes([[w - 0.02, t, d - 0.02, 0, floor + t / 2, 0]]), plain(p, ctx, paint)));
    out.add(mesh(boxes(ring(w - 0.04, d - 0.04, tape, 0.006, floor + t + 0.003)), plain(p, ctx, mixHex(color, "#ffffff", 0.25), 0.25)));
    // Hatched corners in safety yellow, where a forklift would turn.
    const c = Math.min(0.35, Math.min(w, d) * 0.12);
    const corners: Box[] = [];
    for (const [sx, sz] of [[-1, 1], [1, 1], [1, -1]] as const) {
      corners.push([c, 0.006, tape, (sx * (w - c)) / 2 - sx * 0.02, floor + t + 0.004, (sz * (d - tape)) / 2 - sz * 0.02]);
      corners.push([tape, 0.006, c, (sx * (w - tape)) / 2 - sx * 0.02, floor + t + 0.004, (sz * (d - c)) / 2 - sz * 0.02]);
    }
    out.add(mesh(boxes(corners), plain(p, ctx, SAFETY)));
    if (flag(p, "partitions")) {
      const tall = 0.28;
      const mesh2: Box[] = [
        [w, tall, 0.03, 0, floor + t + tall / 2, -d / 2 + 0.015],
        [0.03, tall, d, -w / 2 + 0.015, floor + t + tall / 2, 0],
      ];
      out.add(mesh(boxes(mesh2), ctx.finish("solid", mixHex(color, "#ffffff", 0.4), num(p, "opacity", 1) * 0.45), true));
    }
    return out;
  },
};
