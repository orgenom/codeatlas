// Where the reader is: which story is open, the way they took through it, and the stop they stand on. Moving is ride.ts's
// job; everything about order and placement is worked out in story/model.ts.
import { nearestVisible } from "../../view/visible";
import { type Way, waysOf } from "../branches";
import { blueprint, type Blueprint, emptyRoute, type Part, placeOf, playSeconds, type Route, sequence, stepsOf, type Stop, type StopTimes, type Story, walk } from "../model";
import { PACE } from "../pace";
import { peopleOf } from "../people";
import type { Desk } from "./desk";

/** How long stops take at speed 1, for the minutes a story card shows (measured on the shopper story). */
export function stopTimes(): StopTimes {
  // A chapter's last stop is held for `end`: counted once per chapter, on its first stop.
  return { single: PACE.end + 0.6, first: PACE.end + 0.4, hop: PACE.travel + PACE.read + 0.05 };
}

/** What the key stop says, in one sentence. */
export function sentenceOf(at: Stop): string {
  const { beat } = at;
  if (at.again && beat.kind === "repeat") {
    const names = [...walk(beat.beats)].flatMap((b) => (b.kind === "flow" ? [b.flow.raw.name] : []));
    return `The same again, ${beat.label}${names.length ? `: ${names.join(", then ")}` : ""}.`;
  }
  if (beat.kind === "flow") return at.step ? beat.flow.steps[at.step - 1]!.raw.caption : beat.flow.raw.trigger;
  if (beat.kind === "moment") return beat.caption;
  if (beat.kind === "choice") return beat.caption ?? "Which way?";
  return "";
}

export class Reader {
  story: Story | null = null;
  /** Which branch of each choice they took, and how many times round each loop they go. */
  route: Route = emptyRoute();
  stops: Stop[] = [];
  board: Blueprint | null = null;
  /** Index into `stops`. -1 is the overview, before anything has happened. */
  cursor = -1;
  /** The chapter is open: Next and Back step its key stops one at a time instead of riding them. */
  opened = false;
  /** The ways out of a decision, worked out once per arrival. */
  private ways: { key: string; list: Way[] } | null = null;

  constructor(private readonly desk: Desk) {}

  /** Take a story on from its overview, or none. */
  take(story: Story | null): void {
    this.story = story;
    this.route = emptyRoute();
    this.opened = false;
    this.cursor = -1;
    this.stops = [];
    this.board = null;
    this.resequence();
  }

  resequence(): void {
    const { world } = this.desk;
    if (!this.story) return;
    this.stops = sequence(this.story, this.route, true);
    this.board = blueprint(world, this.story, this.stops);
  }

  stop(): Stop | null {
    return this.stops[this.cursor] ?? null;
  }

  chapterIndex(): number {
    return this.board && this.cursor >= 0 ? (this.board.partOf[this.cursor] ?? -1) : -1;
  }

  chapter(): Part | null {
    return this.board?.parts[this.chapterIndex()] ?? null;
  }

  /** Before anything has happened: the whole route is on show. A lone flow's trigger is its overview. */
  overview(): boolean {
    return this.cursor < 0 || Boolean(this.story?.lone && this.cursor === 0);
  }

  /** The person who lives through the open story, if the map draws them. */
  personOf(): string | null {
    const { world } = this.desk;
    if (!this.story) return null;
    for (const person of peopleOf(world).values()) if (person.stories.some((s) => s.id === this.story!.id)) return person.id;
    return null;
  }

  /** Who says a moment: its own place, or the person the story is about. */
  speakerOf(beat: { at?: string | null }): string | null {
    const { world } = this.desk;
    return beat.at && world.entities.has(beat.at) ? beat.at : this.personOf();
  }

  /**
   * Next and Back go one stop at a time in an open chapter, and always in a lone
   * flow: a flow by itself is one chapter, so there each step is its own stop.
   */
  stepping(): boolean {
    return this.opened || Boolean(this.story?.lone);
  }

  stepStops(): number[] {
    return this.story?.lone ? this.stops.map((_, i) => i).filter((i) => i > 0) : (this.board?.parts.flatMap((p) => p.keys) ?? []);
  }

  /** The ways out of the decision the reader stands on, worked out once per arrival. */
  waysHere(): Way[] {
    const { world } = this.desk;
    const at = this.stop();
    if (!this.story || !at || at.beat.kind !== "choice") return [];
    const key = `${this.story.id}|${at.beat.path}|${this.cursor}|${[...this.route.choices].join(";")}|${[...this.route.passes].join(";")}`;
    if (this.ways?.key !== key) this.ways = { key, list: waysOf(world, this.story, this.route, at.beat) };
    return this.ways.list;
  }

  /** Where a run of stops happens, as drawn now: each place once, in order. */
  placesOf(from: number, to: number, list: Stop[] = this.stops): string[] {
    const { api, world } = this.desk;
    const frame = api.frame();
    if (!frame) return [];
    const ids = new Set<string>();
    for (const s of list.slice(Math.max(0, from), to + 1)) {
      for (const { flow, step } of stepsOf(s)) {
        const a = flow.steps[step - 1]?.at;
        const b = step > 1 ? flow.steps[step - 2]?.at : null;
        for (const p of [b, a]) {
          const seen = p ? nearestVisible(world, frame.visible, p) : null;
          if (seen) ids.add(seen);
        }
      }
      const place = placeOf(s);
      const seen = place ? nearestVisible(world, frame.visible, place) : null;
      if (seen) ids.add(seen);
    }
    return [...ids];
  }

  /** The links a run of stops travels, as the scene draws them now. */
  linksOf(from: number, to: number, list: Stop[] = this.stops): { key: string; reversed: boolean }[] {
    const { api, world } = this.desk;
    const frame = api.frame();
    if (!frame) return [];
    const out: { key: string; reversed: boolean }[] = [];
    const seen = new Set<string>();
    for (const s of list.slice(Math.max(0, from), to + 1)) {
      for (const { flow, step } of stepsOf(s)) {
        const at = flow.steps[step - 1];
        if (at?.via == null) continue;
        const bundle = frame.bundles.find((b) => b.rels.includes(at.via!));
        if (!bundle || seen.has(bundle.key)) continue;
        seen.add(bundle.key);
        out.push({ key: bundle.key, reversed: bundle.a === nearestVisible(world, frame.visible, at.at) });
      }
    }
    return out;
  }

  /** The key stops a ride lands on: stops on the same closed part as the one before are one stop. */
  rideKeys(p: Part): number[] {
    return this.foldKeys(p.keys, this.stops);
  }

  /** `keys` of the stops `list` as a ride lands on them, with the map as it is drawn now. */
  foldKeys(keys: number[], list: Stop[]): number[] {
    const { api, world } = this.desk;
    const frame = api.frame();
    if (!frame) return keys;
    const out: number[] = [];
    let last: string | null = null;
    for (const k of keys) {
      const place = placeOf(list[k]!);
      const seen = place ? nearestVisible(world, frame.visible, place) : null;
      const inside = Boolean(seen && place && seen !== place);
      if (inside && seen === last && out.length) continue;
      out.push(k);
      last = seen;
    }
    return out;
  }

  /** How many stops a ride passes over after this one, on the same closed part. */
  foldedAfter(k: number): string[] {
    const { world } = this.desk;
    if (!this.board) return [];
    const p = this.board.parts[this.chapterIndex()];
    if (!p) return [];
    const keys = this.rideKeys(p);
    const i = keys.indexOf(k);
    if (i < 0) return [];
    const end = keys[i + 1] ?? Infinity;
    return p.keys.filter((x) => x > k && x < end).map((x) => {
      const place = placeOf(this.stops[x]!);
      return (place && world.entities.get(place)?.raw.name) || "";
    });
  }

  /** Seconds a story plays at speed 1, counting the stops a ride lands on (folded ones are not stops of their own). */
  storySeconds(b: Blueprint, list: Stop[]): number {
    const ridden = { ...b, parts: b.parts.map((p) => ({ ...p, keys: this.foldKeys(p.keys, list) })) };
    return playSeconds(ridden, stopTimes());
  }
}
