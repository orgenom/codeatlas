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
import { flag, num, str, type EnclosureShape } from "../shapes/types";
import { mixHex } from "../style/themes";
import { ASPHALT, boxes, CONCRETE, CONCRETE_LIGHT, mesh, plain, ring, SAFETY, type Box } from "./kit";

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
    return out;
  },
};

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
