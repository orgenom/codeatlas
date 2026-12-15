// Live traffic moving the parts themselves (shape library round 21, the review's
// motion pick D): a part that has a motion (`userData.motion`, circuit/roles.ts)
// beats once per call that lands on it, its fan turns with its call rate and
// its meter follows its load and errors. At most `CALM.most` beats a second:
// busier than that it holds a steady glow instead of strobing (three flashes a
// second is the WCAG limit, and it keeps a busy map quiet to look at).
//
// The live layer (live/beads.ts) says where each call lands; the scene asks,
// each animated frame, how a part should look now. A part with no landing in
// `CALM.window` seconds goes back to its own idle motion, or stands still.

/** Calm motion: most beats a second, how long a beat stays lit (s), how long a rate is averaged over (s). */
export const CALM = { most: 3, beat: 0.15, window: 1.5 };

/** How live traffic stands on one part, for its tick. */
export interface LiveBeat {
  /** Since the last beat shown: 0 just now, towards 1 long ago. */
  phase: number;
  /** Calls a second landing on it, averaged over the window. */
  rate: number;
  /** Load 0 to 1 for a meter: rises with the rate, more with errors. */
  level: number;
  /** Busier than `CALM.most`: hold a steady glow instead of beating. */
  steady: boolean;
}

interface Seat { rate: number; errs: number; at: number; last: number; shown: number }
const seats = new Map<string, Seat>();

/** A call landed on this part at `now` (seconds). */
export function land(id: string, now: number, failed: boolean): void {
  const s = seats.get(id) ?? { rate: 0, errs: 0, at: now, last: -Infinity, shown: -Infinity };
  decay(s, now);
  s.rate += 1 / CALM.window;
  if (failed) s.errs += 1 / CALM.window;
  s.last = now;
  seats.set(id, s);
}

function decay(s: Seat, now: number): void {
  const k = Math.exp(-Math.max(0, now - s.at) / CALM.window);
  s.rate *= k;
  s.errs *= k;
  s.at = now;
}

/** How the part should move now, or null when no live call has landed on it lately (it idles as it would). */
export function beatOf(id: string, now: number): LiveBeat | null {
  const s = seats.get(id);
  if (!s) return null;
  if (now - s.last > CALM.window * 2) {
    seats.delete(id);
    return null;
  }
  decay(s, now);
  // A beat is shown for a landing at most `most` times a second; the ones between are counted in the rate only.
  if (s.last - s.shown >= 1 / CALM.most) s.shown = s.last;
  const errors = s.rate > 0.05 ? s.errs / s.rate : 0;
  return {
    phase: Math.min(0.999, ((now - s.shown) / CALM.beat) * 0.2),
    rate: s.rate,
    level: Math.min(1, 0.1 + 0.6 * Math.min(1, s.rate / 6) + 2.5 * errors),
    steady: s.rate > CALM.most,
  };
}

/** Forget every part's traffic (the live layer stopped). */
export function clearBeats(): void {
  seats.clear();
}

/**
 * A stand-in beat for working out which pieces of a part move (scene/instances.ts `stillParts`): it sweeps
 * every input, so a piece that only moves with live traffic is still found to move.
 */
export const probeBeat = (t: number): LiveBeat => ({ phase: t % 1, rate: (t * 7) % 5, level: t % 1, steady: false });
