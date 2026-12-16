// How the map is lit, shaded and finished, in one place.
//
// Each knob is a row on the "sharpen the visuals" tuner page (round 21). The
// first value of each is how the map was drawn before that round (`TODAY`), so
// the page can show today beside every option and the scene draws exactly as
// it did while a knob holds its today value. `SUGGESTED` is the set the page
// proposes; `PICKED` is what was chosen, which the map draws with (`PICKED_BY_LAYOUT`
// where a layout differs, `lite` without a graphics card).
//
// `LOOK` is the live object everything reads: the scene's lights, renderer and
// passes (scene/finishing.ts), and the surfaces every shape is made of
// (shapes/surfaces.ts). A tuner (or a test) changes it in place, then calls
// `debug().restyle()`; the layout is never redone, so the camera stays put.
import { knobs } from "../knobs";

export const TODAY = {
  /**
   * The light. `today`: a sky light and one sun from the front left. `studio`: a key, a fill and a rim light,
   * so every box shows three different faces. `room`: a soft room around the map lights it and is mirrored in
   * glossy and metal parts, with the key light kept for direction.
   */
  light: "today" as "today" | "studio" | "room",
  /**
   * How light turns into screen colour. `none` (today): clipped, bright faces go flat. `neutral`: rolls off
   * highlights and keeps every hue as it is (made for product colours). `filmic`: richer contrast, warmer
   * shadows, bright colours shift a little. `agx`: the softest roll-off, colours a little paler.
   */
  tone: "none" as "none" | "neutral" | "filmic" | "agx",
  /** Bodies of parts. `today`: one slightly glossy plastic that glows a little in its own colour. `satin`: less self-glow so faces shade, a little sheen. `matte`: chalky, no sheen, like a model. */
  finish: "today" as "today" | "satin" | "matte",
  /** Gold legs and pads, copper traces, tin. `flat`: painted in metal colours (today). `metal`: real metal that mirrors the room and catches highlights. */
  metal: "flat" as "flat" | "metal",
  /**
   * Shadows. `none` (today). `soft`: a light from almost straight above, blurred, so every part sits on the
   * board with a soft dark edge around its foot. `sun`: the key light casts, slanted, so tall parts throw a
   * shadow across what is beside them. Both are worked out when the map changes, never while the camera moves.
   * `contact`: no shadow map, one soft dark blob under each part (one draw call for all of them), so parts sit on
   * the board; the cheapest grounding.
   */
  shadow: "none" as "none" | "contact" | "soft" | "sun",
  /** Ambient occlusion: `off` (today), or `on`: corners, gaps between parts and the feet of walls darken the way they do in real light. Read from the depth the frame already has. */
  ao: "off" as "off" | "on",
  /**
   * Edges. `today`: every box has a 1 px light line on its edges. `ink`: the same lines, dark and firmer, like a
   * technical drawing. `outline`: no box lines; one even ink outline around shapes, drawn from depth. `none`.
   */
  edges: "today" as "today" | "ink" | "outline" | "none",
  /** Glow. `off` (today). `lights`: what is lit to be seen (LEDs, gauges, comets, the selection, health colours) glows softly into the dark around it. Nothing else does. */
  glow: "off" as "off" | "lights",
  /**
   * Sharpness. `msaa` (today): 4x edge smoothing at the screen's own resolution. `super`: drawn at 1.5x the
   * screen's pixels and shrunk, so thin traces, pins and print stay crisp. `fast`: one smoothing pass over the
   * picture, cheapest, softer.
   */
  aa: "msaa" as "msaa" | "super" | "fast",
  /**
   * Behind the map. `today`: one flat colour, far things fade into it. `vignette`: lighter behind the middle of
   * the map, darker at the corners, so the eye lands on the map. `bench`: the vignette, and a large dark mat under
   * the map that takes its shadow, as if it lay on a workbench.
   */
  backdrop: "today" as "today" | "vignette" | "bench",
  /**
   * The page around the map (bar, menus, name pins, panel). `today`: solid surfaces. `glass`: frosted, see-through
   * surfaces with hairline borders, one corner radius and one shadow everywhere, quieter names. `frosted`: as
   * glass, but the surfaces 95% opaque over the blur, so a panel's text keeps its contrast over any part of the
   * map (round 22 research, report 15 E2). `tinted`: solid, washed with the accent, an accent hairline. `outline`:
   * the page's own dark, a bright hairline, square corners and no shadow, like a drawing. `slate`: raised, lighter
   * slabs with a soft top light and deep shadow. `ink`: the highest contrast, pure background and a 2 px rule.
   * A reader's system asking for less transparency gets solid surfaces.
   */
  ui: "today" as "today" | "glass" | "frosted" | "tinted" | "outline" | "slate" | "ink",
};

export type Look = typeof TODAY;

/** What the tuner page proposes. */
export const SUGGESTED: Look = {
  light: "room",
  tone: "neutral",
  finish: "satin",
  metal: "metal",
  shadow: "contact",
  ao: "on",
  edges: "ink",
  glow: "lights",
  aa: "super",
  backdrop: "vignette",
  ui: "frosted",
};

/** What was picked on the combined tuner page (2026-12-15), for every layout. */
export const PICKED: Look = {
  light: "studio",
  tone: "neutral",
  finish: "matte",
  metal: "metal",
  shadow: "sun",
  ao: "on",
  edges: "outline",
  glow: "lights",
  aa: "super",
  backdrop: "vignette",
  ui: "frosted",
};

/** Where a layout's picks differ from `PICKED`. None today: circuit takes the outline as well. */
export const PICKED_BY_LAYOUT: Record<string, Partial<Look>> = {};

/**
 * The look without a graphics card. Software drawing (a browser with graphics acceleration off) is many times
 * slower per pixel, so what costs a screen pass or a shadow lookup per pixel steps down to its cheap cousin:
 * contact shading and glow off, the shadow map becomes contact shadows, sharp smoothing becomes today's, the
 * depth outline becomes ink lines. Light, colour, finish, metal, backdrop and panels stay as picked.
 */
export function lite(look: Look): Look {
  return {
    ...look,
    ao: "off",
    glow: "off",
    shadow: look.shadow === "soft" || look.shadow === "sun" ? "contact" : look.shadow,
    aa: look.aa === "super" ? "msaa" : look.aa,
    edges: look.edges === "outline" ? "ink" : look.edges,
  };
}

/** The look a layout draws with. */
export function lookFor(layout: string, software: boolean): Look {
  const look = { ...PICKED, ...(PICKED_BY_LAYOUT[layout] ?? {}) };
  return software ? lite(look) : look;
}

/** The knobs everything reads: the picks for the layout on screen, until a tuner or a test sets them by hand. */
export const LOOK: Look = { ...PICKED };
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

/** True when every knob that needs passes after the scene is drawn is at today's value: then the scene is drawn straight to the screen. */
export function plainDraw(look: Look = LOOK): boolean {
  return look.ao === "off" && look.edges !== "outline" && look.glow === "off" && look.aa !== "fast";
}
