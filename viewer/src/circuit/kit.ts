// What the circuit shapes share: the metals and plastics of a board, and a
// way to make many small boxes (legs, pins, fins) as one mesh.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { mixHex } from "../style/themes";
import type { Finish } from "../shapes/surfaces";
import { num, str, type BuildContext, type Params } from "../shapes/types";

export const GOLD = "#e3b341";
export const TIN = "#c3cad6";
export const PACKAGE = "#0f1115";
export const FR4 = "#b89a5e";
export const COPPER = "#c87533";

export type Box = [w: number, h: number, d: number, x: number, y: number, z: number];

/** Many boxes as one geometry, so a chip's forty legs cost one draw. */
export function boxes(list: Box[]): THREE.BufferGeometry {
  if (!list.length) return new THREE.BufferGeometry();
  const parts = list.map(([w, h, d, x, y, z]) => new THREE.BoxGeometry(w, h, d).translate(x, y, z));
  const merged = mergeGeometries(parts, false)!;
  for (const part of parts) part.dispose();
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
  return ctx.finish("solid", color, num(p, "opacity", 1));
}

/** The dark moulded body of a package, tinted by the component's colour so colour still reads from the side. */
export function bodyColor(p: Params, amount = 0.72): string {
  const surface = str(p, "surface", "solid");
  const color = str(p, "color", "#888888");
  // See-through surfaces keep their own colour: darkened they would vanish.
  return surface === "hologram" || surface === "wireframe" ? color : mixHex(color, PACKAGE, amount);
}

export function mesh(geometry: THREE.BufferGeometry, finish: Finish, outline = false): THREE.Mesh {
  const m = new THREE.Mesh(geometry, finish.fill);
  if (outline && finish.edge) m.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 28), finish.edge));
  return m;
}
