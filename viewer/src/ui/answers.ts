// Two small ways for a module to add to the bottom bar without the bar knowing
// about it, the same way panel sections and layers work:
//
//   findAnswers  text typed into Find that is not a name or a filter, such as a
//                question ("Where does a new icon go?"), answered above the names
//   barTrays     a button in the bar that opens a tray of its own (a role picker)
//
// The bar also hands back two things a module may ask of it: put text in the
// Find box, and open one of these trays.
import { Registry } from "../registry";
import type { Api } from "./api";

export interface FindAnswer {
  /** True when this text is for this answerer, not a name to find or a filter to apply. */
  claims(text: string): boolean;
  /** The answer, shown at the top of the Find tray. `done` closes the tray. */
  render(api: Api, text: string, done: () => void): HTMLElement | null;
  /** What Enter does with the text, when no name matched. */
  enter?(api: Api, text: string): void;
}

export const findAnswers = new Registry<FindAnswer>("find answer");

/** The answerer that claims this text, if any. */
export function claimed(text: string): FindAnswer | undefined {
  return findAnswers.entries().find(([, a]) => a.claims(text))?.[1];
}

export interface BarTray {
  /** The button's text. Short. */
  label(api: Api): string;
  title: string;
  available(api: Api): boolean;
  /** Fill the tray (an empty element). `close` closes it. */
  fill(api: Api, tray: HTMLElement, close: () => void): void;
}

export const barTrays = new Registry<BarTray>("bar tray");

/** What the bar lets others do. Set by the bar when it is built. */
export const bar = {
  /** Put text in the Find box and show what it finds or answers. */
  find: (_text: string): void => undefined,
  /** Open a tray from `barTrays` by name. */
  openTray: (_name: string): void => undefined,
};
