// How a story moves on the map, in one place.
//
// Each knob is a row on the story animation tuner page (round 19). The first
// value of each is how a story played before that round (`TODAY`), so the page
// can show today beside each option. `SUGGESTED` is the set the page proposed
// and `PICKED` is what the maintainer chose, which a story plays with.
// `MOTION` is the live object everything reads: the dock, the scene's camera
// and marker, and the story comet. A tuner (or a test) changes it in place and
// replays; nothing here needs the map to be laid out again.
import { knobs } from "../knobs";

export const TODAY = {
  /**
   * How a story is told. `stops`: chapter by chapter, landing on each key stop (rounds 10 and 19; the reader can
   * still switch to it, "Step through"). `scenes`: a handful of scenes, one per beat of the story, each a short
   * animation whose movement carries the shape and whose stops say what they are asked and what they give
   * (round 24; story/scenes.ts and story/stage.ts). Guides are always walked stop by stop.
   */
  play: "stops" as "stops" | "scenes",
  /**
   * The camera between stops. `today`: every hop pulls out to a wide shot of both ends, rides down with
   * the marker and settles close. `glide`: one wide shot when a chapter starts, then the camera slides along
   * with the marker at the height it is at. `still`: one shot that holds the whole chapter, the camera does
   * not move inside it. `follow`: slides along with the marker, never a wide shot.
   */
  camera: "today" as "today" | "glide" | "still" | "follow",
  /** What travels a wire: `today` the white ball and the comet together, `comet` the comet alone, `ball` the ball alone. */
  mover: "today" as "today" | "comet" | "ball",
  /**
   * The route on the map. `today`: the hop draws itself in as its own ribbon beside the chapter's ribbon.
   * `one`: the chapter's ribbon only. `ahead`: the chapter's whole route from its start, solid where the story
   * has been and dashed where it is going.
   */
  route: "today" as "today" | "one" | "ahead",
  /** Arriving: `today` a plate the size of the part flashes on its roof and an outline pulses. `ring` a ring, never wider than a small part, opens once on the roof and the outline stays still. `glow` the roof takes the comet's colour while it is read. */
  land: "today" as "today" | "ring" | "glow",
  /** Names where the story is: `today` the marker's own name, the part's name and the spotlight card. `card` the spotlight card alone. `pin` the marker's name alone. */
  names: "today" as "today" | "card" | "pin",
  /** The spotlight: `today` on once the marker rests, off while it travels. `steady` on all the time, following the marker. `ring` the ring without darkening the rest. `off` neither ring nor dimming; the name card still shows where the story rests. */
  spot: "today" as "today" | "steady" | "ring" | "off",
  /**
   * Several stops in a row inside one closed part. `today`: each is its own stop on the closed part. `fold`:
   * they are one stop that names them. `open`: the part opens while the story is inside, and closes after.
   */
  inside: "today" as "today" | "fold" | "open",
  /** How long a stop lasts. `today`: by the wire's length, 0.9 s to read inside a chapter. `even`: every hop travels and is read for the same time. `words`: every hop travels for the same time and is read as long as its sentence needs. */
  beat: "today" as "today" | "even" | "words",
  /** Moments and later passes of a loop. `today`: a moment leaves the map still, a later pass pulls the camera out over the whole flow. `hold`: the camera stays where it is. `person`: a moment is said by the person, spotlit, and a later pass stays put. */
  pause: "today" as "today" | "hold" | "person",
  /** A new chapter. `today` nothing marks it. `title` its name shows over the map for a moment. `trace` its route draws itself in before the ride. `both`. */
  chapter: "today" as "today" | "title" | "trace" | "both",
  /** Before Start. `today` the route over the whole map as it is framed now. `fill` framed to fill the free part of the screen, numbers clear of the names. `draw` filled, and the route draws itself in chapter by chapter. */
  overview: "today" as "today" | "fill" | "draw",
};

export type Motion = typeof TODAY;

/** What the tuner page proposes. */
export const SUGGESTED: Motion = {
  play: "scenes",
  camera: "glide",
  mover: "comet",
  route: "ahead",
  land: "ring",
  names: "card",
  spot: "steady",
  inside: "fold",
  beat: "words",
  pause: "person",
  chapter: "trace",
  overview: "draw",
};

/** What the maintainer picked on the tuner pages (2026-12-14; `play` 2026-12-21). */
export const PICKED: Motion = {
  play: "scenes",
  camera: "glide",
  mover: "comet",
  route: "ahead",
  land: "ring",
  names: "card",
  spot: "off",
  inside: "fold",
  beat: "even",
  pause: "person",
  chapter: "both",
  overview: "draw",
};

/** The knobs everything reads: the picks, until a tuner or a test changes them in place. */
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

/** Seconds a chapter's route takes to draw itself in, at speed 1. */
export const TRACE_SECONDS = 1.1;
/** Seconds a chapter's name shows over the map. */
export const TITLE_SECONDS = 1.4;
