// A place where state lives: a database, cache, bucket or queue.
//
// Each schema (`bands`) is a stack of platters, one platter per table
// (`tables`, counted by the viewer from the store's children when the atlas
// does not say; they are shared out evenly between schemas). `arrange`:
//
//   column  one column, the schemas one above the other with a ring between
//   row     the schemas side by side, lined up like the tables when opened
//
// With `monitored` on, `fill` (0 to 1) is how full the store is: a glass tank
// with a level, round the column or standing at the end of the row. The level
// turns from good to bad as the store fills.
import * as THREE from "three";
import { at, group, halo, nodeFinish, part } from "../kit";
import { flag, num, str, type BuildContext, type NodeShape, type Params } from "../types";
import type { Finish } from "../surfaces";
import { mixHex } from "../../style/themes";

const MAX_TABLES = 60;

/** Tables per schema: shared out evenly, the first schemas taking the remainder. */
export function stacks(p: Params): number[] {
  const schemas = Math.max(1, Math.round(num(p, "bands", 1)));
  const tables = Math.max(schemas, Math.min(MAX_TABLES, Math.round(num(p, "tables", schemas))));
  return Array.from({ length: schemas }, (_, i) => Math.floor(tables / schemas) + (i < tables % schemas ? 1 : 0));
}

function levelColor(p: Params, ctx: BuildContext): string {
  const full = Math.min(1, Math.max(0, num(p, "fill", 0)));
  const t = ctx.theme.tokens;
  return full > 0.85 ? (t.bad ?? "#ff6b6b") : full > 0.6 ? (t.warn ?? "#ffc857") : (t.good ?? "#4fd18b");
}

/** A glass tank of radius r and height h standing on y0, with its level. */
export function tank(p: Params, ctx: BuildContext, r: number, h: number, y0: number): THREE.Object3D {
  const color = str(p, "color", "#888888");
  const fill = Math.min(1, Math.max(0, num(p, "fill", 0)));
  const level = levelColor(p, ctx);
  const shell = ctx.finish("solid", color, 0.08);
  const contents = ctx.finish("solid", level, 0.35, 0.6);
  const ring = new THREE.TorusGeometry(r * 1.005, Math.max(0.012, r * 0.04), 8, 48);
  ring.rotateX(Math.PI / 2);
  return group(
    at(part(new THREE.CylinderGeometry(r, r, h, 40, 1, true), shell), 0, y0 + h / 2, 0),
    fill > 0 ? at(part(new THREE.CylinderGeometry(r * 0.97, r * 0.97, h * fill, 40), contents, false), 0, y0 + (h * fill) / 2, 0) : null,
    at(part(ring, ctx.finish("solid", level, 1, 1), false), 0, y0 + h * fill, 0),
  );
}

export const drum: NodeShape = {
  category: "node",
  bounds: (p) => {
    const r = num(p, "radius", 1);
    const h = num(p, "height", 1);
    if (str(p, "arrange", "column") === "row") {
      const n = stacks(p).length + (flag(p, "monitored") ? 1 : 0);
      return [n * r * 0.9 + r * 0.2, h, r];
    }
    return [r * 2, h, r * 2];
  },
  build(p, ctx) {
    const r = num(p, "radius", 1);
    const h = num(p, "height", 1);
    const color = str(p, "color", "#888888");
    const finish = nodeFinish(p, ctx);
    // Every other schema is a shade lighter, so neighbouring stacks part visibly.
    const alt: Finish = ctx.finish(str(p, "surface", "solid"), mixHex(color, ctx.theme.tokens.ink ?? "#ffffff", 0.12), num(p, "opacity", 1));
    const counts = stacks(p);
    const monitored = flag(p, "monitored");
    const base = -h / 2;
    const out = group();

    if (str(p, "arrange", "column") === "row") {
      const pr = r * 0.4;
      const pitch = r * 0.9;
      const slots = counts.length + (monitored ? 1 : 0);
      const x0 = -((slots - 1) * pitch) / 2;
      const tallest = Math.max(...counts);
      const plinth = Math.min(0.08, h * 0.08);
      // Platters are sized so the tallest stack fills the height.
      const unit = (h - plinth) / tallest;
      const platter = new THREE.CylinderGeometry(pr, pr, unit * 0.75, 32);
      out.add(at(part(new THREE.BoxGeometry(slots * pitch, plinth, r * 0.95), ctx.finish("solid", mixHex(color, ctx.theme.tokens.ink ?? "#ffffff", 0.2), num(p, "opacity", 1))), 0, base + plinth / 2, 0));
      counts.forEach((n, i) => {
        for (let j = 0; j < n; j++) out.add(at(part(platter, i % 2 ? alt : finish), x0 + i * pitch, base + plinth + unit * (j + 0.375), 0));
      });
      if (monitored) out.add(at(tank(p, ctx, pr * 0.6, h - plinth, base + plinth), x0 + counts.length * pitch, 0, 0));
      return out;
    }

    // Column: schemas one above the other, a ring between each.
    const total = counts.reduce((a, b) => a + b, 0);
    const between = counts.length - 1;
    const unit = h / (total + between * 0.6);
    const inner = monitored ? r * 0.82 : r;
    const platter = new THREE.CylinderGeometry(inner, inner, unit * 0.78, 40);
    const ring = new THREE.TorusGeometry(inner * 1.02, Math.min(0.03, unit * 0.15), 8, 48);
    ring.rotateX(Math.PI / 2);
    const marker = ctx.finish("solid", mixHex(color, ctx.theme.tokens.ink ?? "#ffffff", 0.45), num(p, "opacity", 1));
    let y = base;
    counts.forEach((n, i) => {
      if (i) {
        out.add(at(part(ring, marker, false), 0, y + unit * 0.3, 0));
        y += unit * 0.6;
      }
      for (let j = 0; j < n; j++) {
        out.add(at(part(platter, i % 2 ? alt : finish), 0, y + unit * 0.5, 0));
        y += unit;
      }
    });
    const glow = halo(new THREE.CylinderGeometry(r, r, h, 40), p);
    if (glow) out.add(glow);
    if (monitored) out.add(tank(p, ctx, r, h, base));
    return out;
  },
};
