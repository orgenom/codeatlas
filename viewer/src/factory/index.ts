// The factory layout: the atlas drawn as a plant.
//
//   system      the yard the buildings stand in
//   repository  a building
//   package     a bay painted on its floor
//   module      a machine; work drops in on the left and leaves on the right
//   link        a belt between machines; calls ride roller conveyors
//
// Everything it needs is in this folder and is added through the same
// registries a plugin uses: a layout strategy, a skin, shapes and a layer.
// Every look is a knob in factory/knobs.ts: it draws with the `PICKED` set, and the knobs at `TODAY` draw the
// factory as it was before round 16. docs/layouts.md has the mapping.
import { FACTORY_PALETTE, FACTORY_ROLE_PARTS, polishedMachine } from "./roles";
import { withDesigns } from "../shapes/familyStyles";
import { knobs } from "../knobs";
import { scaleParts } from "../shapes/scaled";
import { strategies } from "../layout/types";
import { shapes } from "../shapes/types";
import { skins } from "../style/skins";
import { overhead, roller } from "./belt";
import { bay, building, yard } from "./floors";
import { layoutFactory } from "./footprint";
import { FACTORY } from "./knobs";
import { XCARD } from "./xray";
import { arm, bin, board, container, gatehouse, sorter, totes, worker } from "./items";
import { cabinet, clock, crate, dock, main, racks, shed, tanks, truck } from "./parts";
import { factorySkin } from "./skin";
import "./signs";

shapes
  .register("machine", withDesigns("machine", polishedMachine, FACTORY_PALETTE))
  .register("shed", shed)
  .register("tanks", tanks)
  .register("racks", withDesigns("racks", racks, FACTORY_PALETTE))
  .register("dock", dock)
  .register("truck", withDesigns("truck", truck, FACTORY_PALETTE))
  .register("cabinet", cabinet)
  .register("clock", clock)
  .register("crate", crate)
  .register("main", withDesigns("main", main, FACTORY_PALETTE))
  .register("gatehouse", withDesigns("gatehouse", gatehouse, FACTORY_PALETTE))
  .register("container", container)
  .register("notices", board)
  .register("arm", arm)
  .register("bin", bin)
  .register("totes", totes)
  .register("worker", withDesigns("worker", worker, FACTORY_PALETTE))
  .register("sorter", sorter)
  .register("yard", yard)
  .register("building", building)
  .register("bay", bay)
  .register("roller", roller)
  .register("overhead", overhead);

// The parts for what a module is for (round 21), as `frole-<name>`.
for (const [name, part] of Object.entries(FACTORY_ROLE_PARTS)) shapes.register(`frole-${name}`, part);
// Parts that hold nothing on show may be drawn larger or lower (view/standout.ts).
scaleParts(["machine", "tanks", "racks", "dock", "truck", "cabinet", "clock", "crate", "main", "gatehouse", "container", "notices", "arm", "bin", "totes", "worker", "sorter", ...Object.keys(FACTORY_ROLE_PARTS).map((name) => `frole-${name}`)]);
skins.register("factory", factorySkin);
knobs.register("factory", FACTORY);
// How a part opens up (factory/xray.ts): its own knobs, so the x-ray tuner page can change them alone.
knobs.register("factory-xray", XCARD);

/** What `FACTORY.route = "aisles"` asks of the conveyor router: stay out of other halls, gather, turn less. */
export const AISLES = { turn: 7, shared: 1.1, bundle: 0.85, foreign: 0.9 };

strategies.register("factory", {
  label: "Factory",
  description: "A production line. Work enters on the left and moves right, station to station, on belts.",
  mode: "ground",
  viewFrom: [-0.25, 0.75, 1],
  routing: "conveyor",
  floor: true,
  skin: "factory",
  // An open repository is a building even when it is the only one.
  get frameRoot() {
    return FACTORY.building === "building";
  },
  get smallRails() {
    return FACTORY.mains;
  },
  get routeRules() {
    return FACTORY.route === "aisles" ? AISLES : undefined;
  },
  layout: layoutFactory,
});

export { FACTORY, PICKED, SUGGESTED, TODAY } from "./knobs";
export { XCARD, XCARD_PICKED, XCARD_SUGGESTED, XCARD_TODAY } from "./xray";
