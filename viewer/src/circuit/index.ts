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
import { strategies, type Fitting } from "../layout/types";
import { shapes } from "../shapes/types";
import { skins } from "../style/skins";
import { backplane, board, card, chassis, shield, zone } from "./boards";
import { cutBoard, packRects } from "./cut";
import { floorplan } from "./floorplan";
import { layoutSmall } from "./footprint";
import { cell, crystal, glasslid, header, jack, led, lid, memory, module, rail, rom, smd, standee } from "./parts";
import "./decap";
import "./marking";
import "./seam";
import "./router";
import { finishedChip, ROLE_PARTS } from "./roles";
import { circuitSkin } from "./skin";
import { SMALL } from "./small";
import { trace } from "./trace";

shapes
  .register("chip", finishedChip)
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
  .register("glasslid", glasslid)
  .register("rail", rail)
  .register("cell", cell)
  .register("board", board)
  .register("zone", zone)
  .register("backplane", backplane)
  .register("card", card)
  .register("chassis", chassis)
  .register("shield", shield)
  .register("trace", trace);

// Parts by role (round 21), chosen by circuit/role.ts.
for (const [name, part] of Object.entries(ROLE_PARTS)) shapes.register(`role-${name}`, part);

skins.register("circuit", circuitSkin);

/** A board's look with its cut, kept per look it was made from. */
const cutLooks = new WeakMap<object, { cut: string; look: Fitting["enclosures"][number]["look"] }>();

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
  // A big map is budgeted from the top down (circuit/floorplan.ts). A small one reads as a line (circuit/footprint.ts).
  layout: (input) => floorplan(input) ?? layoutSmall(input),
  // A small board is cut round what it carries (circuit/cut.ts). A planned board fills its rectangle already.
  fit(frame) {
    if (!frame.routed || !SMALL.cut) return;
    const paths = frame.edges.flatMap((edge) => (edge.path ? [edge.path] : []));
    for (const board of frame.enclosures) {
      if (board.look.shape !== "board" || board.type !== "entity" || board.look.params.whole === true) continue;
      const [x0, x1, z0, z1] = [board.center[0] - board.size[0] / 2, board.center[0] + board.size[0] / 2, board.center[2] - board.size[2] / 2, board.center[2] + board.size[2] / 2];
      const on = (box: { center: [number, number, number] }) => box.center[0] > x0 && box.center[0] < x1 && box.center[2] > z0 && box.center[2] < z1;
      const inner = [...frame.nodes.filter(on), ...frame.enclosures.filter((e) => e !== board && e.type === "entity" && e.look.shape !== "chassis" && on(e) && e.size[0] < board.size[0] && e.size[2] < board.size[2])];
      const top = board.center[1] - board.size[1] / 2 + Number(board.look.params.thickness ?? 0.5);
      const pad = Number(board.look.params.padding ?? 0.7);
      // The corner the name is printed in stays.
      const rects = cutBoard(board, inner, paths.filter((path) => path.some((p) => Math.abs(p[1] - top) < 0.3 && p[0] > x0 && p[0] < x1 && p[2] > z0 && p[2] < z1)), [{ x0, z0, x1: x0 + Math.min(board.size[0], 5), z1: z0 + pad }]);
      if (!rects) continue;
      // The same cut gives the same look object, so a frame in which nothing moved hands the scene what it already drew.
      const cut = packRects(rects);
      let worn = cutLooks.get(board.look);
      if (worn?.cut !== cut) cutLooks.set(board.look, (worn = { cut, look: { ...board.look, params: { ...board.look.params, cut } } }));
      board.look = worn.look;
    }
  },
});
