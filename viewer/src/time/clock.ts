// Clocks: the kinds of time the map can be wound back through. There is one
// time strip, and each clock is a registry entry that tells it what span to
// cover, where the map stands now, and how to move it.
//
//   history  dated overlays (`codeatlas history`): months or weeks of git.
//            Moving it sets `state.time`, and every metric with a series
//            takes its value at that date, so heights, colours, arcs and
//            what exists at all follow.
//   live     the last minutes of live data (`codeatlas view --live`).
//            Moving it pauses the live layer and reads that moment back.
//
// A plugin or another importer adds a clock the same way.
import { Registry } from "../registry";
import type { Api } from "../ui/api";

export interface Span {
  /** Unix seconds. */
  min: number;
  max: number;
  /** Where the slider can stop. Absent means any second between min and max. */
  stops?: number[];
  /** How much happened at each stop, for the bars behind the slider. Same length as `stops`. */
  activity?: number[];
  /** What one unit of activity is, for the bars' tooltips: "commits". */
  unit?: string;
}

export interface Clock {
  label: string;
  /** One line on what moving it does. */
  meaning: string;
  available(api: Api): boolean;
  span(api: Api): Span;
  /** The moment shown, or null for now. */
  at(api: Api): number | null;
  /** Show a moment, or now with null. */
  go(api: Api, t: number | null): void;
  /** A moment as the strip names it: "March 2026", "4 min ago". */
  format(t: number, api: Api): string;
  /** Run `changed` when the clock moves by itself or its span grows. Returns a stop function. */
  watch?(api: Api, changed: () => void): () => void;
  /** One line on what the map shows at this moment, beside the date. */
  status?(api: Api): string | null;
}

export const clocks = new Registry<Clock>("clock");

/** The nearest stop at or before `t`, as an index into `stops`. */
export function stopIndex(stops: number[], t: number | null): number {
  if (t == null) return stops.length - 1;
  let at = 0;
  for (let i = 0; i < stops.length && stops[i]! <= t + 1; i++) at = i;
  return at;
}
