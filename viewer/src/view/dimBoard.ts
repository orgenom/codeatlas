// The board goes dark when a part is selected. The parts that have nothing to do with it already turn to glass
// (view/compose.ts); this takes down the boards and areas under them too, so what is lit is the brightest thing on
// the screen. An area holding something lit keeps more of its colour than the board, to say where it is.
import type { Look } from "../style/looks";
import { mixHex } from "../style/themes";
import { BOARD } from "./board";
import type { FrameEnclosure } from "./compose";

/** How far towards the dark: a board and an area with nothing lit in it, and an area with something lit. */
const DARK = { board: 0.72, area: 0.35, to: "#080b12" };
const HEX = /^#[0-9a-f]{6}$/i;

const kept = new WeakMap<Look, Map<number, Look>>();
/** The look with every colour taken down. Kept per look, so an unchanged frame stays unchanged. */
function darker(look: Look, by: number): Look {
  let made = kept.get(look);
  if (!made) kept.set(look, (made = new Map()));
  let out = made.get(by);
  if (!out) {
    const params = Object.fromEntries(Object.entries(look.params).map(([name, v]) => [name, typeof v === "string" && HEX.test(v) ? mixHex(v, DARK.to, by) : v]));
    made.set(by, (out = { ...look, params }));
  }
  return out;
}

/** Take down every board and area but those in `lit`. */
export function dimBoards(enclosures: FrameEnclosure[], lit: ReadonlySet<string>): void {
  if (BOARD.dim !== "board") return;
  for (const e of enclosures) {
    if (e.type === "entity" && lit.has(e.id)) continue;
    e.look = darker(e.look, e.glass || /^(board|building)/.test(e.look.shape) ? DARK.board : DARK.area);
  }
}
