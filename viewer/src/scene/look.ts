// How the map is shaded and finished, in one place: what costs a pass over the screen, or a shadow, per frame.
//
// The light (a studio rig), the tone curve, matte parts and real metal are the same for everyone and stand where they
// are made (scene/finishing.ts, shapes/surfaces.ts). What differs is what a computer can afford: `FULL` is the look,
// `lite` the same look without a graphics card, `BY_LAYOUT` where a layout differs.
//
// `LOOK` is the live object everything reads. A plugin, a tuner or a test changes it in place (through the `knobs`
// registry, "look"), then calls `debug().restyle()`; the layout is never redone, so the camera stays put.
import { knobs } from "../knobs";

export interface Look {
  /**
   * `sun`: the key light casts, slanted, so tall parts throw a shadow across what is beside them; worked out when
   * the map changes, never while the camera moves. `contact`: no shadow map, one soft dark blob under each part (one
   * draw call for all of them).
   */
  shadow: "contact" | "sun";
  /** Ambient occlusion: corners, gaps between parts and the feet of walls darken the way they do in real light. Read from the depth the frame already has. */
  ao: "off" | "on";
  /** `outline`: one even ink outline around shapes, drawn from depth. `ink`: a dark 1 px line on every box's edges, which needs no pass. */
  edges: "ink" | "outline";
  /** What is lit to be seen (LEDs, gauges, comets, the selection, health colours) glows softly into the dark around it. */
  glow: "off" | "lights";
  /** `super`: drawn at 1.5x the screen's pixels and shrunk, so thin traces, pins and print stay crisp. `msaa`: 4x edge smoothing at the screen's own resolution. */
  aa: "msaa" | "super";
}

/** The look with a graphics card. */
export const FULL: Look = { shadow: "sun", ao: "on", edges: "outline", glow: "lights", aa: "super" };

/** Where a layout's look differs from `FULL`: nowhere. */
export const BY_LAYOUT: Record<string, Partial<Look>> = {};

/**
 * The look without a graphics card. Software drawing (a browser with graphics acceleration off) is many times
 * slower per pixel, so what costs a screen pass or a shadow lookup per pixel steps down to its cheap cousin.
 */
export function lite(look: Look): Look {
  return { ...look, ao: "off", glow: "off", shadow: "contact", aa: "msaa", edges: "ink" };
}

/** The look a layout draws with. */
export function lookFor(layout: string, software: boolean): Look {
  const look = { ...FULL, ...(BY_LAYOUT[layout] ?? {}) };
  return software ? lite(look) : look;
}

/** The look everything reads: the layout's on screen, until a tuner or a test sets it by hand. */
export const LOOK: Look = { ...FULL };
knobs.register("look", LOOK as unknown as Record<string, unknown>);

let byHand = false;
/** A tuner page or a test set the knobs itself: layout changes leave them alone from now on. */
export function lookByHand(): void {
  byHand = true;
}

/** Put the layout's look in the knobs. True when anything changed (the scene must restyle). */
export function useLayoutLook(layout: string, software: boolean): boolean {
  if (byHand) return false;
  const next = lookFor(layout, software);
  const live = LOOK as unknown as Record<string, string>;
  const changed = Object.entries(next).some(([k, v]) => live[k] !== v);
  Object.assign(LOOK, next);
  return changed;
}

/** True when the look needs no pass after the scene is drawn: then the scene is drawn straight to the screen. */
export function plainDraw(look: Look = LOOK): boolean {
  return look.ao === "off" && look.edges !== "outline" && look.glow === "off";
}
