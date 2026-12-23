// The dates written under the timeline's bars. A long history has more stops than there is room for names, so
// only every second, third or fifth... stop is named, counted back from the present, and none touch.
import type { Span } from "./clock";

export interface Tick {
  /** Along the track, 0 to 1. */
  x: number;
  text: string;
}

/** Room one date needs, in pixels: "12 Dec 2025" at the strip's small size, with air around it. */
export const TICK_ROOM = 74;

/** Seconds between the names on a clock that runs on without stops (the last minutes of live data). */
const LIVE_STEPS = [60, 300, 900, 3600];

/**
 * Which moments to name along a track `width` pixels wide. `now` names the last one, where the present is; the
 * rest are named by `format`, and one that reads the same as the one before it (two weeks of one month) is left out.
 */
export function ticks(span: Span, width: number, format: (t: number) => string, now = "Now"): Tick[] {
  const room = Math.max(1, Math.floor(width / TICK_ROOM));
  if (span.stops) {
    const n = span.stops.length;
    const every = Math.ceil(n / room);
    const out: Tick[] = [];
    for (let i = n - 1; i >= 0; i -= every) out.unshift({ x: (i + 0.5) / n, text: i === n - 1 ? now : format(span.stops[i]!) });
    return out.filter((tick, i) => i === 0 || tick.text !== out[i - 1]!.text);
  }
  const length = span.max - span.min;
  if (length <= 0) return [{ x: 1, text: now }];
  const step = LIVE_STEPS.find((s) => length / s <= room) ?? length;
  const out: Tick[] = [];
  for (let back = 0; back <= length; back += step) out.unshift({ x: 1 - back / length, text: back ? format(span.max - back) : now });
  return out;
}
