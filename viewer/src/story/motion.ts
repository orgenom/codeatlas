// How a story is told, and what the dock tells the scene about the stop it is
// about to show. How long each stage lasts is story/pace.ts; how a scene moves
// is story/scenes.ts.
import { knobs } from "../knobs";

export const PICKED = {
  /**
   * `scenes`: a handful of scenes, one per beat of the story, each a short animation whose movement carries the
   * shape and whose stops say what they are asked and what they give (story/scenes.ts and story/stage.ts).
   * `stops`: chapter by chapter, landing on each key stop; the reader can switch to it ("Step through").
   * Guides are always walked stop by stop.
   */
  play: "scenes" as "stops" | "scenes",
};

export type Motion = typeof PICKED;

/** What the dock reads: the pick, until the reader switches or a test changes it in place. */
export const MOTION: Motion = { ...PICKED };
knobs.register("story", MOTION as unknown as Record<string, unknown>);

/**
 * What the dock tells the scene about the stop it is about to show, before it
 * changes the flow: a new chapter and the places it goes, or "keep the camera
 * where it is". The scene reads it once, with the step it frames next.
 */
export interface StoryCue {
  /** This stop begins a chapter. */
  chapter?: boolean;
  /** Every place the chapter goes, as drawn now: what a chapter shot holds. */
  places?: string[];
  /** Leave the camera where it is for this stop. */
  hold?: boolean;
  /** Seconds before the marker sets off: the chapter's route is drawing itself in. */
  delay?: number;
}
