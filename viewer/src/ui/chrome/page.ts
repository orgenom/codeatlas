// What the pieces of the page around the map share. Each piece (the bar, a tray, the card...) is a class in this
// folder that makes its own element, keeps its own state, and reaches the others only through this.
import type { Rect } from "../../scene/pinSlots";
import type { Api } from "../api";
import type { Action } from "../describe";
import type { DataRef } from "../../scene/dataref";
import type { Trays } from "./trays";

export interface Page {
  /** The element the map and everything around it stand in. */
  readonly host: HTMLElement;
  /** The element every piece stands in. */
  readonly root: HTMLElement;
  /** The atlas on screen, as of the last update. Null before the first one. */
  api: Api | null;
  /** The viewer is a frame in somebody's page, so there is no bar (ui/embed.ts). */
  readonly embedded: boolean;
  readonly trays: Trays;
  drawBar(): void;
  drawLegend(): void;
  /** A list of things to do, at a point on the page. */
  menu(actions: Action[], x: number, y: number, ref?: DataRef | null): void;
}

/** Where a card's clicked spot is on the page, and the box of the part it is on. */
export type CardSpot = { x: number; y: number; part?: Rect | null };

/**
 * Panels that a switch in the bar shows or hides, when this atlas has something for them: layer, name, tooltip.
 * Every switch's tooltip ends with its key, so the keys are learnt where they are used (pick 18C).
 */
export const PANELS: [string, string, string][] = [
  ["matrix", "Matrix", "Who depends on whom, as a grid (M)"],
  ["map", "Map", "The whole floor from above. Click it to open it large (N)"],
  ["timeline", "Timeline", "Wind the map back through git history or live data (, and . step)"],
];
