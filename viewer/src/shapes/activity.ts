// Activity: how busy each small part of a shape is (a header's lanes, a jack's
// ports, a memory carrier's chips), carried in one string param so a shape is
// rebuilt only when what it shows really changes.
//
// The string is one token per part, comma separated, in the part's order:
//
//   "2"      two calls a second
//   "0.5w"   half a call a second, most of them writes
//   "4!"     four a second, more of them failing than the error threshold allows
//   "0"      quiet
//
// A live feed writes it (live/layer.ts); the circuit parts read it
// (circuit/parts.ts). Rates are in the steps `rateStep` gives, so a token only
// changes when the traffic does.

export interface Activity {
  /** Calls a second. */
  rate: number;
  /** Most of the calls wrote: changed what a store holds, or sent a message. */
  write: boolean;
  /** More of the calls failed than the error threshold allows. */
  bad: boolean;
}

/** Calls a second, in steps, so a shape is rebuilt only when its traffic really moves. Capped at 20. */
export function rateStep(rate: number): number {
  if (!(rate > 0)) return 0;
  if (rate < 1) return Math.max(0.25, Math.round(rate * 4) / 4);
  return Math.min(20, Math.round(rate));
}

export function encodeActivity(parts: Activity[]): string {
  return parts.map((p) => `${rateStep(p.rate)}${p.write && p.rate > 0 ? "w" : ""}${p.bad && p.rate > 0 ? "!" : ""}`).join(",");
}

export function parseActivity(text: unknown): Activity[] {
  if (typeof text !== "string" || !text) return [];
  return text.split(",").map((token) => {
    const rate = parseFloat(token);
    return { rate: Number.isFinite(rate) && rate > 0 ? rate : 0, write: token.includes("w"), bad: token.includes("!") };
  });
}

/** Whether any part of an activity string is busy. */
export function anyActive(text: unknown): boolean {
  return parseActivity(text).some((a) => a.rate > 0);
}
