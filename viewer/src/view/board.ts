// How full and how clear the board is: how much room parts have, how big they are and which of them stand out
// (round 25, the board study).
//
// `BOARD` is one knob object, so a tuner page or a test can change any of it in place. `PICKED` is what ships.
import { knobs } from "../knobs";

export const PICKED = {
  /** In columns (layout/columns.ts): room between parts, between areas, and the strip at an area's back edge its name is printed in. */
  partGap: 0.3,
  regionGap: 0.45,
  head: 0.36,
  /** Every part this many times its own size. */
  grow: 1.3,
  /** On top of `grow`: agents, models, gateways and the like, then stores, ways in and guarded parts. */
  special: 1.9,
  important: 1.35,
  /** The arrowhead at the end of a circuit's wire. */
  arrow: 2.4,
  /** How much larger an opened part's print is than the card's own sizes. */
  cardPrint: 1.35,
};

export const BOARD: typeof PICKED = { ...PICKED };
knobs.register("board", BOARD as unknown as Record<string, unknown>);

/** For the keys of kept layouts: every field that can change a size or a place. */
export const boardKey = () => JSON.stringify(BOARD);
