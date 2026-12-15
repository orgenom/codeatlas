// What the factory's shapes share: its materials and a few measures.
//
// The parts are made of many small boxes merged into one mesh per material
// (circuit/kit.ts `boxes`), so a machine with a hopper, a chute, a panel and a
// stack light is three or four draws, and machines of one look batch together.
import * as THREE from "three";
import { boxes, mesh, type Box } from "../circuit/kit";
import type { Finish } from "../shapes/surfaces";
import { num, str, type BuildContext, type Params } from "../shapes/types";
import { mixHex } from "../style/themes";

export { boxes, mesh, type Box };

/** Painted steel: what machines are made of when colour is kept for what matters (`safety`). */
export const STEEL = "#7f8a97";
export const STEEL_DARK = "#3a414b";
/** The yellow of safety paint: bumpers, guard rails, the edge of a dock. */
export const SAFETY = "#e8b931";
export const CONCRETE = "#3b4048";
export const CONCRETE_LIGHT = "#b9bec6";
export const ASPHALT = "#1b1f25";
/** A stack light's three lamps, top to bottom. */
export const LAMPS = { good: "#3fd07f", warn: "#ffc23a", bad: "#ff5d5d" };

/** The size a factory part was given by the skin. */
export const sized = (p: Params, w = 1, h = 1, d = 1): [number, number, number] => [num(p, "w", w), num(p, "h", h), num(p, "d", d)];

/** The finish of the part's own colour: what the atlas asked for. */
export function own(p: Params, ctx: BuildContext, color = str(p, "color", "#888888"), lift = 0): Finish {
  // Glass is how the core shapes draw documents; a cabinet or a bin is solid. Ghosts (hologram, wireframe) stay ghosts.
  const surface = str(p, "surface", "solid");
  return ctx.finish(surface === "glass" ? "solid" : surface, color, num(p, "opacity", 1), Math.max(lift, num(p, "emphasis", 0)));
}

/** A fixed material that still fades with its owner. */
export function plain(p: Params, ctx: BuildContext, color: string, glow = 0): Finish {
  return ctx.finish(color === STEEL || color === STEEL_DARK ? "metal" : "solid", color, num(p, "opacity", 1), glow);
}

/** The body colour: steel tinted towards the part's colour (`safety`), or the colour itself. */
export function bodyOf(p: Params, ctx: BuildContext): string {
  const color = str(p, "color", "#888888");
  const surface = str(p, "surface", "solid");
  if (surface === "hologram" || surface === "wireframe") return color;
  if (p.safety === true) return mixHex(STEEL, color, 0.3);
  return mixHex(color, ctx.theme.dark ? "#0c0f14" : "#ffffff", 0.12);
}

/** The lamp a 0..1 gauge lights: green when high, amber, red when low. Null when no gauge is bound. */
export function lampOf(p: Params): string | null {
  const fill = num(p, "fill", 1);
  if (fill >= 1) return null;
  return fill > 0.7 ? LAMPS.good : fill > 0.4 ? LAMPS.warn : LAMPS.bad;
}

/** Four bars round a w by d rectangle, centred at height y. */
export function ring(w: number, d: number, bar: number, height: number, y: number, x = 0, z = 0): Box[] {
  return [
    [w, height, bar, x, y, z - d / 2 + bar / 2],
    [w, height, bar, x, y, z + d / 2 - bar / 2],
    [bar, height, Math.max(0.01, d - bar * 2), x - w / 2 + bar / 2, y, z],
    [bar, height, Math.max(0.01, d - bar * 2), x + w / 2 - bar / 2, y, z],
  ];
}

/** A prism with a right-angled triangle for its end, lying along z: the tooth of a sawtooth roof. Rise on the -x side. */
export function tooth(w: number, h: number, d: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2, 0);
  shape.lineTo(w / 2, 0);
  shape.lineTo(-w / 2, h);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
  geometry.translate(0, 0, -d / 2);
  return geometry;
}

export const clampInt = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));
