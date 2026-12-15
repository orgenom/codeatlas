// Every choice the factory layout makes about how it looks, in one place.
//
// Each knob is a row on the factory tuner page: its first value is how the
// factory looked before the factory pass (round 16), so the page can show
// "today" next to each option. The skin writes the values it used into the
// params of what it draws, so a change here gives new looks and the scene
// rebuilds exactly what changed.
//
// `SUGGESTED` is the set the tuner page proposed; `PICKED` is what the maintainer chose
// on it (2026-12-13), and the factory draws with it.
export const SUGGESTED = {
  /** Open areas (packages, clusters): glass `plate`s, painted `bays`, or bays with low `partitions`. */
  floor: "bays" as "plate" | "bays" | "partitions",
  /** An open repository: a glass `plate`, or a concrete `building` (slab, cut-away walls, column grid). The open system is a yard. */
  building: "building" as "plate" | "building",
  /** A closed container: `hall` (glass box over a grid model), `shed` (sawtooth roof, skylights over the true model), `roof` (flat roof, one rooftop unit per child). */
  closed: "shed" as "hall" | "shed" | "roof",
  /** A module: a coloured `bar`, a `machine` (hopper in, chute out, panel, stack light), or a `press` (machine under a gantry). */
  machine: "machine" as "bar" | "machine" | "press",
  /** Datastores and tables: `drum` (today), a `tanks` farm (one tank per table), or pallet `racks`. */
  store: "tanks" as "drum" | "tanks" | "racks",
  /** A table: the core `shelf` (today), one unit of its datastore's kit (`store`: a tank or a pallet), or a stack of `totes` on a dolly. */
  table: "store" as "shelf" | "store" | "totes",
  /** An interface: the core `arch` (today), a `dock` door per lane, or a `gatehouse` with a barrier arm per lane. */
  gate: "dock" as "arch" | "dock" | "gatehouse",
  /** An outside service: the core `globe` (today), a `truck` backed up to its bay, or a shipping `container`. */
  orb: "truck" as "globe" | "truck" | "container",
  /** A document or config: the core `tablet` (today), a filing `cabinet` (a drawer per page), or a notice `board` (a sheet per page). */
  tablet: "cabinet" as "tablet" | "cabinet" | "board",
  /** A job: the core `beacon` (today), a time `clock` on a post, or a robot `arm` that swings once per run. */
  beacon: "arm" as "beacon" | "clock" | "arm",
  /** A symbol: the core `pebble` (today), a slatted `crate`, or an open-fronted parts `bin`. */
  pebble: "bin" as "pebble" | "crate" | "bin",
  /** A person: the core `cutout` (today), or a `worker` in a hard hat on a walkway ring. */
  figure: "worker" as "cutout" | "worker",
  /** A hub: the core railway `turntable` (today), or a round `sorter` with a chute per connection. */
  hub: "sorter" as "turntable" | "sorter",
  /** Belts: `railed` (today), `roller` (slim, colour on the side rails, wide by load), `overhead` (calls hang from a track). */
  belt: "roller" as "railed" | "roller" | "overhead",
  /** What rides the belts besides live traffic: a `trains` of crates per flow (today), one `tote` per flow, or `none` (only the story being played and live calls move, as on the board). */
  goods: "tote" as "trains" | "tote" | "none",
  /** How belts find their way: `today`, or `aisles` (stay out of other halls, gather into trunks, turn less). */
  route: "aisles" as "today" | "aisles",
  /**
   * The plan: `line` (today); `cells`, the same line laid out once fully open and held, tighter, so opening
   * moves nothing; `flow`, held too, placed as the circuit places a small board (docks down the left edge
   * where work arrives, trucks down the right where it leaves, stores along the front).
   */
  plan: "flow" as "line" | "cells" | "flow",
  /** Names: `pins` floating over things, or `painted` on roofs, machines and bay floors. */
  names: "painted" as "pins" | "painted",
  /** Colour: each thing in its own `kind` colour, or `safety`: steel machines, colour on panels and floor tape. */
  colour: "safety" as "kind" | "safety",
  /** Something this many others use becomes a utility main with no belts to it. 0: never (today). */
  mains: 8,
  /** Painted arrows down the aisles in the direction the work goes. */
  arrows: true,
  /** Round 21: a machine is the station for what its module is for (factory/roles.ts), as on the circuit. */
  roles: true,
  /** Round 21: a building has a floor plan sign by the door, a dock door per link that leaves it, and bollards and walkway lines. */
  dressing: true,
  /** Round 22: scale module footprint modestly by LOC when enabled (off by default to keep fits tight). */
  footprintBySize: false,
};

export type Factory = typeof SUGGESTED;

/** How the factory looked before round 16: option A of every row. */
export const TODAY: Factory = {
  floor: "plate",
  building: "plate",
  closed: "hall",
  machine: "bar",
  store: "drum",
  table: "shelf",
  gate: "arch",
  orb: "globe",
  tablet: "tablet",
  beacon: "beacon",
  pebble: "pebble",
  figure: "cutout",
  hub: "turntable",
  belt: "railed",
  goods: "trains",
  route: "today",
  plan: "line",
  names: "pins",
  colour: "kind",
  mains: 0,
  arrows: false,
  roles: false,
  dressing: false,
  footprintBySize: false,
};

/** The review picks on the tuner page (round 16): the suggestions, with a gatehouse for interfaces and a main from 4 users. */
export const PICKED: Factory = { ...SUGGESTED, gate: "gatehouse", mains: 4, store: "racks", belt: "overhead", footprintBySize: true };

/** The knobs the factory draws with. Plugins and the tuner page change them through the `knobs` registry. */
export const FACTORY: Factory = { ...PICKED };

/** One string that changes whenever a knob does, for caches. */
export const factoryKey = (): string => JSON.stringify(FACTORY);
