// Which design each part draws in, by the part's name.
//
// Two kinds of part have one: the special parts (agent, model, bot, queue, gateway, plugin, auth; designs/special.ts),
// drawn by it at every distance, and the families' own parts (chip, memory, machine...; designs/far.ts), which draw in
// it only as a far stand-in and as themselves up close. A design is drawn on a kit in the layout's own materials, so
// one design serves every layout, and a plugin changes a part everywhere by registering another under its name:
//
//   viewer.designs.register("queue", { accent: "#a78bfa", draw(k) { k.pad(); k.box(k.body, 0.4, 0.3, 0.4, 0, 0.08, 0); } });
import * as THREE from "three";
import { Registry } from "../../registry";
import { flag, type BuildContext, type NodeShape, type Params } from "../types";
import { fitted, kitFor, type Design, type Palette, type Size } from "./kit";

export interface PartDesign {
  /** The part's light colour: its lamps, screens and `glow()`. */
  accent: string;
  draw: Design;
  /** The part runs long (a rail, a main): draw it along x, and it is turned to fit one that runs the other way. */
  long?: boolean;
}

export const designs = new Registry<PartDesign>("design");

/** A part drawn in its design, inside `size`; null when none is registered under that name. */
export function drawDesign(name: string, p: Params, ctx: BuildContext, size: Size, palette: Palette): THREE.Group | null {
  const design = designs.get(name);
  if (!design) return null;
  const turn = design.long === true && size[2] > size[0];
  const kit = kitFor(design.accent, p, ctx, turn ? [size[2], size[1], size[0]] : size, palette);
  design.draw(kit);
  if (turn) {
    const turned = new THREE.Group();
    kit.out.rotation.y = Math.PI / 2;
    turned.add(kit.out);
    kit.out = turned;
  }
  return fitted(kit, size, p);
}

/** A special part: a size of its own, drawn in the design registered under its name. */
export function specialPart(name: string, size: Size, palette: Palette): NodeShape {
  return {
    category: "node",
    bounds: () => [...size],
    build: (p, ctx) => drawDesign(name, p, ctx, size, palette) ?? new THREE.Group(),
  };
}

/** A family's own part: its design when the scene asks for the far stand-in (`far`), itself otherwise. */
export function withFar(name: string, shape: NodeShape, palette: Palette): NodeShape {
  return {
    ...shape,
    bounds: (p) => shape.bounds(p),
    build: (p, ctx) => (flag(p, "far") ? drawDesign(name, p, ctx, shape.bounds(p), palette) : null) ?? shape.build.call(shape, p, ctx),
  };
}
