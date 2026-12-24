// The public extension API. A plugin is an ES module with one function:
//
//   export function register(viewer) {
//     viewer.shapes.register("neon:spire", { category: "node", bounds, build });
//   }
//
// Plugins are named when the viewer is launched (`codeatlas view --plugin`, or
// plugins.json next to index.html). An atlas can never cause one to load:
// atlases are data, often written by a model, and are not trusted to run code.
//
// Every registry here is the one the core itself registers into, so a plugin
// adds a part exactly the way the core does.
//
// API versions. Version 1 had the shape, surface, animation, scale, layout,
// router, camera, theme, panel-section and setting registries. Version 2 adds
// skins, layers, facets, describers, clocks, look feeds, Find answers, bar trays,
// part designs, the pieces of an opened part (`xray`), `extendCard` and the `view`
// helpers, and lets a layer draw beside the scene (`mount`). Nothing was removed,
// so a version 1 plugin works unchanged. A plugin may export `apiVersion`, the
// version it was written for; a viewer older than that refuses it by name
// instead of failing halfway through `register`.
import * as THREE from "three";
import { arrangements, strategies } from "./layout/types";
import { cloud, grid, ring, row, rows, stack } from "./layout/arrangements";
import { runLayout } from "./layout/engine";
import { line } from "./layout/line";
import { routers } from "./layout/routing";
import { cameras } from "./scene/cameras";
import { animations, shapes, surfaces } from "./shapes";
import { designs } from "./shapes/designs";
import * as kit from "./shapes/kit";
import { bowed, buildPath, straight } from "./shapes/connectorKit";
import { flag, num, str } from "./shapes/types";
import { scales } from "./style/scales";
import { skins } from "./style/skins";
import { knobs } from "./knobs";
import { themes } from "./style/themes";
import { clocks } from "./time/clock";
import { barTrays, findAnswers } from "./ui/answers";
import { describer, describers, extendCard } from "./ui/describe";
import { onEscape } from "./ui/escape";
import { cardFamilies, channelGlyphs } from "./ui/cardLook";
import { glanceFlags, glanceTiles } from "./ui/glance";
import { panelActions, panelPlaces, panelSections } from "./ui/panel";
import { BREAKOUT } from "./circuit/decap";
import { factoryDress } from "./factory/xray";
import { liftedCard } from "./xray/card";
import { xrayStyles } from "./xray/styles";
import { h } from "./ui/dom";
import { settings } from "./ui/settings";
import { facet, facets, format } from "./view/facets";
import { lookFeeds } from "./view/feeds";
import { health } from "./view/health";
import { layers } from "./view/layers";
import { presets } from "./view/presets";
import { nearestVisible } from "./view/visible";

export const API_VERSION = 2;

export const viewer = {
  apiVersion: API_VERSION,
  /** The viewer's own three.js, so a plugin does not bundle a second copy. */
  THREE,
  shapes,
  surfaces,
  animations,
  /**
   * Version 2. How a special part (an agent, a model, a queue...) and a part seen from afar (a chip,
   * a machine, racks...) are drawn, by part name. Replace one and every layout draws it your way, in
   * its own materials: `designs.register("agent", { accent: "#ff7ac6", draw(k) { k.pad(); ... } })`.
   */
  designs,
  scales,
  strategies,
  /** How links are routed through a layout. A strategy names one in `routing`. */
  routers,
  /** What the mouse and keys do. */
  cameras,
  themes,
  panelSections,
  /**
   * Version 2. Which tab of the details panel a section sits under, by section id: "top" (above
   * the tabs), "overview", "connections", "work" or "numbers". A section not listed goes on Overview.
   */
  panelPlaces,
  /** Version 2. Buttons in the panel's header (Open inside, Centre, Trace, Copy link, X-ray). */
  panelActions,
  /** Version 2. The four tiles under the panel's name: each source offers one tile; the lowest orders win. */
  glanceTiles,
  /** Version 2. One-line warnings under the tiles (hotspot, no owner, broken rule); each can jump to its section. */
  glanceFlags,
  /** Other ways to draw a thing pulled apart (X-ray), by layout name. The circuit takes a chip's lid off. */
  xrayStyles,
  /**
   * Version 2. What an opened part is made of, piece by piece, on each layout, and what draws the card from them:
   * `xrayStyles.register("factory", (ctx, id, floors) => xray.liftedCard(ctx, id, floors, { ...xray.factory, tie }))`.
   */
  xray: { liftedCard, circuit: BREAKOUT, factory: factoryDress },
  settings,
  /** Version 2. A layout's own way of drawing things: maps each look to one in its idiom. A strategy names one in `skin`. */
  skins,
  /** Version 2. What a layout and the app can be tuned by, by name (the factory's are in factory/knobs.ts). Change one, then call the debug `retune()` to redraw. */
  knobs,
  /** Version 2. Things drawn over the map (or beside it) that the reader switches on in the Show tray (Overlays). */
  layers,
  /** Version 2. Facts about an entity that Colour, Height, Base and the filter can use. */
  facets,
  /** Version 2. Named views in the Show tray: sets of what is hidden and shown, applied in one click. */
  presets,
  /** Version 2. What each kind of drawn part says on click (its card) and does on click, double click and right click. */
  describers,
  /** Version 2. The click card's colour edge and icon per kind of thing, and the little pictures of drawing channels ("Height"). */
  cardFamilies,
  channelGlyphs,
  /** Version 2. Kinds of time the map can be wound back through on the time strip (history, live). */
  clocks,
  /**
   * Version 2. Data that changes while the map is open sets the params of shapes already drawn
   * (live traffic fills a drum's tank). Runs after style rules, facets and the skin. Round what
   * you set: a shape is rebuilt whenever its params change.
   */
  lookFeeds,
  /**
   * Version 2. Text typed into Find that is not a name or a filter, such as a question
   * ("Where does a new icon go?"), answered above the names. The team module answers questions.
   */
  findAnswers,
  /** Version 2. A button in the bottom bar that opens a tray of its own, such as the role picker. */
  barTrays,
  /** Version 2. Add rows to a card a describer already shows, without replacing it. */
  extendCard,
  /**
   * Version 2. Let Esc close an overlay a plugin adds: `onEscape({ name, layer, el, isOpen, close })`.
   * Layer "popup", "tray" or "dock"; one press closes the topmost open one. Returns a function that takes it off.
   */
  onEscape,
  /** Version 2. Arrangements by name (how one container's children sit), for a strategy of your own to use or add to. */
  arrangements,
  /** Helpers the built-in shapes and layouts are made from. */
  kit: { ...kit, buildPath, straight, bowed, num, str, flag, h },
  layout: { runLayout, arrangements: { cloud, grid, line, ring, row, rows, stack } },
  /** Version 2. Questions layers, facets and describers ask of the atlas, the same ones the core asks. */
  view: { facet, format, health, nearestVisible, describer },
};

export type Viewer = typeof viewer;

// Types for a plugin written in TypeScript. They describe plain data: a JavaScript plugin needs none of them.
export type { PartDesign, Kit } from "./shapes/designs";
export type { Dress } from "./xray/card";
export type { DataRef, CoreRefType, CoreRefPart } from "./scene/dataref";
export type { Action, Card, Describer } from "./ui/describe";
export type { BarTray, FindAnswer } from "./ui/answers";
export type { Api } from "./ui/api";
export type { PanelSection, PanelTarget } from "./ui/panel";
export type { Setting } from "./ui/settings";
export type { Facet } from "./view/facets";
export type { LookFeed } from "./view/feeds";
export type { FrameExtra, Layer, LayerContext, LayerOutput } from "./view/layers";
export type { FrameMark } from "./view/marks";
export type { Skin } from "./style/skins";
export type { Clock, Span } from "./time/clock";
export type { Theme } from "./style/themes";
export type { EntityNode, GroupNode, World } from "./atlas/world";

interface PluginModule {
  register?: (v: Viewer) => void | Promise<void>;
  /** The API version the plugin was written for. Absent means 1. */
  apiVersion?: unknown;
}

export async function loadPlugins(urls: string[]): Promise<string[]> {
  const failures: string[] = [];
  for (const url of urls) {
    try {
      const module = (await import(/* @vite-ignore */ new URL(url, location.href).href)) as PluginModule;
      await registerPlugin(module);
    } catch (error) {
      failures.push(`Plugin ${url} was not loaded: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return failures;
}

/** Check a plugin module against this viewer and let it register. Throws with a reason a reader can act on. */
export async function registerPlugin(module: PluginModule): Promise<void> {
  if (typeof module.register !== "function") throw new Error("it does not export register(viewer)");
  const wants = module.apiVersion ?? 1;
  if (typeof wants !== "number" || !Number.isInteger(wants) || wants < 1) throw new Error(`its apiVersion (${String(wants)}) is not a whole number from 1`);
  if (wants > API_VERSION) throw new Error(`it needs plugin API version ${wants}, and this viewer has version ${API_VERSION}. Update codeatlas.`);
  await module.register(viewer);
}
