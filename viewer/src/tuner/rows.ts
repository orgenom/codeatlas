// The tuner page's rows, as data: one entry per knob set (an object registered with `knobs.register`), each with
// the rows it offers. The page, the copy box, the presets and the tests all read this table; nothing about a row
// is written anywhere else.
//
// A row says what it is called, a hint in plain words, what kind of control it takes and its choices. Its
// "today" value (how the map looked before the round that added it) and its "picked" value (what ships) are read
// from the knob set's own presets, so they cannot drift from the code. Fields a set has that make no sense as a
// row are listed in `hidden` with the reason, and the tests hold every field to one or the other.
import { CHASSIS } from "../circuit/chassis";
import { CUT } from "../circuit/cut";
import { FINGER, POUR } from "../circuit/boards";
import { PLAN } from "../circuit/floorplan";
import { MARK } from "../circuit/marking";
import { SMALL } from "../circuit/small";
import { FEEDBACK, TRACE } from "../circuit/trace";
import { PICKED as VARIETY_PICKED, TODAY as VARIETY_TODAY } from "../circuit/variety";
import { PICKED as FACTORY_PICKED, TODAY as FACTORY_TODAY } from "../factory/knobs";
import { XCARD_PICKED, XCARD_TODAY } from "../factory/xray";
import { FIT_PICKED, FIT_TODAY } from "../scene/framing";
import { PICKED as LOOK_PICKED, TODAY as LOOK_TODAY } from "../scene/look";
import { PICKED as MOTION_PICKED, TODAY as MOTION_TODAY } from "../story/motion";
import { PACE_PICKED } from "../story/pace";
import { SCENES_PICKED } from "../story/scenes";
import { PICKED as EMBED_PICKED, TODAY as EMBED_TODAY } from "../ui/embedLook";
import { PICKED as BOARD_PICKED, TODAY as BOARD_TODAY } from "../view/board";
import { DOORS } from "../view/doors";
import { PICKED as FIRST_PICKED, TODAY as FIRST_TODAY } from "../view/firstView";
import { LANDMARK } from "../view/landmarks";
import { REVEAL } from "../view/reveal";
import { HERO_PICKED, HERO_TODAY } from "../view/concepts";
import { CUE_PICKED, CUE_TODAY } from "../view/cues";
import { PART_MARK_PICKED, PART_MARK_TODAY } from "../view/partMarks";
import { PICKED as UI_PICKED, TODAY as UI_TODAY } from "../ui/uiLook";
import { FAMILY_PICKED, FAMILY_TODAY } from "../view/families";
import { familyStyleChoices } from "../shapes/familyStyles";

export type Value = string | number | boolean | null;
export type Kind = "enum" | "boolean" | "number" | "range";

/**
 * How the frame draws a change to a set's knobs:
 *   layout  lay the map out again and draw it (`debug().retune()`)
 *   build   as layout, then build every shape again: a shape's builder reads the knob (`scene.restyle()`)
 *   look    lights, passes and materials again (`debug().restyle()`); nothing moves
 *   light   draw again without a new layout (`debug().retune(true)`)
 *   none    nothing now: the knob is read when the thing it is about happens (a story, Fit, the opening reveal)
 */
export type Apply = "layout" | "build" | "look" | "light" | "none";

/**
 * How the page tells whether a row's options draw alike on the map on show:
 *   frame     compose a frame per option and compare fingerprints (view/signature.ts)
 *   builders  as frame, and the options also differ wherever one of `builders` is drawn
 *   always    every map shows it (the look): never "same here"
 *   never     nothing on the map at rest shows it; `shows` says when it does
 */
export type Probe = "frame" | "builders" | "always" | "never";

export interface Choice {
  value: Value;
  label: string;
}

export interface RowSpec {
  field: string;
  label: string;
  /** What the row changes, in words a reader who is not an engineer follows. */
  hint: string;
  kind: Kind;
  choices?: Choice[];
  min?: number;
  max?: number;
  step?: number;
}

export interface KnobSet {
  /** The name it is registered under (`knobs.register`). */
  name: string;
  /** The group's heading on the page. */
  label: string;
  /** One sentence on what the group is about. */
  about: string;
  /** The file and the object the picks are pasted back into. */
  file: string;
  constName: string;
  /** The layouts it draws in, or null for every layout. */
  layouts: string[] | null;
  apply: Apply;
  probe: Probe;
  /** For `never`: when it shows. */
  shows?: string;
  /** Shapes whose builders read the set while they build. */
  builders?: string[];
  /** What ships. */
  picked: Record<string, unknown>;
  /** How the map looked before the round that added the set; the picks where a set has no such preset. */
  today: Record<string, unknown>;
  /** Fields that are not rows, with the reason. */
  hidden?: Record<string, string>;
  rows: RowSpec[];
}

export interface Row extends RowSpec {
  /** `<knob>.<field>`: unique, and what saved picks are keyed by. */
  id: string;
  set: KnobSet;
  knob: string;
  group: string;
  today: Value;
  picked: Value;
}

// -- small helpers for writing rows ----------------------------------------------------------------------------

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Choices from "value:Label" strings; a value with no label is its own label. */
function choices(...items: (string | [Value, string])[]): Choice[] {
  return items.map((item) => {
    if (Array.isArray(item)) return { value: item[0], label: item[1] };
    const at = item.indexOf(":");
    return at < 0 ? { value: item, label: capital(item) } : { value: item.slice(0, at), label: item.slice(at + 1) };
  });
}

const pick = (field: string, label: string, hint: string, ...items: (string | [Value, string])[]): RowSpec => ({ field, label, hint, kind: "enum", choices: choices(...items) });
const flag = (field: string, label: string, hint: string): RowSpec => ({ field, label, hint, kind: "boolean" });
const amount = (field: string, label: string, hint: string, min: number, max: number, step: number): RowSpec => ({ field, label, hint, kind: "number", min, max, step });

const copy = (o: object): Record<string, unknown> => ({ ...(o as Record<string, unknown>) });

/** One design row per family part, circuit first: which design it draws in from afar. */
const FAMILY_PART_ROWS: [string, string, string][] = [
  ["chip", "Circuit code part", "How a code part reads from afar on the circuit: today's chip, a square package, a die on balls, a long two-row package, a bare die, under a heat sink, or stacked dies."],
  ["memory", "Circuit store", "How a store reads from afar on the circuit: today's memory carrier, database drums, an open drive, flash sticks, a tape cassette, an array of cells, or a card in a slot."],
  ["header", "Circuit way in", "How a way in reads from afar on the circuit: today's pin header, a USB socket, a funnel, arrows pointing in, a card-edge slot, a D-sub plug, or a ramp."],
  ["jack", "Circuit outside service", "How an outside service reads from afar on the circuit: today's jack, a network jack, a cloud, a coax socket, a dish, a fibre module, or a globe."],
  ["standee", "Circuit person", "How a person reads from afar on the circuit: today's standee, a pawn, a meeple, a map pin, an ID badge, a bust, or a head with a headset."],
  ["rail", "Circuit shared rail", "How the shared rail reads from afar on the circuit: today's bus bar, a copper bar on bolts, a ribbon cable, a finned heat pipe, a long slot, or a spine with taps."],
  ["machine", "Factory code part", "How a code part reads from afar in the factory: today's machine, a press, a lathe, a kiln, a mixing vat, an enclosed mill, or a robot cell."],
  ["racks", "Factory store", "How a store reads from afar in the factory: today's racks, silos, tanks on saddles, a barrel-roofed store, pallets of crates, a vertical carousel, or a vault door."],
  ["gatehouse", "Factory way in", "How a way in reads from afar in the factory: today's gatehouse, a booth and boom, a roller door, turnstiles, an arch with a sign, an intake hopper, or a loading ramp."],
  ["truck", "Factory outside service", "How an outside service reads from afar in the factory: today's truck, a van, a wagon on rails, a container ship, a cargo plane, a port crane, or a delivery drone."],
  ["worker", "Factory person", "How a person reads from afar in the factory: today's worker, a pawn, a meeple, a map pin, a hi-vis vest, a forklift driver, or someone at a desk."],
  ["main", "Factory shared main", "How the shared main reads from afar in the factory: today's utility main, pipes on stands, a cable ladder, a bus duct, an overhead hook line, or a lagged pipe with valves."],
];

// -- the table ---------------------------------------------------------------------------------------------------

export const KNOB_SETS: KnobSet[] = [
  {
    name: "board",
    label: "The board: full and clear",
    about: "Where parts stand, how big they are, which stand out, and what wires, closed parts and an opened part's card say.",
    file: "viewer/src/view/board.ts",
    constName: "PICKED",
    layouts: ["circuit", "factory"],
    apply: "build",
    probe: "frame",
    picked: copy(BOARD_PICKED),
    today: copy(BOARD_TODAY),
    rows: [
      pick("place", "Where parts stand", "Columns pack areas and parts so they fill the board: ways in on the left, services in the middle, data and outside on the right. The production line keeps a wide empty channel between columns. The factory keeps its line.", "flow:Production line", "columns:Columns"),
      amount("partGap", "Room between parts", "In columns: the space between two parts. Less makes parts larger on screen, more makes wires easier to follow.", 0.05, 0.8, 0.05),
      amount("regionGap", "Room between areas", "In columns: the space between two areas, where most wires run.", 0.05, 1.2, 0.05),
      amount("head", "Room for an area's name", "In columns: how deep the strip at an area's back edge is, where its name is printed.", 0.2, 0.8, 0.02),
      amount("grow", "How big parts are", "Every part this many times its own size.", 0.7, 2, 0.1),
      amount("special", "Special parts", "How much bigger again an agent, a model, a gateway, a queue, a plugin or sign-in is.", 1, 3, 0.1),
      amount("important", "Stores and ways in", "How much bigger again a store, a way in or a guarded part is.", 1, 2.5, 0.05),
      pick("plain", "Ordinary code", "In its own colour, or in grey so colour is left for the parts that matter.", "own:Own colour", "grey:Grey"),
      flag("heightByLines", "Height is size", "Ordinary code stands as tall as it has lines of code, from a thin wafer up."),
      pick("wires", "What wires say", "Plain copper, or what each link does by its colour and line pattern: calls, reads, writes, sends out, checks, is built on.", "copper:Copper", "kinds:Colour and pattern"),
      amount("arrow", "Arrowheads", "How big the arrowhead at the end of a circuit's wire is.", 0.5, 4, 0.1),
      pick("lid", "Closed areas on the circuit", "What shows under the glass lid: grey blocks, or a small model in the shape of each thing inside.", "blocks:Blocks", "models:Small models"),
      pick("first", "The first level", "What a closed board shows, on a map of one repository: blocks, or each area in its colour with its name and how much it holds.", "blocks:Blocks", "areas:Coloured areas"),
      pick("roof", "Closed halls in the factory", "A saw-tooth roof over the hall's model, or flat glass to see it through.", "shed:Saw-tooth roof", "glass:Glass roof"),
      pick("card", "An opened part's files", "A chip for each file as big as its lines, or a list with the longest first and generated files folded into one line.", "chips:A chip each", "list:A list"),
      amount("cardPrint", "Print on an opened part", "How much larger the words on an opened part's card are.", 0.8, 2, 0.05),
      flag("cardFacing", "Camera faces the card", "Opening a part up brings the camera close to its card and square to it, so its print can be read."),
      pick("dim", "Selecting a part", "What darkens when a part is selected: the parts it has nothing to do with, or the board under them too.", "parts:Other parts", "board:The board too"),
      pick("ground", "The board's colour", "Each repository's own colour, or one dark graphite so areas and parts are the colour on the screen.", "mask:By repository", "graphite:Graphite"),
    ],
  },
  {
    name: "circuit-variety",
    label: "Circuit: variety",
    about: "What makes one circuit map look different from the next while every choice still reads a fact.",
    file: "viewer/src/circuit/variety.ts",
    constName: "PICKED",
    layouts: ["circuit"],
    apply: "layout",
    probe: "frame",
    picked: copy(VARIETY_PICKED),
    today: copy(VARIETY_TODAY),
    rows: [
      pick("package", "Package family", "The base package a plain module is drawn as. By links: a part with one or two connections is a small-outline part, three to six a gull-wing chip, seven or more a ball grid. By language: scripted parts a small outline, compiled ones a gull-wing, data a quad flat. Today: one chip for all.", "today:Today: one chip", "links:By links", "tech:By language"),
      flag("roleParts", "Parts for new roles", "Draw core, library, driver and storage modules as parts of their own. Off: they stay plain chips."),
      pick("masks", "Board colour", "By name: a board keeps its colour from one map to the next. By place: boards take the colours in the order they stand.", "hash:By name (stable)", "index:By place"),
      flag("fiducial", "Corner marks", "Small gold dots in a board's corners, the marks a factory machine lines a board up by."),
      pick("zone", "Area floor", "The pattern on an open area's floor. From what is on it: dots for tests and tooling, a grid for stores, dashes for outside services, hatch for the rest.", "auto:From what is on it", "hatch", "grid", "dots", "dashes", "plain:Plain"),
      flag("stitch", "Area edge dots", "A row of small gold dots round an area's edge."),
    ],
  },
  {
    name: "circuit-small",
    label: "Circuit: small boards",
    about: "How parts are placed and wired on a board with fewer than 2000 parts.",
    file: "viewer/src/circuit/small.ts",
    constName: "SMALL",
    layouts: ["circuit"],
    apply: "layout",
    probe: "frame",
    picked: copy(SMALL),
    today: copy(SMALL),
    rows: [
      pick("placer", "How parts are placed", "Flow: each part stands level with what it talks to, so most wires run straight. Line: a production line, as the factory places its machines.", "flow:By flow", "line:Production line"),
      pick("chassis", "How boards are placed", "Shortest cables: boards are ordered so the cables between them are short. Flow: boards are placed like parts.", "traffic:Shortest cables", "flow:Like parts"),
      amount("gap", "Space between parts", "The space between two neighbouring parts in a column.", 0, 2, 0.05),
      amount("aisle", "Channel width", "The width of an empty channel between two columns of parts.", 0, 3, 0.1),
      amount("lane", "Room per turning wire", "Extra channel width for each wire that turns in the channel.", 0, 0.5, 0.02),
      amount("aspect", "Board shape", "Width over depth a board aims for: 1 is square, 2 twice as wide as deep.", 0.8, 3, 0.1),
      pick("wrap", "Rows", "How a long strip of parts is broken up: one long row, rows that start at the left, or centred rows.", [false, "One row"], "left:Rows from the left", "centre:Centred rows"),
      amount("zonePad", "Room inside an area", "The space between an area's outline and the parts in it.", 0, 1.5, 0.05),
      amount("boardPad", "Room inside a board", "The space between a board's edge and the areas on it.", 0, 2, 0.1),
      amount("boardGap", "Room between boards", "The space between boards, where the cables run, in channel widths.", 0.5, 6, 0.25),
      flag("alignEdges", "Connectors level with their part", "A connector on the board's edge stands level with the part it serves, not in list order."),
      amount("fold", "Edge rows", "A row of edge connectors longer than the board is folded into up to this many lines. 1: never.", 1, 6, 1),
      flag("pack", "Pack shallower", "When a board breaks into rows, also try shallower columns and keep whichever covers the least board."),
      amount("tangle", "Crossings count", "How much a crossing wire counts against a placement when placements are compared.", 0, 2, 0.1),
      flag("hold", "Areas keep their size", "An area keeps the outline it has when everything is open, so opening one moves nothing."),
      flag("feedback", "Backward wires in tin", "A wire that runs right to left is drawn in pale tinned copper, so loops and answers stand out."),
      flag("storesBelow", "Stores at the front", "Datastores and their tables stand along the board's front edge."),
      amount("railFrom", "Power rail from", "A part this many others connect to becomes a rail along the board, with no wires drawn to it. 0: never.", 0, 20, 1),
      pick("router", "Wiring", "Own path: every wire finds its own way. Shared trunks: wires between the same two areas run together.", "trace:Own path", "bus:Shared trunks"),
      flag("cut", "Cut to fit", "Cut the bare corners off a board, so its edge follows what is on it."),
      amount("turn", "Cost of a bend", "How much the wiring avoids bends. Higher: straighter wires that go further round.", 0, 20, 1),
      amount("shared", "Cost of crowding", "How much a wire avoids running where another one already runs.", 0, 2, 0.05),
      amount("facing", "Cost of running backwards", "How much a wire avoids leaving a part on its left or entering on its right.", 0, 6, 0.25),
      flag("shortFirst", "Short wires first", "Wire short connections first, so they are straight and long ones go round."),
      flag("roles", "Parts by role", "A module is drawn as the part for what it is for. Off: every module is the same chip."),
      flag("titleBlock", "Title block", "A small board carries a title block and a gold edge finger for each connection that leaves it."),
      flag("bandGuard", "Keep board proportions readable", "When the default layout would draw a thin strip or tall tower, step through candidate shapes until the board sits in band."),
      amount("bandMin", "Narrowest board ratio", "Minimum width-over-depth ratio before Fit would turn the map sideways.", 0.5, 1.2, 0.05),
      amount("bandMax", "Widest board ratio", "Maximum width-over-depth ratio before the band guard tries squarer layouts.", 1.6, 3.2, 0.1),
      flag("sides", "Outside services on the right", "An area or board that holds an outside service stands in the last column, where calls leave the map; one that holds people or entry points stands in the first."),
      pick("hints", "An atlas's own arrangement", "How a ring, grid or layers the atlas asked for itself is placed. By flow: as before round 22. New placers: a ring as a packed block, a grid as a grid, layers as bands.", "flow:By flow", "placers:New placers"),
      flag("blockAtRoots", "Pack cyclic roots as blocks", "Allow the block archetype at repository roots instead of keeping top-level regions left to right."),
    ],
  },
  {
    name: "circuit-chassis",
    label: "Circuit: boards on the chassis",
    about: "How several boards are placed on the chassis they are mounted on.",
    file: "viewer/src/circuit/chassis.ts",
    constName: "CHASSIS",
    layouts: ["circuit"],
    apply: "layout",
    probe: "frame",
    picked: copy(CHASSIS),
    today: copy(CHASSIS),
    rows: [
      amount("exhaustive", "Try every order up to", "Up to this many boards, every order is tried. Above it the search starts from the flow and swaps boards while that helps.", 1, 8, 1),
      amount("widths", "Widths tried", "How many chassis widths are tried for each order of boards.", 1, 16, 1),
      amount("centre", "Line boards up", "How strongly neighbouring boards are pulled to line up with each other.", 0, 1, 0.05),
      amount("against", "Cost of backward work", "How much work running right to left between boards counts against a placement.", 0, 3, 0.1),
      amount("size", "Cost of a big chassis", "How much the chassis's size counts against cable length.", 0, 8, 0.25),
      amount("shape", "Cost of an odd shape", "How much missing the aimed-for chassis shape counts.", 0, 3, 0.1),
      amount("aspect", "Chassis shape", "Width-over-depth target for the chassis holding multiple boards, independent of each board's own aspect.", 0.7, 2.0, 0.1),
      amount("side", "Pull to its side", "How strongly a board holding outside services is pulled to the right edge of the chassis, and one holding people or entry points to the left. Needs Outside services on the right.", 0, 6, 0.25),
      amount("sticky", "Order stickiness margin", "Fraction by which a new board order must beat the listed atlas order before boards swap places.", 0, 0.25, 0.05),
    ],
  },
  {
    name: "circuit-cut",
    label: "Circuit: board outline",
    about: "How a small board's bare corners are cut away.",
    file: "viewer/src/circuit/cut.ts",
    constName: "CUT",
    layouts: ["circuit"],
    apply: "layout",
    probe: "frame",
    picked: copy(CUT),
    today: copy(CUT),
    rows: [
      amount("square", "Cutting grid", "The size of the squares a board's outline is cut along. Bigger: fewer, longer steps.", 0.2, 2, 0.1),
      amount("most", "Most squares", "The most squares along one side: a huge board is cut on a coarser grid.", 40, 400, 20),
      amount("margin", "Board round parts", "How far the board reaches past an area or a part.", 0, 2, 0.1),
      amount("linkMargin", "Board round wires", "How far the board reaches past a wire.", 0, 2, 0.1),
      amount("worth", "Least cut", "A board is only cut when at least this share of it would go.", 0, 0.5, 0.02),
    ],
  },
  {
    name: "circuit-plan",
    label: "Circuit: big boards",
    about: "How a board with 2000 parts or more is planned from the top down.",
    file: "viewer/src/circuit/floorplan.ts",
    constName: "PLAN",
    layouts: ["circuit"],
    apply: "layout",
    probe: "frame",
    picked: copy(PLAN),
    today: copy(PLAN),
    rows: [
      amount("share", "Board covered by parts", "The share of a big board that parts cover. Lower: more room between them.", 0.1, 0.7, 0.05),
      amount("aspect", "Board shape", "Width over depth of a big board.", 0.8, 3, 0.1),
      amount("channel", "Channel between areas", "The width of the channel between top-level areas, where shared wires run.", 0.5, 8, 0.25),
      amount("narrowing", "Channels narrow by", "Each level down, channels are this much as wide as the level above.", 0.3, 1, 0.02),
      amount("chip", "Typical part size", "The board area a typical part takes up.", 0.5, 4, 0.1),
    ],
  },
  {
    name: "circuit-trace",
    label: "Circuit: wires",
    about: "How wide the copper wires between parts are drawn.",
    file: "viewer/src/circuit/trace.ts",
    constName: "TRACE",
    layouts: ["circuit"],
    apply: "build",
    probe: "builders",
    builders: ["trace"],
    picked: copy(TRACE),
    today: copy(TRACE),
    rows: [
      amount("lane", "Wire width", "The width of one copper wire.", 0.01, 0.12, 0.005),
      amount("pitch", "Space between wires", "The distance between wires running side by side, in wire widths.", 1.2, 5, 0.1),
    ],
  },
  {
    name: "circuit-feedback",
    label: "Circuit: backward wires",
    about: "How a wire that runs against the reading direction is drawn.",
    file: "viewer/src/circuit/trace.ts",
    constName: "FEEDBACK",
    layouts: ["circuit"],
    apply: "build",
    probe: "builders",
    builders: ["trace"],
    picked: copy(FEEDBACK),
    today: copy(FEEDBACK),
    rows: [
      amount("from", "Counts as backward from", "How far to the left a wire's end must be before it counts as running backwards.", 0, 3, 0.1),
      pick("color", "Backward wire colour", "The colour of a wire that runs backwards.", "#a9c4dc:Pale tin", "#d9d4c7:Warm silver", "#8fb4ff:Blue", "#e48a5a:Orange"),
    ],
  },
  {
    name: "circuit-mark",
    label: "Circuit: print sizes",
    about: "How big names and details are printed on parts, lids and areas.",
    file: "viewer/src/circuit/marking.ts",
    constName: "MARK",
    layouts: ["circuit"],
    apply: "layout",
    probe: "frame",
    picked: copy(MARK),
    today: copy(MARK),
    rows: [
      amount("least", "Smallest print", "Print smaller than this is left out; the floating name pin shows instead.", 0.02, 0.3, 0.01),
      amount("name", "Name on a part", "The largest a part's printed name gets.", 0.1, 0.8, 0.02),
      amount("detail", "Detail line", "The line under a name (what a part is made of), as a share of the name's size.", 0.3, 1, 0.05),
      amount("lid", "Name on a lid", "A closed container's name, as a share of its lid's short side.", 0.05, 0.3, 0.01),
      amount("lidMin", "Lid name at least", "The smallest a lid's name is printed.", 0.05, 0.6, 0.05),
      amount("lidMax", "Lid name at most", "The largest a lid's name is printed.", 0.3, 3, 0.1),
      amount("zone", "Name on an area", "The largest an area's printed name gets.", 0.1, 0.8, 0.02),
      amount("table", "Name on a table", "The smallest a table's name in a datastore is printed.", 0.01, 0.2, 0.005),
    ],
  },
  {
    name: "circuit-pour",
    label: "Circuit: area colour",
    about: "How strongly an area's colour lies over the board.",
    file: "viewer/src/circuit/boards.ts",
    constName: "POUR",
    layouts: ["circuit"],
    apply: "build",
    probe: "builders",
    builders: ["zone"],
    picked: copy(POUR),
    today: copy(POUR),
    rows: [
      amount("tint", "Area colour strength", "How much of an area's colour shows over the board.", 0, 1, 0.05),
      amount("shade", "Area darkness", "How much darker an area's floor is than its colour.", 0, 1, 0.05),
      amount("line", "Area outline", "How strongly an area's outline shows.", 0, 1, 0.05),
    ],
  },
  {
    name: "circuit-finger",
    label: "Circuit: edge fingers",
    about: "The gold fingers on a board's edge, one per connection that leaves it.",
    file: "viewer/src/circuit/boards.ts",
    constName: "FINGER",
    layouts: ["circuit"],
    apply: "build",
    probe: "builders",
    builders: ["board"],
    picked: copy(FINGER),
    today: copy(FINGER),
    rows: [
      amount("w", "Finger length", "How far a finger reaches into the board.", 0.1, 1, 0.02),
      amount("d", "Finger width", "How wide one finger is.", 0.05, 0.4, 0.01),
      amount("pitch", "Finger spacing", "The distance from one finger to the next.", 0.1, 0.8, 0.02),
      amount("max", "Most fingers", "The most fingers on one board, however many connections leave it.", 1, 30, 1),
    ],
  },
  {
    name: "doors",
    label: "Doors into open areas",
    about: "Where a wire into an opened container lands.",
    file: "viewer/src/view/doors.ts",
    constName: "DOORS",
    layouts: null,
    apply: "layout",
    probe: "frame",
    picked: copy(DOORS),
    today: copy(DOORS),
    hidden: { kinds: "A list of kinds a door is preferred from, not one choice; change it in the file." },
    rows: [flag("on", "Wires go to a door", "A wire into an opened container goes on to the part inside that takes the work in or hands it out. Off: it stops at the container's edge.")],
  },
  {
    name: "reveal",
    label: "Opening reveal",
    about: "The map that opens a level at a time when a page asks for it.",
    file: "viewer/src/view/reveal.ts",
    constName: "REVEAL",
    layouts: null,
    apply: "none",
    probe: "never",
    shows: "when a map opens with ?reveal=1",
    picked: copy(REVEAL),
    today: copy(REVEAL),
    rows: [
      amount("seconds", "Reveal length", "About how long the whole reveal takes, in seconds.", 0.5, 10, 0.5),
      amount("hold", "First pause", "How long the closed map is shown before the first level opens, in seconds.", 0, 3, 0.1),
      amount("shortest", "Shortest step", "The shortest a step of the reveal can be, in seconds.", 0, 2, 0.1),
    ],
  },
  {
    name: "factory",
    label: "Factory",
    about: "Every choice about how the factory layout looks.",
    file: "viewer/src/factory/knobs.ts",
    constName: "PICKED",
    layouts: ["factory"],
    apply: "layout",
    probe: "frame",
    picked: copy(FACTORY_PICKED),
    today: copy(FACTORY_TODAY),
    rows: [
      pick("floor", "Open areas", "How an open area is drawn: glass plates, bays painted on the floor, or bays with low walls.", "plate:Glass plates", "bays:Painted bays", "partitions:Bays with walls"),
      pick("building", "Repository", "An open repository as a glass plate, or as a concrete building with cut-away walls.", "plate:Glass plate", "building:Building"),
      pick("closed", "Closed container", "A closed container as a glass hall, a shed with a sawtooth roof, or a flat roof with a unit per part inside.", "hall:Glass hall", "shed:Shed", "roof:Flat roof"),
      pick("machine", "Module", "A module as a coloured bar, a machine with a hopper and a chute, or a press under a gantry.", "bar:Bar", "machine:Machine", "press:Press"),
      pick("store", "Datastore", "A datastore as a drum, a farm of tanks (one per table), or pallet racks.", "drum:Drum", "tanks:Tanks", "racks:Racks"),
      pick("table", "Table", "A table as a shelf, as one unit of its datastore's kind, or as a stack of totes.", "shelf:Shelf", "store:Like its store", "totes:Totes"),
      pick("gate", "Interface", "An interface as an arch, a dock door per lane, or a gatehouse with a barrier per lane.", "arch:Arch", "dock:Dock doors", "gatehouse:Gatehouse"),
      pick("orb", "Outside service", "An outside service as a globe, a truck at its bay, or a shipping container.", "globe:Globe", "truck:Truck", "container:Container"),
      pick("tablet", "Document", "A document as a tablet, a filing cabinet, or a notice board.", "tablet:Tablet", "cabinet:Cabinet", "board:Notice board"),
      pick("beacon", "Job", "A job as a beacon, a time clock, or a robot arm that swings once per run.", "beacon:Beacon", "clock:Clock", "arm:Robot arm"),
      pick("pebble", "Symbol", "A symbol as a pebble, a crate, or a parts bin.", "pebble:Pebble", "crate:Crate", "bin:Bin"),
      pick("figure", "Person", "A person as a cut-out, or a worker in a hard hat.", "cutout:Cut-out", "worker:Worker"),
      pick("hub", "Hub", "A hub as a turntable, or a round sorter with a chute per connection.", "turntable:Turntable", "sorter:Sorter"),
      pick("belt", "Belts", "Belts with rails, slim rollers, or an overhead track the calls hang from.", "railed:Railed", "roller:Roller", "overhead:Overhead"),
      pick("goods", "What rides the belts", "Trains of crates, one tote per flow, or nothing but the story and live calls.", "trains:Trains", "tote:Totes", "none:Nothing"),
      pick("route", "How belts find their way", "As before, or along aisles: out of other halls, gathered into trunks, with fewer turns.", "today:As before", "aisles:Aisles"),
      pick("plan", "The plan", "A production line; the same line held so opening moves nothing; or held and placed by flow.", "line:Line", "cells:Held line", "flow:Held, by flow"),
      pick("names", "Names", "Names as pins floating over things, or painted on roofs, machines and floors.", "pins:Floating pins", "painted:Painted"),
      pick("colour", "Colour", "Each thing in its kind's colour, or steel machines with colour on panels and floor tape.", "kind:By kind", "safety:Steel and tape"),
      amount("mains", "Utility main from", "Something this many others use becomes a utility main with no belts to it. 0: never.", 0, 20, 1),
      flag("arrows", "Aisle arrows", "Arrows painted down the aisles in the direction work goes."),
      flag("roles", "Parts by role", "A machine is the station for what its module is for."),
      flag("dressing", "Dressing", "A floor-plan sign by the door, a dock door per connection that leaves, bollards and walkway lines."),
      flag("footprintBySize", "Size by code volume", "Scale module footprints modestly by lines of code instead of uniform slots."),
    ],
  },
  {
    name: "factory-xray",
    label: "Factory: opened part",
    about: "How a part opens up in the factory (X-ray).",
    file: "viewer/src/factory/xray.ts",
    constName: "XCARD_PICKED",
    layouts: ["factory"],
    apply: "light",
    probe: "frame",
    shows: "when a part is opened",
    picked: copy(XCARD_PICKED),
    today: copy(XCARD_TODAY),
    rows: [
      pick("card", "The card", "What the opened part stands on: a stack of floors, a workshop floor, a blueprint, or a steel deck.", "stack:Stack of floors", "floor:Workshop floor", "blueprint:Blueprint", "deck:Steel deck"),
      pick("tie", "What holds it up", "A pole, a scissor lift, a hose from the part's back, or crane chains.", "pole:Pole", "scissor:Scissor lift", "hose:Hose", "chains:Chains"),
      pick("files", "A file", "A file as a small machine, a pallet of cartons, or a zone painted on the floor.", "station:Station", "pallet:Pallet", "zone:Painted zone"),
      pick("symbols", "Functions and classes", "Valves down a file's sides, or a parts list on its top.", "valves:Valves", "list:Parts list"),
      pick("links", "A connection", "A belt stub with a tote, a pipe with flanges, or an arrow painted on the floor.", "belt:Belt stub", "pipe:Pipe", "arrow:Painted arrow"),
      pick("route", "To the cited file", "From a connection to the file it cites: painted lanes, an overhead rail, a small conveyor, or nothing.", "lanes:Lanes", "rail:Rail", "conveyor:Conveyor", "none:Nothing"),
      pick("notes", "A note", "A stack light on the file, a sign on a post, or a beacon on the floor.", "stack:Stack light", "sign:Sign", "beacon:Beacon"),
      pick("name", "The part's name", "Stencilled on the floor, or on a raised name plate.", "stencil:Stencil", "plate:Name plate"),
      pick("children", "A part inside", "As its part on the map on a painted pad, or as a crate in its colour.", "part:Its part", "crate:Crate"),
      pick("plain", "Nothing measured", "A part with nothing measured: itself on a notice board with what is known, or words only.", "board:Notice board", "words:Words only"),
    ],
  },
  {
    name: "look",
    label: "Look",
    about: "How every map is lit, shaded and finished. Without a graphics card the map steps down to a cheaper look by itself.",
    file: "viewer/src/scene/look.ts",
    constName: "PICKED",
    layouts: null,
    apply: "look",
    probe: "always",
    picked: copy(LOOK_PICKED),
    today: copy(LOOK_TODAY),
    rows: [
      pick("light", "Light", "One sun and the sky; a studio key, fill and rim; or a soft room round the map that metal parts mirror.", "today:Sun and sky", "studio:Studio", "room:Room"),
      pick("tone", "Colour curve", "How light turns into screen colour: clipped, neutral, filmic (richer contrast) or soft.", "none:Clipped", "neutral:Neutral", "filmic:Filmic", "agx:Soft"),
      pick("finish", "Part finish", "Slightly glossy plastic that glows a little, satin, or chalky matte like a model.", "today:Glossy", "satin:Satin", "matte:Matte"),
      pick("metal", "Metal", "Gold, copper and tin painted flat, or real metal that catches highlights.", "flat:Painted", "metal:Real metal"),
      pick("shadow", "Shadows", "None; a soft blob under each part; soft shadows from above; or slanted sun shadows.", "none:None", "contact:Blob under parts", "soft:Soft", "sun:Sun"),
      pick("ao", "Corner shading", "Corners and gaps between parts darken the way they do in real light.", "off:Off", "on:On"),
      pick("edges", "Edges", "Thin light lines on every box, dark ink lines, one even outline round shapes, or none.", "today:Light lines", "ink:Ink lines", "outline:Outline", "none:None"),
      pick("glow", "Glow", "What is lit to be seen (lights, gauges, the selection) glows softly into the dark round it.", "off:Off", "lights:Lights glow"),
      pick("aa", "Sharpness", "Smoothed at the screen's resolution, drawn larger and shrunk (sharpest), or one cheap smoothing pass.", "msaa:Smoothed", "super:Extra sharp", "fast:Fast"),
      pick("backdrop", "Behind the map", "One flat colour, lighter behind the map and darker at the corners, or a workbench mat under it.", "today:Flat", "vignette:Vignette", "bench:Workbench"),
      pick("ui", "Panels", "Solid; see-through glass (68% over a blur); frosted, 95% over the blur so text reads over any part of the map; tinted with the accent; a drawing's outline on the page's dark; raised slate slabs; or ink, the highest contrast.", "today:Solid", "glass:Glass", "frosted:Frosted", "tinted:Tinted", "outline:Outline", "slate:Slate", "ink:Ink"),
    ],
  },
  {
    name: "story",
    label: "Story motion",
    about: "How a story moves over the map while it plays.",
    file: "viewer/src/story/motion.ts",
    constName: "PICKED",
    layouts: null,
    apply: "none",
    probe: "never",
    shows: "while a story plays",
    picked: copy(MOTION_PICKED),
    today: copy(MOTION_TODAY),
    rows: [
      pick("play", "How a story is told", "Chapter by chapter, landing on each stop; or as a handful of animated scenes, one per beat of the story.", "stops:Stop by stop", "scenes:Scenes"),
      pick("camera", "Camera between stops", "Pull out and ride in at every hop; one wide shot then glide along; hold one shot; or follow the marker.", "today:Pull out each hop", "glide:Glide", "still:Hold still", "follow:Follow"),
      pick("mover", "What travels", "A white ball and a comet, the comet alone, or the ball alone.", "today:Ball and comet", "comet:Comet", "ball:Ball"),
      pick("route", "The route", "Each hop draws in on its own; the chapter's route only; or the whole route ahead, dashed where it is going.", "today:Each hop", "one:Chapter only", "ahead:Route ahead"),
      pick("land", "Arriving", "A plate flashes and an outline pulses; a small ring opens once; or the roof takes the comet's colour.", "today:Flash", "ring:Ring", "glow:Glow"),
      pick("names", "Names", "The marker's name, the part's name and the card; the card alone; or the marker's name alone.", "today:All three", "card:Card", "pin:Marker name"),
      pick("spot", "Spotlight", "On once the marker rests; on all the time; a ring without dimming; or none.", "today:When resting", "steady:Always", "ring:Ring only", "off:Off"),
      pick("inside", "Stops inside a closed part", "Each its own stop; one stop that names them; or the part opens while the story is inside.", "today:Each a stop", "fold:One stop", "open:Opens"),
      pick("beat", "How long a stop lasts", "By the wire's length; the same for every hop; or as long as its sentence needs.", "today:By length", "even:Even", "words:By words"),
      pick("pause", "Moments", "A moment leaves the map still; the camera stays put; or the person says it, spotlit.", "today:Still", "hold:Hold", "person:Person"),
      pick("chapter", "A new chapter", "Nothing marks it; its name shows; its route draws in first; or both.", "today:Nothing", "title:Name", "trace:Route", "both:Both"),
      pick("overview", "Before Start", "The route over the map as framed; framed to fill the screen; or filled and drawn in chapter by chapter.", "today:As framed", "fill:Filled", "draw:Drawn in"),
    ],
  },
  {
    name: "story-pace",
    label: "Story pace",
    about: "How long each stage of a played story lasts, in seconds at speed 1.",
    file: "viewer/src/story/pace.ts",
    constName: "PACE_PICKED",
    layouts: null,
    apply: "none",
    probe: "never",
    shows: "while a story plays",
    picked: copy(PACE_PICKED),
    today: copy(PACE_PICKED),
    rows: [
      amount("title", "Chapter name", "Seconds the chapter's name shows over the map as it begins.", 0, 5, 0.1),
      amount("trace", "Route draws in", "Seconds the chapter's route takes to draw itself in before the marker sets off.", 0, 5, 0.1),
      amount("establish", "Wide shot", "Seconds the chapter's wide shot is held before the marker sets off.", 0.5, 6, 0.1),
      amount("travel", "A hop", "Seconds the marker takes from one stop to the next.", 0.3, 6, 0.1),
      amount("read", "Reading a stop", "Seconds on each stop inside a chapter once the marker lands.", 0.3, 8, 0.1),
      amount("end", "The last stop", "Seconds on a chapter's last stop before the next chapter begins.", 0.3, 10, 0.1),
      amount("why", "Why card", "How long the why card keeps a stop, as a share of the time its sentence takes to read.", 0, 3, 0.05),
      amount("ask", "Countdown", "Seconds before a step that does not always happen goes on by itself.", 1, 15, 0.5),
      amount("overview", "Overview", "Seconds each chapter's route takes to draw in on the overview, before Start.", 0, 2, 0.05),
      amount("uncover", "Uncover", "Seconds the map takes, on Play from the overview, to open from its repositories to the deepest level while the camera flies in to the first chapter. 0 goes straight to the first chapter.", 0, 8, 0.1),
    ],
  },
  {
    name: "story-scenes",
    label: "Story scenes",
    about: "How a story told as scenes is timed, in seconds at speed 1, and what happens when a scene ends.",
    file: "viewer/src/story/scenes.ts",
    constName: "SCENES_PICKED",
    layouts: null,
    apply: "none",
    probe: "never",
    shows: "while a story plays as scenes",
    picked: copy(SCENES_PICKED),
    today: copy(SCENES_PICKED),
    rows: [
      amount("hop", "A hop", "Seconds a request takes from one part of the code to another.", 0.2, 2, 0.05),
      amount("quick", "Quick hops", "How much quicker a hop inside one part, or through a step that only passes work along, is: a share of a hop.", 0.1, 1, 0.01),
      amount("back", "Coming back", "How long a call takes to come back, as a share of the hop out.", 0.1, 1, 0.05),
      amount("ask", "Question held", "Seconds a question waits at its part before the part answers.", 0, 3, 0.1),
      amount("hold", "Answer held", "Seconds an answer is held before the story moves on.", 0.2, 4, 0.1),
      amount("moment", "A moment", "Seconds for something the person says or does.", 0.5, 5, 0.1),
      amount("echo", "Loop echoes", "How fast a loop's later passes play, as a share of the first pass's time.", 0.05, 1, 0.05),
      amount("stagger", "Side by side", "Seconds after the track before it that a side-by-side track starts.", 0, 3, 0.1),
      amount("lead", "Before", "Seconds before a scene's first movement.", 0, 2, 0.05),
      amount("tail", "After", "Seconds after a scene's last movement.", 0, 2, 0.05),
      amount("steepest", "Steepest view", "How steeply a scene's still shot may look down to fill the space above the dock, in degrees. 50 keeps the map's own tilt.", 50, 88, 1),
      pick("advance", "When a scene ends", "Wait for Next, or go on to the next scene by itself.", "wait:Wait for Next", "auto:Go on"),
    ],
  },
  {
    name: "embed",
    label: "Embedded map",
    about: "How a map embedded in another page behaves in a narrow frame, such as a phone.",
    file: "viewer/src/ui/embedLook.ts",
    constName: "PICKED",
    layouts: null,
    apply: "light",
    probe: "never",
    shows: "in a frame narrower than 600 px (try the phone or embed size)",
    picked: copy(EMBED_PICKED),
    today: copy(EMBED_TODAY),
    rows: [
      pick("corner", "Depth and layout controls", "In the top-left corner; behind one View button; folded away while a story plays; or drawn by the page around.", "today:Corner", "menu:View button", "quiet:Hidden in stories", "page:By the page"),
      pick("depth", "Depth control", "One button per level, minus and plus round the level's name, or a list.", "today:Buttons", "stepper:Minus and plus", "list:List"),
      pick("chip", "What the map shows", "The chip saying what the map is narrowed to: wide, one line, short, or left out.", "today:Wide", "line:One line", "short:Short", "off:Off"),
      pick("name", "Story name card", "Always to the right, whichever side has room, along the top, or left out.", "today:Right", "flip:Where there is room", "top:Top", "off:Off"),
      pick("details", "Reading a part", "A side panel, a sheet rising from the foot, or the full viewer in a new tab.", "today:Side panel", "sheet:Sheet", "full:Full viewer"),
      pick("touch", "Fingers on the map", "One finger moves the map; direct control; one finger scrolls the page and two move the map; or tap to start.", "today:One finger", "direct:Direct", "two:Two fingers", "tap:Tap to start"),
    ],
  },
  {
    name: "fit",
    label: "Fit",
    about: "How Fit frames the map. A change shows the next time Fit is pressed, never by itself.",
    file: "viewer/src/scene/framing.ts",
    constName: "FIT_PICKED",
    layouts: null,
    apply: "none",
    probe: "never",
    shows: "when Fit is pressed",
    picked: copy(FIT_PICKED),
    today: copy(FIT_TODAY),
    rows: [
      { field: "tilt", label: "Camera tilt", hint: "How steeply the camera looks down, in degrees: 90 is straight down. A low tilt shows the sides of parts; a steep one fits a longer board.", kind: "range", min: 30, max: 85, step: 5, choices: choices([40, "40°"], [50, "50°"], [60, "60°"], [65, "65°"], [70, "70°"]) },
      amount("margin", "Room round the map", "The share of the screen left empty round the map on each side.", 0, 0.3, 0.01),
      pick("turn", "Which way it faces", "The layout's own direction, square to the board, or with the board's long side across the screen.", "layout:The layout's own", "square:Square on", "long:Long side across"),
      flag("avoidCovers", "Keep clear of panels", "Leave out the edges of the screen that bars and panels cover."),
      pick("covers", "Corner boxes Fit clears", "Bars: Fit clears only the top and bottom bars. All: also clears the mini-map, embed corner controls and an open tray when overlapped.", "bars:Bars only", "all:Bars and corners"),
    ],
  },
  {
    name: "first-view",
    label: "First view",
    about: "What a first-time reader sees at Fit: legible landmarks, region titles, opening depth and calmer plates.",
    file: "viewer/src/view/firstView.ts",
    constName: "PICKED",
    layouts: null,
    apply: "layout",
    probe: "always",
    picked: copy(FIRST_PICKED),
    today: copy(FIRST_TODAY),
    rows: [
      { field: "landmarks", label: "Landmarks kept named", hint: "How many top-ranked landmarks always keep a readable name pin at Fit. 0 keeps the older dozen pins.", kind: "number", min: 0, max: 16, step: 1, choices: choices([0, "0 (today)"], [4, "4"], [8, "8"], [12, "12"]) },
      { field: "floor", label: "Minimum print size", hint: "Printed labels smaller than this many CSS pixels at the current view hide until you zoom in.", kind: "number", min: 0, max: 20, step: 1, choices: choices([0, "0 (today)"], [10, "10 px"], [12, "12 px"], [14, "14 px"]) },
      { field: "titles", label: "Region title size", hint: "Minimum CSS pixel size a region's title grows toward at Fit where it has room.", kind: "number", min: 0, max: 24, step: 1, choices: choices([0, "0 (today)"], [12, "12 px"], [14, "14 px"], [16, "16 px"]) },
      pick("open", "Opening depth rule", "Breadth opens by importance; salient opens containers hiding entry points, stores, outside services and people first.", "breadth:By importance", "salient:Salient parts first"),
      pick("budget", "First-view shape budget", "Fixed keeps 40 shapes on every screen; screen scales the budget between 12 and 60 from free screen area.", "fixed:Fixed (40)", "screen:By screen area"),
      flag("zoomAtFit", "Zoom-open at Fit", "Whether huge boards open zones while the camera rests at Fit."),
      { field: "trace", label: "Cross-region trace width", hint: "Minimum CSS pixel width for bundled links between regions at Fit.", kind: "number", min: 0, max: 5, step: 0.5, choices: choices([0, "0 (today)"], [1.5, "1.5 px"], [2, "2 px"], [3, "3 px"]) },
      pick("hairlines", "Inside-area hairlines", "Hide sub-pixel links inside one area at far views until you zoom in.", "drawn:Drawn", "hidden:Hidden until zoomed in"),
      { field: "stores", label: "Datastore size floor", hint: "Minimum footprint of a circuit datastore relative to the median part.", kind: "number", min: 0, max: 3, step: 0.5, choices: choices([0, "0 (today)"], [1, "1× median"], [1.5, "1.5× median"]) },
      { field: "trucks", label: "Outside-service truck cap", hint: "Maximum footprint of a factory truck relative to the median part.", kind: "number", min: 0, max: 4, step: 0.5, choices: choices([0, "0 (today)"], [2, "2× median"], [3, "3× median"]) },
      pick("starts", "Start pin ranking", "Which entry points carry the Start pin when no flow is selected.", "flows:Most flows", "important:Most important"),
      pick("embedLayout", "Default embed layout", "Which layout an embedded map opens in when no layout is specified.", "atlas:Atlas default", "circuit:Always Circuit"),
      pick("minis", "Closed-lid mini-models", "Whether mini-models under a closed circuit lid use part colours or a quiet single tone.", "colour:Part colours", "quiet:Quiet single tone"),
      pick("masks", "Board solder masks", "Calm replaces the red board colour with slate so normal boards do not look like errors.", "all:All colours", "calm:Calm (no red)"),
      pick("header", "Header line", "Title only, a 60-character title and summary line, or that line plus a counts strip.", "title:Title only", "line:60-char line", "counts:Line and counts"),
      flag("embedHeader", "Show header in embeds", "Show the one-line header inside embedded maps under the corner controls."),
      { field: "room", label: "Screen room per name", hint: "Square CSS pixels required per first-view name pin (minimum 6 names kept). 0 disables the cap.", kind: "number", min: 0, max: 80000, step: 5000, choices: choices([0, "0 (no cap)"], [25000, "25k px²"], [40000, "40k px²"], [60000, "60k px²"]) },
      { field: "near", label: "Names close in", hint: "Closer than Fit, a part at least this many pixels wide has its name when its own print does not read. 0 keeps the first view's names only.", kind: "number", min: 0, max: 120, step: 5, choices: choices([0, "0 (off)"], [30, "30 px"], [40, "40 px"], [60, "60 px"]) },
      { field: "upright", label: "Board on an upright phone", hint: "Width over depth the circuit's board is planned at on a phone held upright. 0 keeps the shape every screen gets. Read when a map opens.", kind: "number", min: 0, max: 1.2, step: 0.05, choices: choices([0, "0 (same as a desktop)"], [0.5, "0.5"], [0.7, "0.7"]) },
      flag("phone", "Phone chrome layout", "Give the title room, move depth first in the bar, and hide the mini-map under 600 px."),
    ],
  },
  {
    name: "landmarks",
    label: "Landmarks",
    about: "Weights that decide which parts keep a readable name pin at Fit.",
    file: "viewer/src/view/landmarks.ts",
    constName: "LANDMARK",
    layouts: null,
    apply: "layout",
    probe: "frame",
    picked: copy(LANDMARK),
    today: copy(LANDMARK),
    hidden: { role: "Per-role weights live in a nested object rather than a single row." },
    rows: [
      amount("importance", "Importance weight", "How strongly `layout.importance` boosts a part in landmark ranking.", 0, 10, 0.5),
      amount("area", "Footprint area weight", "How strongly a part's footprint area boosts its landmark score.", 0, 10, 0.5),
      amount("degree", "Link count weight", "How strongly incoming and outgoing link counts boost a part's landmark score.", 0, 10, 0.5),
      amount("perRole", "Max per role", "Maximum landmarks allowed from any one role so datastores do not take every slot.", 1, 8, 1),
    ],
  },
  {
    name: "heroes",
    label: "Semantic hero shapes",
    about: "How architecture concepts (agents, models, queues, gateways, plugins, auth) and link types are drawn.",
    file: "viewer/src/view/concepts.ts",
    constName: "HERO_PICKED",
    layouts: null,
    apply: "build",
    probe: "frame",
    picked: copy(HERO_PICKED),
    today: copy(HERO_TODAY),
    rows: [
      pick("mode", "Hero shapes", "Use hero shapes on key landmarks, on every matching part, or turn them off.", "landmarks:Landmarks only", "all:All matching parts", "off:Off"),
      amount("max", "Hero budget", "Maximum number of parts per scene upgraded to hero shapes.", 0, 12, 1),
      flag("linkKinds", "Link treatments", "Give call, event, store, and auth links distinct accents and dash patterns."),
      flag("subtypes", "Subtype accents", "Show IC package families, datastore subtypes, and interface protocols."),
      pick("agentStyle", "Agent design", "How an AI agent is drawn: a two-legged mech, a heavy assault mech, a four-legged walker mech, a slim humanoid frame, a tank mech, a robot on legs, under a visor dome, a tower of racks, a six-legged walker, a drone over its pad, one great eye on a mast, a robot arm, or a tracked rover.", "mech:Mech", "assault:Assault mech", "walker:Four-legged walker", "frame:Humanoid frame", "tank:Tank mech", "beam:BEAM bot", "visor:Visor head", "tower:Dual-core tower", "spider:Six-legged walker", "drone:Drone over its pad", "sentinel:Eye on a mast", "arm:Robot arm", "rover:Tracked rover"),
      pick("modelStyle", "Model design", "How an AI model is drawn: a jar with a glowing core, a folded brain under glass, a black slab with lit strata, a cube of cubes, a core held by rings, or a cut crystal.", "today:Jar with a core", "brain:Brain under glass", "monolith:Lit slab", "tensor:Cube of cubes", "reactor:Core in rings", "crystal:Cut crystal"),
      pick("botStyle", "Chat bot design", "How a chat bot is drawn: one of the mechs with a speech bubble, today's masts, a speech bubble, a satellite dish, an old terminal, a radio mast, or a smart speaker.", "talk-mech:Mech + bubble", "talk-assault:Assault mech + bubble", "talk-walker:Walker + bubble", "talk-frame:Frame + bubble", "talk-tank:Tank mech + bubble", "today:Masts", "speech:Speech bubble", "dish:Satellite dish", "terminal:Old terminal", "antenna:Radio mast", "puck:Smart speaker"),
      pick("queueStyle", "Queue design", "How a message queue is drawn: today's slot rack, capsules in a tube, parcels on a conveyor, stacked trays, a ring buffer, or a hopper.", "today:Slot rack", "tube:Capsules in a tube", "conveyor:Parcels on a belt", "stack:Stacked trays", "ring:Ring buffer", "hopper:Hopper"),
      pick("gatewayStyle", "Gateway design", "How a gateway is drawn: today's bridge, a gate arch, a turnstile, a portcullis, a valve on a pipe, or a router with antennas.", "today:Bridge", "arch:Gate arch", "turnstile:Turnstile", "portcullis:Portcullis", "valve:Valve on a pipe", "router:Router"),
      pick("pluginStyle", "Plugin design", "How a plugin is drawn: today's cartridge, a jigsaw piece, a plug over its socket, a card in a dock, stacked bricks, or a stick in a port.", "today:Cartridge", "puzzle:Jigsaw piece", "socket:Plug and socket", "dock:Card in a dock", "brick:Stacked bricks", "stick:Stick in a port"),
      pick("authStyle", "Auth design", "How sign-in and security are drawn: today's isolator, a padlock, a vault door, a card reader, a shield, or a fingerprint pad.", "today:Isolator", "padlock:Padlock", "vault:Vault door", "keycard:Card reader", "shield:Shield", "print:Fingerprint pad"),
    ],
  },
  {
    name: "part-marks",
    label: "Notes, levers and lamps on a part",
    about: "Where the small things a part carries sit (note tiles, a decision's lever, a lifecycle's lamps), so they do not hide the part from the front.",
    file: "viewer/src/view/partMarks.ts",
    constName: "PART_MARK_PICKED",
    layouts: null,
    apply: "layout",
    probe: "frame",
    picked: copy(PART_MARK_PICKED),
    today: copy(PART_MARK_TODAY),
    rows: [
      pick("notes", "Notes", "Where a part's note tiles sit: today's row along the front of the roof, the back of the roof, a stack at the back corner, a bar per kind of note, lights in the board behind, pennants on a mast, a strip floating overhead, or on the right-hand wall.", "roof:Front of the roof", "back:Back of the roof", "spine:Stack at the back corner", "bars:Bar per kind", "leds:Lights in the board behind", "mast:Pennants on a mast", "halo:Strip overhead", "side:Right-hand wall"),
      pick("levers", "Decision levers", "How the lever where flows part stands: today's tall lever, a short one, a flat sign with the way taken lit, at the foot of the back of the part, or at its right-hand foot.", "lever:Tall lever", "short:Short lever", "flat:Flat sign", "floor:At the foot, behind", "side:At the foot, right"),
      pick("lamps", "State lamps", "Where a lifecycle's lamps sit: today's ring floating over the roof, a ring hugging the roof, a row along the back of the roof, a row on the board behind, or a ring on the board around the part.", "halo:Ring overhead", "low:Ring on the roof", "back:Row at the back", "floor:Row on the board behind", "skirt:Ring around the foot"),
      amount("near", "How near before notes show", "How close the camera must come before note tiles show, against today's distance (1).", 0.2, 1.5, 0.1),
    ],
  },
  {
    name: "families",
    label: "Shape families at Fit",
    about: "At Fit every part draws as one of six families (code, store, way in, outside service, person, shared rail); what each part is for shows once you zoom in.",
    file: "viewer/src/view/families.ts",
    constName: "FAMILY_PICKED",
    layouts: ["circuit", "factory"],
    apply: "build",
    probe: "frame",
    picked: copy(FAMILY_PICKED),
    today: copy(FAMILY_TODAY),
    rows: [
      flag("twoLevel", "Six families from afar", "From afar every part draws as its family's plain part; up close it draws as what it is for. Off: every part as itself at every distance."),
      amount("zoomIn", "Zoom past Fit", "How many times nearer than Fit the camera must be before parts show what they are for.", 1, 4, 0.1),
      amount("nearPx", "Part size on screen (px)", "How big a part must be on screen, in pixels, before it shows what it is for.", 12, 120, 4),
      pick("levelBy", "Measured from", "What decides when a part shows what it is for. Each part: its own distance from the camera, so tilting the camera flips far parts between design and stand-in. The view: how far the camera is from what it looks at, so only zooming changes it.", "part:Each part (today)", "view:The view (never flips on tilt)"),
      flag("patternsNear", "Link kinds only up close", "At Fit links are plain copper or belts; reads, writes and notifies show their patterns once you zoom past Fit. Off: patterns at every distance."),
      ...FAMILY_PART_ROWS.map(([base, label, hint]) => pick(`${base}Style`, label, hint, ...familyStyleChoices(base))),
    ],
  },
  {
    name: "cues",
    label: "One-shot motion cues",
    about: "Brief one-shot motion cues on hover, selection, and after opening reveals.",
    file: "viewer/src/view/cues.ts",
    constName: "CUE_PICKED",
    layouts: null,
    apply: "none",
    probe: "never",
    picked: copy(CUE_PICKED),
    today: copy(CUE_TODAY),
    rows: [
      flag("enabled", "Motion cues", "Allow brief one-shot hover, select, and boot-wave motion cues while idle."),
      amount("hoverMs", "Hover pulse (ms)", "Duration of the brief upward nudge when pointing at a part.", 0, 600, 20),
      amount("selectMs", "Select pulse (ms)", "Duration of the brief settle bounce when selecting a part.", 0, 800, 20),
      flag("bootWave", "Reveal boot wave", "Ripple a gentle wave across start parts once an opening reveal finishes."),
    ],
  },
  {
    name: "ui",
    label: "App chrome",
    about: "The panels, bar and pickers around the map: text sizes, the bar, the shape key, the \"why\" line, the viewpoint picker, and how viewpoints show what they ask about (round 22 UI rework).",
    file: "viewer/src/ui/uiLook.ts",
    constName: "PICKED",
    layouts: null,
    apply: "light",
    probe: "always",
    picked: copy(UI_PICKED),
    today: copy(UI_TODAY),
    rows: [
      pick("type", "Text sizes", "Seven text sizes for the whole UI: compact, close to 0.4.0 (smallest 11 px); standard, nothing under 12 px; large, a step up for reading at a distance; tight, the 12 px floor with flatter steps and closer lines; mono, the code face for everything; or editorial, serif names and spaced capitals for small labels.", "compact:Compact (11 px floor)", "standard:Standard (12 px floor)", "large:Large (13 px floor)", "tight:Tight", "mono:Mono", "editorial:Editorial"),
      pick("unavailable", "A viewpoint with no data", "When the map cannot answer a viewpoint (no tests recorded, nothing marked sensitive): offer it anyway; grey it out with the reason; grey it out and put it last; offer it with a 'nothing here yet' tag; or leave it out.", "show:Offer it", "disable:Grey out with reason", "last:Grey out, last", "note:Offer with a tag", "hide:Leave out"),
      pick("dim", "Links a viewpoint does not ask about", "Quieter; glass, the way a filter does; quieter, and so is every link it does not stress; left as drawn, so only the stressed links change; or not drawn at all (breaks the research's rule that the pattern of links never changes; here to compare).", "faint:Quieter", "glass:Glass", "rest:All but stressed quieter", "off:As drawn", "hide:Not drawn"),
      pick("bar", "The bar", "Its groups named (Go, Depth, Look, Read); no names, a line between groups; each group a rounded block; as wide as its buttons and centred; or slim, 40 px high.", "labels:Named groups", "plain:Plain", "pills:Pills", "floating:Floating", "slim:Slim"),
      pick("key", "Shape key", "Rows with a plain mark, the name, how many and what it is; the family's colour in place of the mark (0.4.0); one line of chips; two columns of cards; or a bar per shape as long as its count.", "glyph:Marks", "swatch:Colour squares", "chips:Chips", "grid:Cards", "bars:Count bars"),
      pick("why", "Why it looks like this", "Under a selected part's name: both clauses on one line; two lines headed Shape and Colour; two pills; folded under a 'Why it looks like this' toggle; or not shown.", "sentence:One line", "stacked:Two lines", "chips:Pills", "fold:Folded", "off:Off"),
      pick("cards", "Viewpoint picker", "A card each with its question and who it is for; name and question only; one column of rows; a row of names, the question on hover; or cards that say how many things on this map answer them.", "cards:Cards", "compact:Compact", "list:List", "chips:Names", "count:With counts"),
    ],
  },
];

// -- rows from the table -----------------------------------------------------------------------------------------

function rowsOf(set: KnobSet): Row[] {
  return set.rows.map((spec) => ({
    ...spec,
    id: `${set.name}.${spec.field}`,
    set,
    knob: set.name,
    group: set.label,
    today: (set.today[spec.field] ?? null) as Value,
    picked: (set.picked[spec.field] ?? null) as Value,
  }));
}

export const ROWS: Row[] = KNOB_SETS.flatMap(rowsOf);

export const rowById = (id: string): Row | undefined => ROWS.find((row) => row.id === id);

/** Whether a row draws in a layout. */
export const inLayout = (row: Row, layout: string): boolean => !row.set.layouts || row.set.layouts.includes(layout);

/** Two values the same, for a row: numbers to six places. */
export function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 1e-6;
  return a === b;
}

const roundTo = (value: number, step: number) => {
  const places = Math.max(0, Math.ceil(-Math.log10(step)));
  return +(Math.round(value / step) * step).toFixed(places);
};

/**
 * The options a row is compared across: its own choices, or for a number a spread round the pick (half, three
 * quarters, the pick, half as much again, double) kept inside its range. The picked and today values are
 * always among them.
 */
export function optionsOf(row: Row): Choice[] {
  if (row.kind === "boolean") return [{ value: false, label: "Off" }, { value: true, label: "On" }];
  let out: Choice[];
  if (row.choices) out = [...row.choices];
  else {
    const base = typeof row.picked === "number" ? row.picked : 1;
    const step = row.step ?? 0.01;
    const values = [0.5, 0.75, 1, 1.5, 2].map((k) => roundTo(Math.min(row.max ?? Infinity, Math.max(row.min ?? -Infinity, base * k)), step));
    out = [...new Set(values)].map((value) => ({ value, label: String(value) }));
  }
  for (const value of [row.picked, row.today]) {
    if (value != null && !out.some((c) => same(c.value, value))) out.push({ value, label: String(value) });
  }
  if (row.kind === "number" || row.kind === "range") out.sort((a, b) => Number(a.value) - Number(b.value));
  return out;
}

/** The words for a value of a row: its choice's label, or the value. */
export function labelOf(row: Row, value: unknown): string {
  if (row.kind === "boolean") return value ? "On" : "Off";
  const choice = optionsOf(row).find((c) => same(c.value, value));
  return choice ? choice.label : String(value);
}

/** Parse what a control holds back into the row's kind of value. */
export function parseValue(row: Row, text: string): Value {
  if (row.kind === "boolean") return text === "true";
  if (row.kind === "number" || row.kind === "range") {
    const n = Number(text);
    return Number.isFinite(n) ? n : (row.picked as number);
  }
  const choice = optionsOf(row).find((c) => String(c.value) === text);
  return choice ? choice.value : text;
}
