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
// docs/layouts.md has the mapping, docs/viewer-internals.md the reasons.
import { strategies, type Fitting } from "../layout/types";
import { shapes } from "../shapes/types";
import { skins } from "../style/skins";
import { backplane, board, card, chassis, FINGER, POUR, shield, titleBlock, zone } from "./boards";
import { CHASSIS } from "./chassis";
import { CUT, cutBoard, packRects, type Rect } from "./cut";
import { floorplan, PLAN } from "./floorplan";
import { layoutBoard } from "./footprint";
import { cell, crystal, glasslid, header, jack, led, lid, memory, module, rail, rom, smd, standee } from "./parts";
import "./decap";
import { MARK } from "./marking";
import "./seam";
import "./router";
import { CIRCUIT_PALETTE, finishedChip, ROLE_PARTS } from "./roles";
import { withDesigns } from "../shapes/familyStyles";
import { circuitSkin } from "./skin";
import { SMALL } from "./small";
import { knobs } from "../knobs";
import { scaleParts } from "../shapes/scaled";
import { HERO } from "../view/concepts";
import { CUE } from "../view/cues";
import { VARIETY } from "./variety";
import { FEEDBACK, trace, TRACE } from "./trace";

shapes
  .register("chip", withDesigns("chip", finishedChip, CIRCUIT_PALETTE))
  .register("smd", smd)
  .register("memory", withDesigns("memory", memory, CIRCUIT_PALETTE))
  .register("header", withDesigns("header", header, CIRCUIT_PALETTE))
  .register("jack", withDesigns("jack", jack, CIRCUIT_PALETTE))
  .register("rom", rom)
  .register("module", module)
  .register("crystal", crystal)
  .register("led", led)
  .register("standee", withDesigns("standee", standee, CIRCUIT_PALETTE))
  .register("package", lid)
  .register("glasslid", glasslid)
  .register("rail", withDesigns("rail", rail, CIRCUIT_PALETTE))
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
// Parts that hold nothing on show may be drawn larger or lower (view/standout.ts).
scaleParts(["chip", "smd", "memory", "header", "jack", "rom", "crystal", "led", "standee", "rail", ...Object.keys(ROLE_PARTS).map((name) => `role-${name}`)]);

skins.register("circuit", circuitSkin);
// How one map of the circuit differs from the next (circuit/variety.ts) and how a small board is laid out
// (circuit/small.ts): the tuner page drives both through the knobs registry.
knobs.register("circuit-variety", VARIETY as unknown as Record<string, unknown>);
knobs.register("circuit-small", SMALL as unknown as Record<string, unknown>);
knobs.register("heroes", HERO as unknown as Record<string, unknown>);
knobs.register("cues", CUE as unknown as Record<string, unknown>);
// The numbers behind the board's shape and print, so the tuner page can try them on a real map. Each is read
// where it is used, so a change shows on the next retune (`retune()`, or `restyle()` for what a builder reads).
knobs.register("circuit-chassis", CHASSIS);
knobs.register("circuit-cut", CUT);
knobs.register("circuit-plan", PLAN);
knobs.register("circuit-trace", TRACE);
knobs.register("circuit-feedback", FEEDBACK);
knobs.register("circuit-mark", MARK);
knobs.register("circuit-pour", POUR);
knobs.register("circuit-finger", FINGER);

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
  layout: (input) => floorplan(input) ?? layoutBoard(input),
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
      // The corner the name is printed in stays, and so do the title block and the edge fingers.
      const keep = [{ x0, z0, x1: x0 + Math.min(board.size[0], 5), z1: z0 + pad }];
      const cx = board.center[0];
      const routed = paths.filter((path) => path.some((p) => Math.abs(p[1] - top) < 0.3 && p[0] > x0 && p[0] < x1 && p[2] > z0 && p[2] < z1));
      let rects = cutBoard(board, inner, routed, keep);
      if (!rects) continue;
      const inside = (list: Rect[], x: number, z: number) => list.some((r) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1);
      // The title block goes in the bottom right corner when the cut keeps it; else on the top strip after the name's
      // corner, kept with it, so it is never an island of board on its own.
      let titleAt = "corner";
      const tb = board.look.params.title === true ? titleBlock(board.size[0], board.size[2], pad) : null;
      if (tb && !inside(rects, (tb.x0 + tb.x1) / 2, (tb.z0 + tb.z1) / 2)) {
        const up = titleBlock(board.size[0], board.size[2], pad, "top");
        if (up) {
          rects = cutBoard(board, inner, routed, [...keep, { x0: cx + up.x0 - 0.1, z0, x1: cx + up.x1 + 0.1, z1: z0 + pad }]) ?? rects;
          titleAt = "top";
        }
      }
      // (The cut is relative to the board's centre; `keep` is in world space.)
      // Edge fingers on the right edge of what is kept, centred on that piece, as many as fit on it.
      let fingersAt = "";
      if (Number(board.look.params.fingers ?? 0) > 0) {
        const right = rects.reduce((a, r) => (r.x1 > a.x1 ? r : a));
        fingersAt = [right.x1, (right.z0 + right.z1) / 2, Math.max(0, Math.floor((right.z1 - right.z0 - 0.3) / FINGER.pitch))].map((v) => +v.toFixed(2)).join(",");
      }
      // The same cut gives the same look object, so a frame in which nothing moved hands the scene what it already drew.
      const cut = packRects(rects);
      const key = `${cut}|${titleAt}|${fingersAt}`;
      let worn = cutLooks.get(board.look);
      if (worn?.cut !== key) cutLooks.set(board.look, (worn = { cut: key, look: { ...board.look, params: { ...board.look.params, cut, titleAt, fingersAt } } }));
      board.look = worn.look;
    }
  },
});
