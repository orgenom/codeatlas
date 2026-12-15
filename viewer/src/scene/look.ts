// How the map is lit, shaded and finished, in one place.
//
// Each knob is a row on the "sharpen the visuals" tuner page (round 21). The
// first value of each is how the map was drawn before that round (`TODAY`), so
// the page can show today beside every option and the scene draws exactly as
// it did while a knob holds its today value. `SUGGESTED` is the set the page
// proposes; `PICKED` is what Chris chooses, which the map draws with.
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
   * The page around the map (bar, menus, name pins, panel). `today`. `glass`: frosted, see-through surfaces with
   * hairline borders, one corner radius and one shadow everywhere, quieter names.
   */
  ui: "today" as "today" | "glass",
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
  ui: "glass",
};

/** What Chris picked on the tuner page. Until he picks, the map draws as it did. */
export const PICKED: Look = { ...TODAY };

/** The knobs everything reads: the picks, until a tuner or a test changes them in place. */
export const LOOK: Look = { ...PICKED };
knobs.register("look", LOOK as unknown as Record<string, unknown>);

/** True when every knob that needs passes after the scene is drawn is at today's value: then the scene is drawn straight to the screen. */
export function plainDraw(look: Look = LOOK): boolean {
  return look.ao === "off" && look.edges !== "outline" && look.glow === "off" && look.aa !== "fast";
}
