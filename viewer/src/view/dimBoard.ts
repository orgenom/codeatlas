// The board steps back when a part is selected: into the dark, or into the pale backdrop of the light theme. The parts that have nothing to do with it already turn to glass
// (view/compose.ts); this takes down the boards and areas under them too, so what is lit is the brightest thing on
// the screen. An area holding something lit keeps more of its colour than the board, to say where it is.
import type { Look } from "../style/looks";
import { mixHex } from "../style/themes";
import { BOARD } from "./board";
import type { FrameEnclosure } from "./compose";

/** How far back: a board and an area with nothing lit in it, and an area with something lit. */
const BACK = { board: 0.72, area: 0.35, dark: "#080b12", light: "#e6eaf1" };
const HEX = /^#[0-9a-f]{6}$/i;

const kept = new WeakMap<Look, Map<string, Look>>();
/** The look with every colour moved towards `to`. Kept per look, so an unchanged frame stays unchanged. */
function faded(look: Look, to: string, by: number): Look {
  const key = `${to}:${by}`;
  let made = kept.get(look);
  if (!made) kept.set(look, (made = new Map()));
  let out = made.get(key);
  if (!out) {
    const params = Object.fromEntries(Object.entries(look.params).map(([name, v]) => [name, typeof v === "string" && HEX.test(v) ? mixHex(v, to, by) : v]));
    made.set(key, (out = { ...look, params }));
  }
  return out;
}

/** Take back every board and area but those in `lit`. */
export function dimBoards(enclosures: FrameEnclosure[], lit: ReadonlySet<string>, dark: boolean): void {
  if (BOARD.dim !== "board") return;
  for (const e of enclosures) {
    if (e.type === "entity" && lit.has(e.id)) continue;
    e.look = faded(e.look, dark ? BACK.dark : BACK.light, e.glass || /^(board|building)/.test(e.look.shape) ? BACK.board : BACK.area);
  }
}
