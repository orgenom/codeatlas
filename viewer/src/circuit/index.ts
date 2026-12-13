// The circuit layout: the atlas drawn as electronics.
//
//   system      the chassis every board is mounted on
//   repository  one circuit board
//   package     a zone marked out on the board
//   module      a chip
//   link        a trace on the board, or a cable when it leaves the board
//
// Everything it needs is in this folder and is added through the same
// registries a plugin uses: a layout strategy, a skin, a router, an
// arrangement and the shapes. Nothing else in the viewer knows it exists.
// docs/viewer.md has the full mapping and the reasons for it.
import { row } from "../layout/arrangements";
import { runLayout } from "../layout/engine";
import { strategies } from "../layout/types";
import { shapes } from "../shapes/types";
import { skins } from "../style/skins";
import { pcb } from "./arrange";
import { backplane, board, card, chassis, shield, zone } from "./boards";
import { floorplan } from "./floorplan";
import { cell, chip, crystal, header, jack, led, lid, memory, module, rail, rom, smd, standee } from "./parts";
import "./router";
import { circuitSkin } from "./skin";
import { SMALL } from "./small";
import { trace } from "./trace";

shapes
  .register("chip", chip)
  .register("smd", smd)
  .register("memory", memory)
  .register("header", header)
  .register("jack", jack)
  .register("rom", rom)
  .register("module", module)
  .register("crystal", crystal)
  .register("led", led)
  .register("standee", standee)
  .register("package", lid)
  .register("rail", rail)
  .register("cell", cell)
  .register("board", board)
  .register("zone", zone)
  .register("backplane", backplane)
  .register("card", card)
  .register("chassis", chassis)
  .register("shield", shield)
  .register("trace", trace);

skins.register("circuit", circuitSkin);

strategies.register("circuit", {
  label: "Circuit",
  description: "Electronics. Each repository is a circuit board, packages are zones on it, modules are chips, and links are traces. A link that leaves a board becomes a cable.",
  mode: "ground",
  viewFrom: [-0.2, 0.9, 1],
  routing: "trace",
  skin: "circuit",
  frameRoot: true,
  get smallRails() {
    return SMALL.railFrom;
  },
  // A big map is budgeted from the top down (circuit/floorplan.ts). A small one reads as a line.
  layout: (input) =>
    floorplan(input) ??
    runLayout(input, {
      mode: "ground",
      // As in the factory, an order the atlas gave is kept, and everything else is placed by how work passes.
      arrangements: { grid: pcb, free: pcb, ring: pcb, pcb, row, layers: row },
      fallback: "pcb",
      rootArrangement: "pcb",
      gap: SMALL.gap,
    }),
});
