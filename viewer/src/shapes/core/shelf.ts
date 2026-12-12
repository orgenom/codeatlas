// One table of stored records: a tray whose top is ruled into columns, one
// stripe per column. Thickness is the row count (bind `height`), so a table
// reads as a table from above and its weight from the side.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { at, group, halo, nodeFinish, part } from "../kit";
import { num, str, type NodeShape } from "../types";
import { mixHex } from "../../style/themes";

/** Depth of the tray next to its width. */
const ASPECT = 0.64;
/** How far the column stripes stand above the tray. */
const RULE = 0.02;

export const shelf: NodeShape = {
  category: "node",
  bounds: (p) => {
    const r = num(p, "radius", 0.7);
    return [r * 2, num(p, "height", 0.35) + RULE, r * 2 * ASPECT];
  },
  build(p, ctx) {
    const r = num(p, "radius", 0.7);
    const h = num(p, "height", 0.35);
    const w = r * 2;
    const d = w * ASPECT;
    const columns = Math.max(1, Math.round(num(p, "columns", 4)));
    const finish = nodeFinish(p, ctx);
    const body = new RoundedBoxGeometry(w, h, d, 2, Math.min(0.04, h * 0.2));
    const y = -RULE / 2; // The tray sits low so the stripes fit inside the bounds.
    const out = group(at(part(body, finish, false), 0, y, 0), at(halo(body, p) ?? new THREE.Group(), 0, y, 0));
    // The stripes are lighter than the tray, so they show on every colour.
    const ruling = ctx.finish("solid", mixHex(str(p, "color", "#888888"), ctx.theme.tokens.ink ?? "#ffffff", 0.35), num(p, "opacity", 1));
    const inner = w - Math.min(0.16, w * 0.1);
    const pitch = inner / columns;
    const stripe = new THREE.BoxGeometry(pitch * 0.72, RULE, d * 0.78);
    for (let i = 0; i < columns; i++) {
      out.add(at(part(stripe, ruling, false), -inner / 2 + pitch * (i + 0.5), y + h / 2 + RULE / 2, 0));
    }
    return out;
  },
};
