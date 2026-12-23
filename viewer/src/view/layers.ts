// Layers: optional things drawn over the map, each switched on and off by the
// reader. A layer is a registry entry, so a plugin adds one the same way the
// core does. A layer can contribute to a frame in three ways, all plain data:
//
//   extras  free-standing geometry: a rung, a pillar, an arc, a line of print (see FrameExtra)
//   marks   small boxes that ride on a station or a belt (see view/marks.ts)
//   edges   a recolour of belts that are drawn anyway
//
// Every extra and every mark carries a DataRef, so the rule that nothing drawn
// is inert holds for layers too. A layer drawn beside the scene (the matrix,
// the mini-map) has a `mount` instead.
import type { Scalar } from "../atlas/types";
import type { World } from "../atlas/world";
import type { Placement, Vec3 } from "../layout/types";
import { Registry } from "../registry";
import type { DataRef } from "../scene/dataref";
import type { EntityLook, Look } from "../style/looks";
import type { Api } from "../ui/api";
import type { FrameStart } from "./compose";
import type { Bundle } from "./edges";
import type { FrameMark } from "./marks";
import type { ViewState } from "./state";
import type { Visible } from "./visible";

export type FrameExtra =
  | {
      kind: "tube";
      key: string;
      ref: DataRef;
      /** Two points draw a straight bar. Three draw a curve through the middle one. */
      points: Vec3[];
      radius: number;
      color: string;
      opacity: number;
      dash?: boolean;
      /** An arrowhead at the last point: which way it runs (a sequence diagram's message). */
      arrow?: boolean;
    }
  | {
      kind: "box";
      key: string;
      ref: DataRef;
      center: Vec3;
      size: Vec3;
      color: string;
      opacity: number;
      /** A name pin over the box. Clicking it acts like clicking the box. */
      label?: string;
      /** Turned about the upright axis by this many radians: a trace's 45° run. */
      yaw?: number;
    }
  /** A flat round disc lying on a surface: a plated hole, a via, the glow round a lit LED. */
  | {
      kind: "disc";
      key: string;
      ref: DataRef;
      /** The middle of the disc, at the middle of its thickness. */
      center: Vec3;
      radius: number;
      height: number;
      color: string;
      opacity: number;
    }
  /** A flat band through four points (a cubic curve), `width` across, with `stripes` lighter lines along it: a flex cable. */
  | {
      kind: "ribbon";
      key: string;
      ref: DataRef;
      points: [Vec3, Vec3, Vec3, Vec3];
      width: number;
      color: string;
      stripes?: { count: number; color: string };
      opacity: number;
    }
  /** A part drawn as the map draws it (a node shape with its params), fitted into `size` with its foot on `center` less half the height. */
  | {
      kind: "part";
      key: string;
      ref: DataRef;
      shape: string;
      params: Record<string, Scalar>;
      center: Vec3;
      size: Vec3;
    }
  /** One line of text marked flat on a surface (scene/prints.ts). It names what `ref` is and takes no clicks itself. */
  | {
      kind: "print";
      key: string;
      ref: DataRef;
      /** Where the line starts (or its middle or end, by `align`), at the middle of its height, on the surface. */
      at: Vec3;
      text: string;
      /** Height of the line and the most room it may take, in scene units. A longer text is squeezed, then cut. */
      height: number;
      width: number;
      color: string;
      opacity: number;
      align?: "left" | "center" | "right";
      mono?: boolean;
      bold?: boolean;
      /** Read bottom to top (along -z), for a name down the side of something narrow. */
      turned?: boolean;
      /**
       * What the line is: the thing's own `name`, or a region's `title` (an area, lid, board, bay or building).
       * While either reads at the current view, the scene drops the thing's name pin; a title may grow for the far view.
       */
      names?: "name" | "title";
      /** The tallest a title may grow, in scene units: the room its region keeps clear for it. */
      room?: number;
      /** The name this is one line of: its lines are shown together or not at all. */
      lineOf?: string;
    }
  /** A small person standing on `feet`: someone who uses the system, not code. */
  | {
      kind: "figure";
      key: string;
      ref: DataRef;
      feet: Vec3;
      height: number;
      color: string;
      opacity: number;
      /** The disc it stands on, one segment per flow the story plays, in order. Lit ones have been played. */
      segments?: { ref: DataRef; lit: "done" | "now" | null }[];
    };

export interface LayerContext {
  world: World;
  state: ViewState;
  visible: Visible;
  placement: Placement;
  bundles: Bundle[];
  /** Stations and open containers as drawn, by id. */
  /** Where each thing stands. An enclosure carries its params as drawn (after the skin's fit, a board's cut). */
  boxes: Map<string, { center: Vec3; size: Vec3; glass: boolean; station: boolean; params?: Look["params"] }>;
  /** The focus, when there is one: what is solid. */
  solid: ReadonlySet<string> | null;
  /** Where reading starts, as the scene would mark it. A layer that draws one itself takes the marker over. */
  starts?: FrameStart[];
  tokens: Record<string, string>;
  /** Each entity's look as drawn this frame, after skins and look feeds. */
  lookOf?: (id: string) => EntityLook;
  /** Each entity's name as the scene shows it (a role lens may give plain words). */
  nameOf?: (id: string) => string;
}

export interface LayerOutput {
  extras?: FrameExtra[];
  marks?: FrameMark[];
  /** Belt colours to override, by bundle key. */
  edges?: Map<string, string>;
  /** Kinds of mark to leave out while the layer is on, because it draws the real thing they stand in for. */
  mutes?: string[];
}

export interface Layer {
  label: string;
  /** One line for the tooltip: what turning it on shows. */
  meaning: string;
  /** False hides the switch, when the atlas has nothing for this layer. */
  available(world: World): boolean;
  /** What the layer adds to each frame, as plain data. */
  compose?(ctx: LayerContext): LayerOutput;
  /**
   * A layer drawn beside the scene instead of in it, such as the matrix or the
   * mini-map. Called once per atlas; it shows itself while `state.show` has the
   * layer's name, and returns a function that removes it.
   */
  mount?(root: HTMLElement, api: Api): () => void;
}

export const layers = new Registry<Layer>("layer");

export function composeLayers(ctx: LayerContext): Required<LayerOutput> {
  const out: Required<LayerOutput> = { extras: [], marks: [], edges: new Map(), mutes: [] };
  for (const name of layers.names()) {
    const layer = layers.get(name)!;
    // Always-on layers register with a leading "+", and have no switch.
    if (!name.startsWith("+") && !ctx.state.show.has(name)) continue;
    // The reader can still switch an always-on layer off from the Show tray.
    if (ctx.state.hide.has(`layer:${name}`)) continue;
    if (!layer.compose || !layer.available(ctx.world)) continue;
    const made = layer.compose(ctx);
    out.extras.push(...(made.extras ?? []));
    out.marks.push(...(made.marks ?? []));
    for (const [key, color] of made.edges ?? []) out.edges.set(key, color);
    out.mutes.push(...(made.mutes ?? []));
  }
  return out;
}
