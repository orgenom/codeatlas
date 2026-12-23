// How full and how clear the board is: where parts stand, how big they are, which of them stand out, what wires and
// closed parts say, and what happens to the rest of the map when one part is selected (round 25, the board study).
//
// `BOARD` is one knob object, so a tuner page or a test can change any of it in place. `PICKED` is what ships and
// `TODAY` is how the map looked before; every hook in the viewer passes its input through untouched at `TODAY`.
import { knobs } from "../knobs";

export const TODAY = {
  /** `columns`: areas and parts packed in columns (layout/columns.ts). `flow`: the wide production line of circuit/small.ts. The factory keeps its line. */
  place: "flow" as "flow" | "columns",
  /** For `columns`: room between parts, between areas, and the strip at an area's back edge its name is printed in. */
  partGap: 0.3,
  regionGap: 0.45,
  head: 0.36,
  /** Every part this many times its own size. */
  grow: 1,
  /** On top of `grow`: agents, models, gateways and the like, then stores, ways in and guarded parts. */
  special: 1,
  important: 1,
  /** Ordinary code: in its own colour, or in grey so colour is left for what matters. */
  plain: "own" as "own" | "grey",
  /** Ordinary code stands as tall as it has lines, from a thin wafer up. */
  heightByLines: false,
  /** What a circuit's wires say: nothing (copper), or what the link does, by colour and pattern (view/linkKinds.ts). */
  wires: "copper" as "copper" | "kinds",
  /** The arrowhead at the end of a wire, 1 being the size it had before. */
  arrow: 1,
  /** Under the lid of a closed area on the circuit: blocks, or a small model in the shape of each thing. */
  lid: "blocks" as "blocks" | "models",
  /** A closed board, the first level of a map of one repository: blocks, or each area in its colour with its name. */
  first: "blocks" as "blocks" | "areas",
  /** The roof of a closed hall in the factory. */
  roof: "shed" as "shed" | "glass",
  /** The files on an opened part: a chip each, or a list with the longest first and generated files folded into one line. */
  card: "chips" as "chips" | "list",
  /** How much larger an opened part's print is. */
  cardPrint: 1,
  /** Opening a part up brings the camera close and square to its card. */
  cardFacing: false,
  /** What darkens when one part is selected: the other parts, or the board under them too. */
  dim: "parts" as "parts" | "board",
  /** A board's colour: its repository's own solder mask, or one dark graphite under every map. */
  ground: "mask" as "mask" | "graphite",
};

export const PICKED: typeof TODAY = {
  ...TODAY,
  place: "columns",
  grow: 1.3,
  special: 1.9,
  important: 1.35,
  plain: "grey",
  heightByLines: true,
  wires: "kinds",
  arrow: 2.4,
  lid: "models",
  first: "areas",
  roof: "glass",
  card: "list",
  cardPrint: 1.35,
  cardFacing: true,
  dim: "board",
  ground: "graphite",
};

export const BOARD: typeof TODAY = { ...PICKED };
knobs.register("board", BOARD as unknown as Record<string, unknown>);

/** For the keys of kept layouts: every field that can change a size or a place. */
export const boardKey = () => JSON.stringify(BOARD);
