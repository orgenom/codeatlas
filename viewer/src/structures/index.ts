// Structures borrowed from other kinds of diagram, each added through a
// registry: time rising above the map (sequence diagrams), lifecycles (state
// machines), decisions (activity diagrams), dependency health and the matrix
// (DSM), change history (code cities), and a mini-map.
//
// Nothing in the core knows these exist. To add another, write a file that
// registers a layer (view/layers.ts), import it here, and give every part it
// draws a describer. A plugin does the same through `viewer.layers` and
// `viewer.describers` (plugin.ts).
import type { Api } from "../ui/api";
import { layers } from "../view/layers";
import { showByDefault } from "../view/state";
import "./rise";
import "./marksLayers";
import "./overlays";
import "./describe";
import "./panels";
import "./structures.css";
import { mountMatrix } from "./matrix";
import { mountMinimap } from "./minimap";
import { mountTime } from "../time";

// Two layers that draw beside the scene instead of in it. They are in the same
// registry so the same "Show" switches, address bar and defaults govern them.
layers.register("matrix", {
  label: "Matrix",
  meaning: "Every link between the things in view as one grid: a row depends on a column. Marks above the diagonal run against the reading order.",
  available: (world) => world.relationships.length > 0,
  mount: mountMatrix,
});
// The overview map is on unless the reader turns it off (UI study round 13, pick 16B).
showByDefault("map", true);
layers.register("map", {
  label: "Mini-map",
  meaning: "The whole floor from above, with what the camera is looking at. Click it to go there.",
  available: (world) => world.entities.size > 0,
  mount: mountMinimap,
});

let unmount: (() => void) | null = null;

/** Mount every layer that draws beside the scene, a plugin's as well as the core's. */
export function mountStructures(root: HTMLElement, api: Api): void {
  unmount?.();
  // The time strip is not a layer: it is always there when the atlas has a clock to show.
  const parts = [...layers.entries().flatMap(([, layer]) => (layer.mount ? [layer.mount(root, api)] : [])), mountTime(root, api)];
  unmount = () => parts.forEach((stop) => stop());
}
