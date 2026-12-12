// A small leaf: one symbol. Its form says what kind of symbol it is, so an
// opened file reads as a mix of functions, classes and types at a glance:
//
//   function  a round gem       class  a rounded cube
//   type      a diamond         value  a flat coin (a constant or field)
//
// Public symbols glow; private ones stay matte. Size is the symbol's size.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { group, halo, part } from "../kit";
import { flag, num, str, type NodeShape, type Params } from "../types";

/** How tall each form is, as a share of `size`. Bounds and build both use it. */
const TALL: Record<string, number> = { function: 0.9, class: 0.8, type: 1, value: 0.3 };

const form = (p: Params): string => {
  const symbol = str(p, "symbol", "function");
  return symbol in TALL ? symbol : "function";
};

function geometry(symbol: string, s: number): THREE.BufferGeometry {
  switch (symbol) {
    case "class":
      return new RoundedBoxGeometry(s * 0.8, s * 0.8, s * 0.8, 2, s * 0.12);
    case "type":
      return new THREE.OctahedronGeometry(s * 0.5, 0);
    case "value":
      return new THREE.CylinderGeometry(s / 2, s / 2, s * 0.3, 24);
    default:
      return new THREE.IcosahedronGeometry(s * 0.45, 3);
  }
}

export const pebble: NodeShape = {
  category: "node",
  bounds: (p) => {
    const s = num(p, "size", 0.4);
    return [s, s * TALL[form(p)]!, s];
  },
  build(p, ctx) {
    const s = num(p, "size", 0.4);
    const symbol = form(p);
    const finish = ctx.finish(
      str(p, "surface", "solid"),
      str(p, "color", "#888888"),
      num(p, "opacity", 1),
      // Public symbols carry a glow of their own, on top of any emphasis.
      Math.max(num(p, "emphasis", 0), flag(p, "public") ? 0.45 : 0),
    );
    const g = geometry(symbol, s);
    // A round gem has no edges worth outlining.
    return group(part(g, finish, symbol !== "function"), halo(g, p));
  },
};
