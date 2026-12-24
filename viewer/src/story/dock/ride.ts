// Moving through a story: standing on a stop by hand, riding a chapter from key stop to key stop, playing chapter after
// chapter, and stopping to ask where a step does not always happen or the story could go another way.
import { levels, nearestVisible, openLevel } from "../../view/visible";
import { conditionAhead, conditionRun } from "../branches";
import { type Beat, findStop, MAX_PASSES, routeTo, walk } from "../model";
import { PACE, pace } from "../pace";
import { reasonOf } from "../reason";
import type { Desk } from "./desk";

export class Ride {
  playing = false;
  /** Seconds the chapter just ridden is held while playing, for the countdown line. */
  held = 0;
  /** The chapter being ridden through, and which of its key stops the ride is on. */
  riding: { part: number; key: number } | null = null;
  /** At a decision, playback stopped there to ask. */
  waiting = false;
  /** Playback stopped before a step that does not always happen: the stop, and when it goes there by itself (ms), null once held. */
  asking: { at: number; end: number; until: number | null } | null = null;
  /** Stops the story's start while the map uncovers under it (api.uncover), opening the deepest level at once. */
  uncovering: (() => void) | null = null;
  private timer = 0;
  /** Where Pause stopped a ride, so Play picks the chapter up there; anything done by hand forgets it. */
  private paused: { part: number; key: number; cursor: number } | null = null;
  /** The reader said Go there: no question again before this stop (the rest of a run under the same condition). */
  private granted = -1;

  constructor(private readonly desk: Desk) {}

  /** Make the scene show where the cursor is. The side panel stays shut: the dock says what is happening. */
  show(): void {
    const { desk } = this;
    const { reader, map, api, world } = desk;
    const at = reader.stop();
    map.setReason(at && !reader.overview() ? reasonOf(world, at) : null);
    if (at?.beat.kind === "flow") {
      desk.write({ flow: { id: at.beat.flow.id, step: at.step }, selection: null, playing: false, panel: false });
    } else if (at?.again) {
      // A later pass of a loop: the loop's first flow, whole, as it is ridden again.
      const first = [...walk(at.beat.kind === "repeat" ? at.beat.beats : [])].find((b) => b.kind === "flow");
      api.cueStory?.({ hold: true });
      desk.write(first?.kind === "flow" ? { flow: { id: first.flow.id, step: 0 }, selection: null, playing: false, panel: false } : { flow: null, playing: false, selection: null, panel: false });
    } else {
      desk.write({ flow: null, playing: false, selection: null, panel: false });
      // The camera stays where the story left it, unless the person saying the moment is off the screen.
      const who = at?.beat.kind === "moment" ? reader.speakerOf(at.beat) : null;
      const frame = api.frame();
      const seen = who && frame ? nearestVisible(world, frame.visible, who) : null;
      const where = seen ? api.screenOf?.(seen) : null;
      if (seen && (!where || where.x < 0 || where.y < 0 || where.x > window.innerWidth || where.y > window.innerHeight * 0.7)) api.frameThings?.([seen]);
    }
    map.paintRoutes();
    desk.render();
  }

  /** The overview: every place the story goes, framed together. */
  frameStory(): void {
    const { reader, api } = this.desk;
    const frame = api.frame();
    if (!frame || !reader.story) return;
    const ids = reader.placesOf(0, reader.stops.length - 1);
    if (!ids.length) return;
    (api.frameFill ?? api.frameThings)?.(ids);
  }

  /** Stop riding and playing: anything done by hand does this, so a story never runs away from someone. */
  halt(): void {
    const { fork } = this.desk;
    window.clearTimeout(this.timer);
    this.uncovering?.();
    this.uncovering = null;
    this.riding = null;
    this.paused = null;
    this.playing = false;
    this.waiting = false;
    this.asking = null;
    fork.askLit = false;
    this.granted = -1;
    fork.preview = null;
  }

  /** Stand on one stop, by hand. */
  go(index: number): void {
    const { reader } = this.desk;
    this.halt();
    reader.cursor = Math.max(-1, Math.min(reader.stops.length - 1, index));
    this.show();
  }

  /**
   * Ride a chapter: land on each of its key stops in turn, each held until the
   * marker has arrived and been seen. Playing carries on into the next chapter
   * once this one has been read.
   */
  to(p: number): void {
    const { desk } = this;
    const { reader } = desk;
    window.clearTimeout(this.timer);
    if (!reader.board || !reader.story) return;
    if (p < 0) return this.go(reader.story.lone ? 0 : -1);
    if (p >= reader.board.parts.length) {
      this.playing = false;
      this.riding = null;
      desk.render();
      return;
    }
    this.riding = { part: p, key: 0 };
    reader.cursor = reader.board.parts[p]!.keys[0]!;
    this.beginChapter(p);
    this.show();
    this.schedule();
  }

  /** Ride on from a stop in the middle of a chapter: the first key stop at or after it. */
  from(chapter: number, stop: number): void {
    const { reader } = this.desk;
    if (!reader.board) return;
    this.halt();
    const keys = reader.rideKeys(reader.board.parts[chapter]!);
    const key = Math.max(0, keys.findIndex((k) => k >= stop));
    this.riding = { part: chapter, key };
    reader.cursor = keys[key]!;
    this.show();
    this.schedule();
  }

  /** A chapter begins: tell the scene where it goes, show its name, and draw its route in. */
  private beginChapter(p: number): void {
    const { reader, map, api } = this.desk;
    if (!reader.board) return;
    const part = reader.board.parts[p]!;
    const delay = part.kind !== "moment" && part.kind !== "choice" ? PACE.trace / pace.speed : 0;
    // At a decision, frame where each way goes first too, so the card's routes are on screen.
    const places = part.kind === "choice" ? [...new Set([...reader.placesOf(part.from, part.to), ...reader.waysHere().flatMap((w) => (w.first < 0 ? [] : reader.placesOf(w.first, w.firstEnd, w.stops)))])] : reader.placesOf(part.from, part.to);
    api.cueStory?.({ chapter: true, places, delay });
    map.showTitle(p);
  }

  /** Seconds to read a stop once the marker has arrived. `last` is the chapter's last key stop. */
  private readFor(last: boolean): number {
    return (last ? PACE.end : PACE.read) / pace.speed;
  }

  /** What the ride does next, and when. */
  schedule(): void {
    const { desk } = this;
    const { reader, map, foot, api } = desk;
    window.clearTimeout(this.timer);
    if (!this.riding || !reader.board) return;
    const p = reader.board.parts[this.riding.part]!;
    const keys = reader.rideKeys(p);
    const arrival = api.arrival?.() ?? 0;
    if (this.riding.key < keys.length - 1) {
      const wait = Math.max(1.1 / pace.speed, arrival + this.readFor(false), map.whyHold());
      this.timer = window.setTimeout(() => {
        if (!this.riding) return;
        // A step on the way there does not always happen: stop and ask before travelling.
        const at = conditionAhead(reader.stops, Math.max(reader.cursor, this.granted), keys[this.riding.key + 1]!);
        if (at >= 0) return this.ask(at);
        this.land(this.riding.key + 1);
      }, wait * 1000);
      return;
    }
    if (!this.playing) {
      // The ride stopped on the chapter's last stop (at once, for a one-stop chapter picked while paused): Play holds
      // it as it would have and goes on from there, rather than past a chapter that was never read.
      this.paused = { ...this.riding, cursor: reader.cursor };
      this.riding = null;
      return;
    }
    // At a decision playback stops and the card over the map asks which way (story/fork.ts); Play goes on down the way taken.
    if (p.kind === "choice") {
      this.playing = false;
      this.riding = null;
      this.waiting = true;
      desk.render();
      return;
    }
    this.held = Math.max(arrival + this.readFor(true), map.whyHold());
    const next = this.riding.part + 1;
    this.timer = window.setTimeout(() => this.to(next), this.held * 1000);
    foot.render();
    desk.notify();
  }

  /** Ride on to the chapter's key stop `key` (an index into its ride keys), or past its end. */
  private land(key: number): void {
    const { desk } = this;
    const { reader } = desk;
    if (!this.riding || !reader.board) return;
    const keys = reader.rideKeys(reader.board.parts[this.riding.part]!);
    if (key >= keys.length) {
      if (this.playing) return this.to(this.riding.part + 1);
      this.riding = null;
      desk.render();
      return;
    }
    this.riding.key = key;
    reader.cursor = keys[key]!;
    this.show();
    this.schedule();
  }

  /** Stop before the step at `at`, which does not always happen, and ask on the map. Goes there by itself unless the reader picks. */
  private ask(at: number): void {
    const { desk } = this;
    const { reader } = desk;
    window.clearTimeout(this.timer);
    const seconds = PACE.ask / pace.speed;
    this.asking = { at, end: conditionRun(reader.stops, at), until: performance.now() + seconds * 1000 };
    this.timer = window.setTimeout(() => this.goThere(), seconds * 1000);
    desk.render();
  }

  /** The step it asked about: go there now. */
  goThere(): void {
    const { reader, fork } = this.desk;
    if (!this.asking || !this.riding || !reader.board) return;
    const at = this.asking.at;
    this.granted = this.asking.end;
    this.asking = null;
    fork.askLit = false;
    const keys = reader.rideKeys(reader.board.parts[this.riding.part]!);
    this.land(keys.findIndex((k) => k >= at));
  }

  /** Skip the step, and the steps after it under the same condition: ride on to the key stop after them. */
  skip(): void {
    const { reader, fork } = this.desk;
    if (!this.asking || !this.riding || !reader.board) return;
    const at = this.asking.end;
    this.asking = null;
    fork.askLit = false;
    const keys = reader.rideKeys(reader.board.parts[this.riding.part]!);
    const after = keys.findIndex((k) => k > at);
    this.land(after < 0 ? keys.length : after);
  }

  /** The reader is looking at the question: it waits for them. */
  hold(): void {
    const { fork } = this.desk;
    if (!this.asking || this.asking.until == null) return;
    window.clearTimeout(this.timer);
    this.asking.until = null;
    // Said in place: the card is under the reader's pointer or focus.
    const count = fork.el.querySelector(".story-ask-count");
    if (count) {
      count.textContent = "Waiting for you";
      count.classList.add("is-held");
    }
  }

  /** Next: the next chapter, ridden. In an open chapter, the next key stop. */
  next(): void {
    const { reader } = this.desk;
    if (!reader.board) return;
    this.halt();
    if (reader.stepping() && reader.cursor >= 0) {
      const key = reader.stepStops().find((k) => k > reader.cursor);
      if (key != null) this.go(key);
      return;
    }
    this.to(reader.overview() ? 0 : reader.chapterIndex() + 1);
  }

  /** Back: the chapter before, where it ended. In an open chapter, the key stop before. */
  prev(): void {
    const { reader } = this.desk;
    if (!reader.board || !reader.story) return;
    this.halt();
    if (reader.overview()) return;
    if (reader.stepping()) {
      const key = reader.stepStops().filter((k) => k < reader.cursor).pop();
      return this.go(key ?? (reader.story.lone ? 0 : -1));
    }
    const p = reader.chapterIndex();
    if (p <= 0) return this.go(reader.story.lone ? 0 : -1);
    this.go(reader.board.parts[p - 1]!.keys.at(-1)!);
  }

  /**
   * Play or pause. Playing picks up a chapter where Pause stopped it, carries on a chapter being ridden (one picked
   * while paused), and otherwise rides on from the chapter after this one, or from the first.
   */
  toggle(): void {
    const { desk } = this;
    const { reader } = desk;
    if (this.playing) {
      const at = this.riding ? { ...this.riding, cursor: reader.cursor } : null;
      this.halt();
      this.paused = at;
      desk.render();
      return;
    }
    if (!reader.board || !reader.story) return;
    if (this.riding) {
      // A chapter picked while paused is still being ridden: play on from where it is.
      this.playing = true;
      this.paused = null;
      desk.render();
      return;
    }
    const at = this.paused;
    if (at && at.cursor === reader.cursor && reader.board.parts[at.part]) {
      this.paused = null;
      this.playing = true;
      this.riding = { part: at.part, key: at.key };
      this.show();
      this.schedule();
      return;
    }
    this.playing = true;
    if (reader.overview() && reader.board.parts.length && !reader.story.lone) return this.uncover();
    this.to(reader.overview() ? 0 : reader.chapterIndex() + 1);
  }

  /**
   * Play from the overview: the map folds to its repositories and opens a level at a time to the deepest while the
   * camera flies in to the first chapter (PACE.uncover), then the first chapter is ridden. A map already open to its
   * deepest level, or a pace of 0, goes straight to the first chapter. Pause, or anything done by hand, stops it
   * with the map fully open.
   */
  private uncover(): void {
    const { desk } = this;
    const { reader, api, world } = desk;
    const first = reader.board?.parts[0];
    const seconds = PACE.uncover / pace.speed;
    if (!first || !api.uncover || seconds <= 0 || openLevel(world, api.store.state.open) >= levels(world)) return this.to(0);
    // The camera dives toward where the story begins, so each level opens closer in; the chapter's own wide shot follows.
    const begins = first.keys[0] ?? first.from;
    this.uncovering = api.uncover(seconds, () => reader.placesOf(begins, begins), () => {
      this.uncovering = null;
      if (this.playing) this.to(0);
    });
    desk.render();
  }

  /** The map changed under the story: frame the stop it is on (the whole route on the overview), as drawn now. */
  reframe(): void {
    const { reader, api } = this.desk;
    if (!reader.story) return;
    if (reader.overview()) return this.frameStory();
    const ids = reader.placesOf(reader.cursor, reader.cursor);
    if (ids.length) api.frameThings?.(ids);
  }

  /** Open the chapter, or close it. */
  setOpened(on: boolean): void {
    this.desk.reader.opened = on;
    if (on) this.halt();
    this.desk.render();
  }

  /** Go to a beat (and a step of it), taking whatever branches lead there. */
  goTo(path: string, step = 0): void {
    const { reader } = this.desk;
    if (!reader.story) return;
    if (routeTo(reader.story, path, reader.route)) reader.resequence();
    // Prefer the pass the reader is already on, when the beat is inside a loop.
    const here = reader.stop();
    const from = here?.beat.path === path ? reader.cursor - here.step : reader.cursor;
    const index = findStop(reader.stops, path, step, from);
    if (index >= 0) this.go(index);
  }

  /** Take a way out of a decision. */
  choose(beat: Beat, index: number): void {
    const { reader } = this.desk;
    if (!reader.story || beat.kind !== "choice") return;
    // Picked where playback stopped to ask: it plays on down the way picked.
    const resume = this.playing || this.waiting;
    this.halt();
    this.playing = resume;
    reader.route.choices.set(beat.path, index);
    reader.resequence();
    // Stand on the decision nearest behind the reader, then ride the avenue just picked.
    let at = -1;
    for (let i = Math.min(reader.cursor, reader.stops.length - 1); i >= 0 && at < 0; i--) if (reader.stops[i]!.beat.path === beat.path) at = i;
    if (at < 0) at = findStop(reader.stops, beat.path, 0);
    reader.cursor = at;
    this.to(reader.chapterIndex() + 1);
  }

  /** How many times round a loop the story goes. */
  setPasses(beat: Beat, passes: number): void {
    const { reader } = this.desk;
    if (!reader.story || beat.kind !== "repeat") return;
    const here = reader.stop();
    reader.route.passes.set(beat.path, Math.max(1, Math.min(MAX_PASSES, passes)));
    reader.resequence();
    reader.cursor = here ? Math.max(-1, findStop(reader.stops, here.beat.path, here.step, 0)) : -1;
    this.halt();
    this.show();
  }
}
