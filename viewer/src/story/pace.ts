// How fast playback goes. One number shared by everything that plays: the
// Stories dock's hold on each stop, the bar's step timer and how long the
// marker takes to travel a belt. The reader picks it once and it is remembered.
const KEY = "codeatlas.pace";

/** The speeds on offer. 1 is the unhurried default. */
export const SPEEDS = [0.5, 1, 1.5, 2] as const;

/** Seconds every hop travels at speed 1, when a story keeps an even beat (MOTION.beat "even" or "words"). */
export const TRAVEL_SECONDS = 1.5;

/** Seconds a stop is read at speed 1 once the marker has landed, when a story keeps an even beat (MOTION.beat "even"). */
export const READ_EVEN_SECONDS = 2.2;

/** Seconds a stop is held at speed 1: time to see the marker arrive, then read one line. */
export const HOLD_SECONDS = 4.5;

import { MOTION } from "./motion";

let speed = 1;
try {
  const saved = Number(globalThis.localStorage?.getItem(KEY));
  if ((SPEEDS as readonly number[]).includes(saved)) speed = saved;
} catch {
  // No storage (a private window, a test): the default stands.
}

const listeners = new Set<() => void>();

export const pace = {
  get speed(): number {
    return speed;
  },
  set speed(next: number) {
    if (next === speed || !(next > 0)) return;
    speed = next;
    try {
      globalThis.localStorage?.setItem(KEY, String(next));
    } catch {
      // Not remembered, still applied.
    }
    for (const listener of listeners) listener();
  },
  /** Seconds to hold one stop at the current speed. */
  hold: (): number => HOLD_SECONDS / speed,
  /** Seconds a step's opening wide shot is held before the marker sets off: time to see where it goes from and to. */
  establish: (): number => 1.4 / speed,
  /** Seconds left to read a stop once the marker has arrived. */
  read: (): number => 2.7 / speed,
  /** Seconds the marker takes over a belt this long (scene units): long trips take longer, so the eye can follow. */
  travel: (length: number): number => (MOTION.beat === "today" ? Math.min(4, Math.max(1.6, 1.2 + length * 0.11)) : TRAVEL_SECONDS) / speed,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
