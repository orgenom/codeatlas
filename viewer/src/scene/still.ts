// What keeps a still scene drawing while motion is on (SceneView's `animated`). The rule: with no live data
// nothing loops for ever; only short one-shot motion (the opening reveal, settling after a change) may play.
// Kept apart from the scene so it can be tested without a browser.
import type { FrameMark } from "../view/marks";

/** A mark that moves on its own: one travelling a belt at a rate, or a boom that swings. */
export function livelyMark(mark: FrameMark): boolean {
  return ("edge" in mark.on && (mark.on.travel?.speed ?? 0) > 0) || mark.swing !== undefined;
}

/**
 * A built part whose tick moves it on its own, keeping the scene drawing. A tick tagged `liveOnly`
 * (circuit/roles.ts `moves`) moves only while live calls land on it.
 */
export function loopsAlone(tick: unknown): boolean {
  return typeof tick === "function" && !(tick as { liveOnly?: boolean }).liveOnly;
}
