// What the Stories dock answers to from outside: app.ts, the bar, a page around an embed (story/host.ts), tuners.
import type { Blueprint, Part, Stop, Story } from "../model";
import type { Reason } from "../reason";
import type { Stage } from "../stage";

/** Where the reader is in the open story, for a page that draws the story itself (story/host.ts). */
export interface Reading {
  story: { id: string; name: string; summary: string | null; actor: string | null };
  /** How the story is told: as a few animated `scenes` (then `chapters` are the scenes), or stop by stop. */
  told: "scenes" | "stops";
  /** The chapters in order. `pass` names a later pass of a loop ("per product · pass 2 of 3"); `stops` is how many key stops it has, a page's measure of its length. */
  chapters: { label: string; kind: Part["kind"]; pass: string | null; stops: number }[];
  /** The chapter being read, or -1 on the overview, before anything has happened. */
  chapter: number;
  /** Which key stop of the chapter, counted from 0, and how many it has. */
  stop: number;
  stops: number;
  /** What happens at this stop, in one sentence; on the overview, the story's summary. */
  caption: string;
  /** Why the story came here (story/reason.ts): shown over the map while it travels. */
  reason: Reason | null;
  /** At a decision: each way out, the one taken, and whether playback stopped for the reader to pick (story/fork.ts). */
  fork: { ways: { when: string; what: string; why: string | null; chapters: number }[]; taken: number; waiting: boolean } | null;
  /** Before a step that does not always happen: where it goes, why, and the condition. Playback asks on the map. */
  ask: { to: string; why: string | null; when: string } | null;
  playing: boolean;
  /** About how long the whole story plays, in seconds, at the current speed. */
  seconds: number;
}

export interface StoryDock {
  /** Show the dock. With an id, open that story (or `flow:<id>` for a lone flow). */
  open(id?: string): void;
  close(): void;
  destroy(): void;
  /** Where the reader is, or null when no story is open. */
  reading(): Reading | null;
  /** Call `listener` after every redraw: a step, a chapter, play or pause, a story opened or closed. Returns the way to stop. */
  onChange(listener: () => void): () => void;
  /** Play chapter after chapter from where the reader is (or the first), and pause. */
  play(): void;
  pause(): void;
  /** The next or the previous chapter, as Right and Left do. */
  step(direction: 1 | -1): void;
  /** Ride one chapter, counted from 0; -1 is the whole route. */
  chapter(index: number): void;
  /** For tests and screenshots. */
  debug(): { story: Story | null; cursor: number; stops: Stop[]; board: Blueprint | null; part: number; opened: boolean; detail: boolean; scenic: boolean; stage: ReturnType<Stage["debug"]> };
  /** Tell stories as scenes, or step through them stop by stop. The open story starts again in the way picked. */
  tell(how: "scenes" | "stops"): void;
  /** For tests, screenshots and tuners: stand at a time in a scene. */
  seekScene(index: number, t: number): void;
  /** For a tuner page: stand on a stop by hand (-1 is the overview), or ride one chapter as Next does. */
  rehearse(how: { go: number } | { ride: number; at?: number }): void;
  /** The map changed under the story (a level folded or opened): frame where the story is again, at the new level. */
  reframe(): void;
}
