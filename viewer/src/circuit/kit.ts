// What the circuit shapes share: the metals and plastics of a board, and a
// way to make many small boxes (legs, pins, fins) as one mesh.
import * as THREE from "three";
import { mixHex } from "../style/themes";
import type { Finish } from "../shapes/surfaces";
import { num, str, type BuildContext, type Params } from "../shapes/types";

export const GOLD = "#e3b341";
export const TIN = "#c3cad6";
export const PACKAGE = "#0f1115";
export const FR4 = "#b89a5e";
export const COPPER = "#c87533";

export type Box = [w: number, h: number, d: number, x: number, y: number, z: number];

/** One box as three.js lays it out (24 corners, 12 triangles), a unit on each side: every box is this one, sized and moved. */
const UNIT = (() => {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const unit = {
    position: Float32Array.from(box.getAttribute("position").array),
    normal: Float32Array.from(box.getAttribute("normal").array),
    uv: Float32Array.from(box.getAttribute("uv").array),
    index: Uint16Array.from(box.getIndex()!.array),
  };
  box.dispose();
  return unit;
})();
const CORNERS = UNIT.position.length / 3;

/**
 * Many boxes as one geometry, so a chip's forty legs cost one draw.
 *
 * The corners are written straight into one set of arrays. Making a geometry for
 * each box and merging them gives the same numbers, and was the largest single
 * cost of opening a level (9 of 12 ms of building on the demo map, in the click).
 */
export function boxes(list: Box[]): THREE.BufferGeometry {
  const merged = new THREE.BufferGeometry();
  if (!list.length) return merged;
  const count = list.length;
  const position = new Float32Array(count * CORNERS * 3);
  const normal = new Float32Array(count * CORNERS * 3);
  const uv = new Float32Array(count * CORNERS * 2);
  const stitches = UNIT.index.length;
  const index = count * CORNERS > 65535 ? new Uint32Array(count * stitches) : new Uint16Array(count * stitches);
  for (let b = 0; b < count; b++) {
    const [w, h, d, x, y, z] = list[b]!;
    const at = b * CORNERS * 3;
    for (let i = 0; i < CORNERS * 3; i += 3) {
      // Rounded to the stored precision before it is moved, as sizing a geometry and then moving it does.
      position[at + i] = Math.fround(UNIT.position[i]! * w) + x;
      position[at + i + 1] = Math.fround(UNIT.position[i + 1]! * h) + y;
      position[at + i + 2] = Math.fround(UNIT.position[i + 2]! * d) + z;
    }
    normal.set(UNIT.normal, at);
    uv.set(UNIT.uv, b * CORNERS * 2);
    const first = b * CORNERS;
    for (let i = 0; i < stitches; i++) index[b * stitches + i] = UNIT.index[i]! + first;
  }
  merged.setAttribute("position", new THREE.BufferAttribute(position, 3));
  merged.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
  merged.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  merged.setIndex(new THREE.BufferAttribute(index, 1));
  // What it is made of, so the scene can draw a short list as shared boxes (scene/instances.ts).
  merged.userData.boxes = list;
  return merged;
}

/** The finish for the coloured part of a component: the one the atlas asked for. */
export function colored(p: Params, ctx: BuildContext, color = str(p, "color", "#888888")): Finish {
  return ctx.finish(str(p, "surface", "solid"), color, num(p, "opacity", 1), num(p, "emphasis", 0));
}

/** The finish for a part that is the same on every component, such as a gold leg. It still fades with its owner. */
export function plain(p: Params, ctx: BuildContext, color: string): Finish {
  return ctx.finish(color === GOLD || color === TIN || color === COPPER ? "metal" : "solid", color, num(p, "opacity", 1));
}

/**
 * The dark moulded body of a package, tinted by the component's colour so colour still reads from the side.
 * Under a lens (`lens` param, view/facets.ts) the colour is the reading, so the body is darkened a third as much.
 */
export function bodyColor(p: Params, amount = 0.72): string {
  const surface = str(p, "surface", "solid");
  const color = str(p, "color", "#888888");
  if (num(p, "lens", 0)) amount /= 3;
  // See-through surfaces keep their own colour: darkened they would vanish.
  return surface === "hologram" || surface === "wireframe" ? color : mixHex(color, PACKAGE, amount);
}

export function mesh(geometry: THREE.BufferGeometry, finish: Finish, outline = false): THREE.Mesh {
  const m = new THREE.Mesh(geometry, finish.fill);
  if (outline && finish.edge) m.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 28), finish.edge));
  return m;
}
