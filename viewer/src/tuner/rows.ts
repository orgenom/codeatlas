// The tuner page's rows, as data: one entry per knob set (an object registered with `knobs.register`), each with
// the rows it offers. The page, the copy box, the presets and the tests all read this table; nothing about a row
// is written anywhere else.
//
// A row says what it is called, a hint in plain words, what kind of control it takes and its choices. Its
// "picked" value (what ships) is read from the knob set's own object, so it cannot drift from the code. Fields a
// set has that make no sense as a row are listed in `hidden` with the reason, and the tests hold every field to one
// or the other.
//
// A choice stands here while it is open. Once a round is settled, the designs that were not picked leave the
// viewer with their rows, so nobody downloads them; docs/extending.md says how to add one back as a plugin.
import { CHASSIS } from "../circuit/chassis";
import { CUT } from "../circuit/cut";
import { FINGER, POUR } from "../circuit/boards";
import { PLAN } from "../circuit/floorplan";
import { MARK } from "../circuit/marking";
import { SMALL } from "../circuit/small";
import { FEEDBACK, TRACE } from "../circuit/trace";
import { FACTORY } from "../factory/knobs";
import { FIT_PICKED } from "../scene/framing";
import { FULL } from "../scene/look";
import { PICKED as MOTION_PICKED } from "../story/motion";
import { PACE_PICKED } from "../story/pace";
import { SCENES_PICKED } from "../story/scenes";
import { PICKED as BOARD_PICKED } from "../view/board";
import { DOORS } from "../view/doors";
import { PICKED as FIRST_PICKED } from "../view/firstView";
import { LANDMARK } from "../view/landmarks";
import { REVEAL } from "../view/reveal";
import { HERO } from "../view/concepts";
import { CUE_PICKED } from "../view/cues";
import { PART_MARK_PICKED } from "../view/partMarks";
import { FAMILY } from "../view/families";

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

// -- the table ---------------------------------------------------------------------------------------------------

export const KNOB_SETS: KnobSet[] = [
  {
    name: "board",
    label: "The board: full and clear",
    about: "How much room parts have, how big they are and which of them stand out.",
    file: "viewer/src/view/board.ts",
    constName: "PICKED",
    layouts: ["circuit", "factory"],
    apply: "build",
    probe: "frame",
    picked: copy(BOARD_PICKED),
    rows: [
      amount("partGap", "Room between parts", "In columns: the space between two parts. Less makes parts larger on screen, more makes wires easier to follow.", 0.05, 0.8, 0.05),
      amount("regionGap", "Room between areas", "In columns: the space between two areas, where most wires run.", 0.05, 1.2, 0.05),
      amount("head", "Room for an area's name", "In columns: how deep the strip at an area's back edge is, where its name is printed.", 0.2, 0.8, 0.02),
      amount("grow", "How big parts are", "Every part this many times its own size.", 0.7, 2, 0.1),
      amount("special", "Special parts", "How much bigger again an agent, a model, a gateway, a queue, a plugin or sign-in is.", 1, 3, 0.1),
      amount("important", "Stores and ways in", "How much bigger again a store, a way in or a guarded part is.", 1, 2.5, 0.05),
      amount("arrow", "Arrowheads", "How big the arrowhead at the end of a circuit's wire is.", 0.5, 4, 0.1),
      amount("cardPrint", "Print on an opened part", "How much larger the words on an opened part's card are.", 0.8, 2, 0.05),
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
    rows: [
      amount("seconds", "Reveal length", "About how long the whole reveal takes, in seconds.", 0.5, 10, 0.5),
      amount("hold", "First pause", "How long the closed map is shown before the first level opens, in seconds.", 0, 3, 0.1),
      amount("shortest", "Shortest step", "The shortest a step of the reveal can be, in seconds.", 0, 2, 0.1),
    ],
  },
  {
    name: "factory",
    label: "Factory",
    about: "What the factory layout can be tuned by.",
    file: "viewer/src/factory/knobs.ts",
    constName: "FACTORY",
    layouts: ["factory"],
    apply: "layout",
    probe: "frame",
    picked: copy(FACTORY),
    rows: [amount("mains", "Utility main from", "Something this many others use becomes a utility main with no belts to it. 0: never.", 0, 20, 1)],
  },
  {
    name: "look",
    label: "Look",
    about: "How every map is lit, shaded and finished. Without a graphics card the map steps down to a cheaper look by itself.",
    file: "viewer/src/scene/look.ts",
    constName: "FULL",
    layouts: null,
    apply: "look",
    probe: "always",
    picked: copy(FULL),
    rows: [
      pick("shadow", "Shadows", "A soft blob under each part, or slanted sun shadows.", "contact:Blob under parts", "sun:Sun"),
      pick("ao", "Corner shading", "Corners and gaps between parts darken the way they do in real light.", "off:Off", "on:On"),
      pick("edges", "Edges", "Dark ink lines on every box, or one even outline round shapes.", "ink:Ink lines", "outline:Outline"),
      pick("glow", "Glow", "What is lit to be seen (lights, gauges, the selection) glows softly into the dark round it.", "off:Off", "lights:Lights glow"),
      pick("aa", "Sharpness", "Smoothed at the screen's resolution, or drawn larger and shrunk (sharpest).", "msaa:Smoothed", "super:Extra sharp"),
    ],
  },
  {
    name: "story",
    label: "Stories",
    about: "How a story is told. How long each stage lasts and how a scene moves are the next two groups.",
    file: "viewer/src/story/motion.ts",
    constName: "PICKED",
    layouts: null,
    apply: "none",
    probe: "never",
    shows: "while a story plays",
    picked: copy(MOTION_PICKED),
    rows: [
      pick("play", "How a story is told", "Chapter by chapter, landing on each stop; or as a handful of animated scenes, one per beat of the story.", "stops:Stop by stop", "scenes:Scenes"),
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
    rows: [
      { field: "tilt", label: "Camera tilt", hint: "How steeply the camera looks down, in degrees: 90 is straight down. A low tilt shows the sides of parts; a steep one fits a longer board.", kind: "range", min: 30, max: 85, step: 5, choices: choices([40, "40°"], [50, "50°"], [60, "60°"], [65, "65°"], [70, "70°"]) },
      amount("margin", "Room round the map", "The share of the screen left empty round the map on each side.", 0, 0.3, 0.01),
    ],
  },
  {
    name: "first-view",
    label: "First view",
    about: "What a first-time reader sees at Fit: legible landmarks, region titles and how wide links are.",
    file: "viewer/src/view/firstView.ts",
    constName: "PICKED",
    layouts: null,
    apply: "layout",
    probe: "always",
    picked: copy(FIRST_PICKED),
    rows: [
      { field: "landmarks", label: "Landmarks kept named", hint: "How many top-ranked landmarks always keep a readable name pin at Fit. 0 keeps the older dozen pins.", kind: "number", min: 0, max: 16, step: 1, choices: choices([0, "0 (off)"], [4, "4"], [8, "8"], [12, "12"]) },
      { field: "floor", label: "Minimum print size", hint: "Printed labels smaller than this many CSS pixels at the current view hide until you zoom in.", kind: "number", min: 0, max: 20, step: 1, choices: choices([0, "0 (off)"], [10, "10 px"], [12, "12 px"], [14, "14 px"]) },
      { field: "titles", label: "Region title size", hint: "Minimum CSS pixel size a region's title grows toward at Fit where it has room.", kind: "number", min: 0, max: 24, step: 1, choices: choices([0, "0 (off)"], [12, "12 px"], [14, "14 px"], [16, "16 px"]) },
      { field: "trace", label: "Cross-region trace width", hint: "Minimum CSS pixel width for bundled links between regions at Fit.", kind: "number", min: 0, max: 5, step: 0.5, choices: choices([0, "0 (off)"], [1.5, "1.5 px"], [2, "2 px"], [3, "3 px"]) },
      { field: "stores", label: "Datastore size floor", hint: "Minimum footprint of a circuit datastore relative to the median part.", kind: "number", min: 0, max: 3, step: 0.5, choices: choices([0, "0 (off)"], [1, "1× median"], [1.5, "1.5× median"]) },
      { field: "trucks", label: "Outside-service truck cap", hint: "Maximum footprint of a factory truck relative to the median part.", kind: "number", min: 0, max: 4, step: 0.5, choices: choices([0, "0 (off)"], [2, "2× median"], [3, "3× median"]) },
      { field: "room", label: "Screen room per name", hint: "Square CSS pixels required per first-view name pin (minimum 6 names kept). 0 disables the cap.", kind: "number", min: 0, max: 80000, step: 5000, choices: choices([0, "0 (no cap)"], [25000, "25k px²"], [40000, "40k px²"], [60000, "60k px²"]) },
      { field: "near", label: "Names close in", hint: "Closer than Fit, a part at least this many pixels wide has its name when its own print does not read. 0 keeps the first view's names only.", kind: "number", min: 0, max: 120, step: 5, choices: choices([0, "0 (off)"], [30, "30 px"], [40, "40 px"], [60, "60 px"]) },
      { field: "upright", label: "Board on an upright phone", hint: "Width over depth the circuit's board is planned at on a phone held upright. 0 keeps the shape every screen gets. Read when a map opens.", kind: "number", min: 0, max: 1.2, step: 0.05, choices: choices([0, "0 (same as a desktop)"], [0.5, "0.5"], [0.7, "0.7"]) },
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
    label: "Special parts",
    about: "Agents, models, queues, gateways, plugins and sign-in get a part of their own.",
    file: "viewer/src/view/concepts.ts",
    constName: "HERO",
    layouts: null,
    apply: "build",
    probe: "frame",
    picked: copy(HERO),
    rows: [amount("max", "Special parts at most", "How many parts of one map are drawn as a special part; the most important ones first.", 0, 12, 1)],
  },
  {
    name: "part-marks",
    label: "Notes on a part",
    about: "The pennants a part flies, one per note.",
    file: "viewer/src/view/partMarks.ts",
    constName: "PART_MARK_PICKED",
    layouts: null,
    apply: "layout",
    probe: "frame",
    picked: copy(PART_MARK_PICKED),
    rows: [
      amount("near", "How near before notes show", "How close the camera must come before notes show, against the distance they were drawn for (1).", 0.2, 1.5, 0.1),
    ],
  },
  {
    name: "families",
    label: "Shape families at Fit",
    about: "At Fit every part draws as one of six families (code, store, way in, outside service, person, shared rail); what each part is for shows once you zoom in.",
    file: "viewer/src/view/families.ts",
    constName: "FAMILY",
    layouts: ["circuit", "factory"],
    apply: "build",
    probe: "frame",
    picked: copy(FAMILY),
    rows: [
      amount("zoomIn", "Zoom past Fit", "How many times nearer than Fit the camera must be before parts show what they are for.", 1, 4, 0.1),
      amount("nearPx", "Part size on screen (px)", "How big a part must be on screen, in pixels, before it shows what it is for.", 12, 120, 4),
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
    rows: [
      amount("hoverMs", "Hover pulse (ms)", "Duration of the brief upward nudge when pointing at a part.", 0, 600, 20),
      amount("selectMs", "Select pulse (ms)", "Duration of the brief settle bounce when selecting a part.", 0, 800, 20),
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
 * quarters, the pick, half as much again, double) kept inside its range. The picked value is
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
  if (row.picked != null && !out.some((c) => same(c.value, row.picked))) out.push({ value: row.picked, label: String(row.picked) });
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
