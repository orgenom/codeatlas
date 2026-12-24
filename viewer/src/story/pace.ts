// How fast playback goes. One number shared by everything that plays: the
// Stories dock's hold on each stop, the bar's step timer and how long the
// marker takes to travel a belt. The reader picks it once and it is remembered.
const KEY = "codeatlas.pace";

/** The speeds on offer. 1 is the unhurried default. */
export const SPEEDS = [0.5, 1, 1.5, 2] as const;

/** Seconds every hop travels at speed 1. */
export const TRAVEL_SECONDS = 1.5;

/** Seconds a stop is held at speed 1: time to see the marker arrive, then read one line. */
export const HOLD_SECONDS = 4.5;

import { knobs } from "../knobs";
import { ASK_SECONDS } from "./fork";

/**
 * How long each stage of a played story lasts, in seconds at speed 1: one knob per stage, so a tuner page
 * (or a page around an embed, story/host.ts "pace") can set the pace of each without touching the others.
 * The speed divides all of them.
 */
export const PACE_PICKED = {
  /** A chapter's name over the map. */
  title: 1.4,
  /** A chapter's route drawing itself in before the marker sets off. */
  trace: 1.1,
  /** The chapter's wide shot, held before the marker sets off. */
  establish: 1.4,
  /** The marker travelling one hop. */
  travel: TRAVEL_SECONDS,
  /** Reading a stop once the marker has landed, inside a chapter. */
  read: 1.6,
  /** Reading the chapter's last stop, before the next chapter begins: the chapter sinks in (2.2 s before the tuner). */
  end: 4.5,
  /** How long the "why" card keeps a stop, as a share of the time its sentence takes to read (1: about three words a second). */
  why: 1,
  /** The countdown before a step that does not always happen goes on by itself. */
  ask: ASK_SECONDS,
  /** Each chapter's route drawing itself in on the story's overview, before Start. */
  overview: 0.6,
  /** Play from the overview: the map folds to its repositories and opens level by level to the deepest while the camera flies in to the first chapter (0: straight to the first chapter). */
  uncover: 3,
};

export type Pace = typeof PACE_PICKED;

/** The stage lengths everything reads: the picks, until a tuner, a page or a test changes them in place. */
export const PACE: Pace = { ...PACE_PICKED };
knobs.register("story-pace", PACE as unknown as Record<string, unknown>);

/** Set stage lengths from a page or a tuner: known stages only, each a number of seconds from 0 to 30 (a share from 0 to 4 for `why`). */
export function setPace(values: Record<string, unknown>): void {
  for (const key of Object.keys(PACE_PICKED) as (keyof Pace)[]) {
    const value = values[key];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    PACE[key] = Math.max(0, Math.min(key === "why" ? 4 : 30, value));
  }
}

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
  establish: (): number => PACE.establish / speed,
  /** Seconds left to read a stop once the marker has arrived. */
  read: (): number => 2.7 / speed,
  /** Seconds the marker takes over one hop, however long its belt is. */
  travel: (): number => PACE.travel / speed,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
