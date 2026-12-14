// Stories: flows composed into what someone lives through, end to end.
//
// This file is the part with no DOM in it. It turns the atlas's `stories` into
// a tree the viewer can walk, then answers two questions about a tree:
//
//   sequence()  In what order do things happen? One stop per flow step, moment
//               and decision, with loops unrolled and one branch of each choice
//               taken. This is what Next and Play walk along.
//   layout()    Where does each thing go on the storyboard? Time runs left to
//               right, there is one lane per codebase, and loops, choices and
//               things that happen together are boxes around their beats.
//
// A flow that belongs to no story is shown the same way, as a story of one
// beat, so there is one way to step through behaviour and not two.
import type { Note, SourceRef } from "../atlas/types";
import type { FlowNode, World } from "../atlas/world";

// -- the tree -----------------------------------------------------------------------------

interface Common {
  /** Where the beat sits in its story, such as `1.0.2`. Unique within the story. */
  path: string;
  caption: string | null;
  notes: Note[];
  doc: number;
}
export interface FlowBeat extends Common {
  kind: "flow";
  flow: FlowNode;
}
export interface MomentBeat extends Common {
  kind: "moment";
  caption: string;
  at: string | null;
  /** In a guide: a change to make here, not only a place to look. */
  edit?: boolean;
  /** In a guide: the lines to look at or change. */
  show?: SourceRef | null;
}
export interface RepeatBeat extends Common {
  kind: "repeat";
  label: string;
  times: number | null;
  beats: Beat[];
}
export interface ChoiceBeat extends Common {
  kind: "choice";
  branches: { when: string; beats: Beat[] }[];
}
export interface TogetherBeat extends Common {
  kind: "together";
  tracks: { label: string | null; beats: Beat[] }[];
}
export type Beat = FlowBeat | MomentBeat | RepeatBeat | ChoiceBeat | TogetherBeat;

export interface Story {
  id: string;
  name: string;
  actor: string | null;
  summary: string | null;
  beats: Beat[];
  /** A flow shown by itself, not a story the atlas wrote. */
  lone: boolean;
  /** A guide, not a story: a tour of the code, or a recipe for a common job. */
  guide?: "tour" | "recipe";
  /** For a guide, the role lenses it is for. */
  for?: string[];
}

/** The atlas's raw beat, read loosely so a newer or older file still loads. */
interface RawBeat {
  kind?: string;
  flow?: string;
  caption?: string | null;
  at?: string | null;
  label?: string;
  times?: number | null;
  notes?: Note[];
  beats?: RawBeat[];
  branches?: { when: string; beats?: RawBeat[] }[];
  tracks?: { label?: string | null; beats?: RawBeat[] }[];
}
interface RawStory {
  id: string;
  name: string;
  actor?: string;
  summary?: string | null;
  beats?: RawBeat[];
}

/** How many times a loop is walked when the atlas gives no typical count. */
export const DEFAULT_PASSES = 2;
export const MAX_PASSES = 5;

/** Every story in the world, in the order the atlas lists them. */
export function storiesOf(world: World): Story[] {
  const flows = new Map(world.flows.map((f) => [f.id, f]));
  const out: Story[] = [];
  world.docs.forEach((doc, index) => {
    const read = (raws: RawBeat[] | undefined, base: string): Beat[] =>
      (raws ?? []).flatMap((raw, i): Beat[] => {
        const path = base ? `${base}.${i}` : String(i);
        const common = { path, caption: raw.caption ?? null, notes: raw.notes ?? [], doc: index };
        switch (raw.kind ?? "flow") {
          case "flow": {
            const flow = flows.get(doc.prefix + raw.flow);
            return flow ? [{ ...common, kind: "flow", flow }] : [];
          }
          case "moment":
            return [{ ...common, kind: "moment", caption: raw.caption ?? "", at: raw.at ? doc.prefix + raw.at : null }];
          case "repeat":
            return [{ ...common, kind: "repeat", label: raw.label ?? "again", times: raw.times ?? null, beats: read(raw.beats, path) }];
          case "choice":
            return [{ ...common, kind: "choice", branches: (raw.branches ?? []).map((b, j) => ({ when: b.when, beats: read(b.beats, `${path}.${j}`) })) }];
          case "together":
            return [{ ...common, kind: "together", tracks: (raw.tracks ?? []).map((t, j) => ({ label: t.label ?? null, beats: read(t.beats, `${path}.${j}`) })) }];
          default:
            return []; // a kind this viewer does not know is skipped, never an error
        }
      });
    for (const raw of ((doc.atlas as { stories?: RawStory[] }).stories ?? [])) {
      out.push({ id: doc.prefix + raw.id, name: raw.name, actor: raw.actor ?? null, summary: raw.summary ?? null, beats: read(raw.beats, ""), lone: false });
    }
  });
  return out;
}

/** Raw guide beats: stops and edits, read loosely like story beats. */
interface RawGuideBeat {
  kind?: string;
  caption?: string | null;
  at?: string | null;
  home?: string | null;
  path?: string | null;
  show?: SourceRef | null;
  notes?: Note[];
}

/** The deepest entity whose source covers a path, within one document. */
function coveringEntity(world: World, doc: number, path: string): string | null {
  let best: { id: string; length: number } | null = null;
  for (const entity of world.entities.values()) {
    if (entity.doc !== doc) continue;
    for (const ref of entity.raw.source ?? []) {
      const base = ref.path.replace(/^\.\/?/, "").replace(/\/$/, "");
      const covers = base === "" || path === base || path.startsWith(`${base}/`);
      if (covers && !/[*?]/.test(base) && (!best || base.length > best.length)) best = { id: entity.id, length: base.length };
    }
  }
  return best?.id ?? null;
}

/**
 * The atlas's guides (tours and recipes) as stories, so the dock walks them the same
 * way: each stop or edit is a moment at the place it names, with the lines to look at.
 */
export function guidesOf(world: World): Story[] {
  const out: Story[] = [];
  world.docs.forEach((doc, index) => {
    const raw = doc.atlas as { guides?: { id: string; kind: "tour" | "recipe"; name: string; summary?: string | null; for?: string[]; beats?: RawGuideBeat[] }[]; homes?: { id: string; entity?: string | null; where: string }[] };
    const homes = new Map((raw.homes ?? []).map((h) => [h.id, h]));
    for (const guide of raw.guides ?? []) {
      const beats: Beat[] = (guide.beats ?? []).map((b, i): MomentBeat => {
        const home = b.home ? homes.get(b.home) : undefined;
        const path = b.path ?? b.show?.path ?? home?.where ?? null;
        const local = b.at ?? home?.entity ?? null;
        const at = local ? doc.prefix + local : path ? coveringEntity(world, index, path.replace(/\/$/, "")) : null;
        return {
          kind: "moment",
          path: String(i),
          caption: b.caption ?? "",
          notes: b.notes ?? [],
          doc: index,
          at: at && world.entities.has(at) ? at : null,
          edit: b.kind === "edit",
          // A path with pattern words ({name}) is where a new file goes, not a file to open.
          show: b.show ?? (b.path && !b.path.includes("{") ? { source: doc.atlas.sources?.[0]?.id ?? "", path: b.path } : null),
        };
      });
      out.push({ id: `guide:${doc.prefix}${guide.id}`, name: guide.name, actor: null, summary: guide.summary ?? null, beats, lone: false, guide: guide.kind, for: guide.for ?? [] });
    }
  });
  return out;
}

/** A flow as a story of one beat. */
export function loneStory(flow: FlowNode): Story {
  return {
    id: `flow:${flow.id}`,
    name: flow.raw.name,
    actor: null,
    summary: flow.raw.summary ?? null,
    beats: [{ kind: "flow", path: "0", caption: null, notes: [], doc: flow.doc, flow }],
    lone: true,
  };
}

/** Every beat of a story, depth first. */
export function* walk(beats: Beat[]): Generator<Beat> {
  for (const beat of beats) {
    yield beat;
    if (beat.kind === "repeat") yield* walk(beat.beats);
    else if (beat.kind === "choice") for (const b of beat.branches) yield* walk(b.beats);
    else if (beat.kind === "together") for (const t of beat.tracks) yield* walk(t.beats);
  }
}

export const flowsIn = (story: Story): FlowNode[] => [...new Set([...walk(story.beats)].flatMap((b) => (b.kind === "flow" ? [b.flow] : [])))];

// -- order: what Next walks along ---------------------------------------------------------

/** The reader's own decisions about one story: which branch, and how many times round. */
export interface Route {
  /** Choice path to the index of the branch taken. Unset means the first. */
  choices: Map<string, number>;
  /** Repeat path to how many passes to walk. */
  passes: Map<string, number>;
}
export const emptyRoute = (): Route => ({ choices: new Map(), passes: new Map() });

export interface Stop {
  beat: Beat;
  /** For a flow: 0 is the trigger, then steps from 1. */
  step: number;
  /** The loops this stop is inside, outermost first, with which pass it is on. */
  loops: { path: string; label: string; pass: number; of: number }[];
  /** A later pass of a loop, read as one stop: "again, for the next one". Its beat is the loop. */
  again?: boolean;
}

export function passesOf(beat: RepeatBeat, route: Route): number {
  return Math.max(1, Math.min(MAX_PASSES, route.passes.get(beat.path) ?? beat.times ?? DEFAULT_PASSES));
}
export function branchOf(beat: ChoiceBeat, route: Route): number {
  return Math.max(0, Math.min(beat.branches.length - 1, route.choices.get(beat.path) ?? 0));
}

/**
 * Every stop of a story in order, for the route the reader has picked. With
 * `fold`, a loop's first pass is walked in full and each later pass is one stop
 * of its own, so three products looked at are not three full replays.
 */
export function sequence(story: Story, route: Route, fold = false): Stop[] {
  const out: Stop[] = [];
  const visit = (beats: Beat[], loops: Stop["loops"]): void => {
    for (const beat of beats) {
      if (beat.kind === "flow") {
        for (let step = 0; step <= beat.flow.steps.length; step++) out.push({ beat, step, loops });
      } else if (beat.kind === "moment") {
        out.push({ beat, step: 0, loops });
      } else if (beat.kind === "repeat") {
        const of = passesOf(beat, route);
        for (let pass = 1; pass <= of; pass++) {
          const inside = [...loops, { path: beat.path, label: beat.label, pass, of }];
          if (fold && pass > 1) out.push({ beat, step: 0, loops: inside, again: true });
          else visit(beat.beats, inside);
        }
      } else if (beat.kind === "choice") {
        out.push({ beat, step: 0, loops }); // the decision is a stop: this is where the reader picks an avenue
        visit(beat.branches[branchOf(beat, route)]?.beats ?? [], loops);
      } else {
        for (const track of beat.tracks) visit(track.beats, loops);
      }
    }
  };
  visit(story.beats, []);
  return out;
}

/** The first stop at or after `from` that is this beat (and this step of it), else the first anywhere. */
export function findStop(stops: Stop[], path: string, step: number, from = 0): number {
  const match = (s: Stop) => s.beat.path === path && s.step === step;
  for (let i = Math.max(0, from); i < stops.length; i++) if (match(stops[i]!)) return i;
  return stops.findIndex(match);
}

/**
 * Make a beat reachable: pick, on every choice above it, the branch it is in.
 * Returns whether the route changed.
 */
export function routeTo(story: Story, path: string, route: Route): boolean {
  let changed = false;
  const visit = (beats: Beat[]): boolean => {
    for (const beat of beats) {
      if (beat.path === path) return true;
      if (beat.kind === "repeat" && visit(beat.beats)) return true;
      if (beat.kind === "together" && beat.tracks.some((t) => visit(t.beats))) return true;
      if (beat.kind === "choice") {
        const index = beat.branches.findIndex((b) => visit(b.beats));
        if (index >= 0) {
          if (branchOf(beat, route) !== index) {
            route.choices.set(beat.path, index);
            changed = true;
          }
          return true;
        }
      }
    }
    return false;
  };
  visit(story.beats);
  return changed;
}

// -- lanes: whose code a thing happens in -------------------------------------------------

export interface Lane {
  key: string;
  label: string;
  /** The entity the lane stands for, when it is a codebase. */
  entity: string | null;
}
export const ACTOR_LANE = "actor";
export const OUTSIDE_LANE = "outside";

/** The codebase an entity belongs to: the nearest repository above it, else nothing (it is outside them all). */
export function homeOf(world: World, id: string): string | null {
  for (const at of [id, ...world.ancestors(id)]) if (world.entities.get(at)?.raw.kind === "repository") return at;
  return null;
}

// -- place: the storyboard ----------------------------------------------------------------

export interface Dot {
  x: number;
  lane: number;
  /** 0 is the trigger. */
  step: number;
  conditional: boolean;
}
export interface Item {
  beat: FlowBeat | MomentBeat;
  x: number;
  w: number;
  lane: number;
  label: string;
  /** Other lanes a flow passes through, when it is drawn closed. */
  touches: number[];
  /** A flow drawn open: one dot per step, each in the lane the step happens in. */
  dots: Dot[] | null;
  /** How many boxes it is inside. */
  depth: number;
  /** On an avenue the reader has not taken. */
  dim: boolean;
}
export interface Column {
  x: number;
  w: number;
  label: string;
  index: number;
  chosen: boolean;
}
export interface Region {
  beat: RepeatBeat | ChoiceBeat | TogetherBeat;
  x: number;
  w: number;
  depth: number;
  label: string;
  columns: Column[];
  dim: boolean;
}
export interface Link {
  from: { x: number; lane: number };
  to: { x: number; lane: number };
  dim: boolean;
}
export interface Board {
  lanes: Lane[];
  items: Item[];
  regions: Region[];
  links: Link[];
  width: number;
  /** How many heading rows the board needs above its lanes: one per level of box. */
  depth: number;
}

export const SIZE = { char: 6.4, pad: 26, gap: 22, box: 12, dot: 26, minItem: 64, column: 40 };
const textWidth = (text: string) => Math.ceil(text.length * SIZE.char);

interface Port {
  x: number;
  lane: number;
}
interface Placed {
  w: number;
  in: Port | null;
  out: Port | null;
}

/** Lay a story out. `open` is the path of the flow drawn with its steps showing. */
export function layout(world: World, story: Story, route: Route, open: string | null = null): Board {
  // Lanes first: the actor, then each codebase in the order the story reaches it, then everything outside.
  const lanes: Lane[] = [];
  const laneIndex = new Map<string, number>();
  const lane = (key: string, label: string, entity: string | null): void => {
    if (!laneIndex.has(key)) laneIndex.set(key, lanes.push({ key, label, entity }) - 1);
  };
  const keyOf = (entity: string | null): string => (entity ? (homeOf(world, entity) ?? OUTSIDE_LANE) : ACTOR_LANE);
  const all = [...walk(story.beats)];
  if (all.some((b) => b.kind === "moment" && !b.at)) lane(ACTOR_LANE, story.actor ?? "someone", null);
  let outside = false;
  for (const beat of all) {
    const ids = beat.kind === "flow" ? beat.flow.steps.map((s) => s.at) : beat.kind === "moment" && beat.at ? [beat.at] : [];
    for (const id of ids) {
      const home = homeOf(world, id);
      if (home) lane(home, world.entities.get(home)!.raw.name, home);
      else outside = true;
    }
  }
  if (outside) lane(OUTSIDE_LANE, "Outside", null);
  if (!lanes.length) lane(ACTOR_LANE, story.actor ?? "someone", null);
  const laneOf = (entity: string | null) => laneIndex.get(keyOf(entity)) ?? 0;

  const items: Item[] = [];
  const regions: Region[] = [];
  const links: Link[] = [];
  let deepest = 0;

  const row = (beats: Beat[], x: number, depth: number, dim: boolean): Placed => {
    let at = x;
    let first: Port | null = null;
    let last: Port | null = null;
    beats.forEach((beat, i) => {
      if (i) at += SIZE.gap;
      const placed = place(beat, at, depth, dim);
      if (placed.in && last) links.push({ from: last, to: placed.in, dim });
      first ??= placed.in;
      last = placed.out ?? last;
      at += placed.w;
    });
    return { w: at - x, in: first, out: last };
  };

  const place = (beat: Beat, x: number, depth: number, dim: boolean): Placed => {
    if (beat.kind !== "flow" && beat.kind !== "moment") deepest = Math.max(deepest, depth + 1); // a box has a heading row
    if (beat.kind === "moment") {
      const w = Math.max(SIZE.minItem, textWidth(beat.caption.length > 34 ? `${beat.caption.slice(0, 33)}…` : beat.caption) + SIZE.pad);
      const l = laneOf(beat.at);
      items.push({ beat, x, w, lane: l, label: beat.caption, touches: [], dots: null, depth, dim });
      return { w, in: { x, lane: l }, out: { x: x + w, lane: l } };
    }
    if (beat.kind === "flow") {
      const stepLanes = beat.flow.steps.map((s) => laneOf(s.at));
      const l = stepLanes[0] ?? 0;
      const label = beat.flow.raw.name;
      if (beat.path === open) {
        const count = beat.flow.steps.length + 1;
        const w = Math.max(textWidth(label) + SIZE.pad, count * SIZE.dot + SIZE.box);
        const start = x + (w - count * SIZE.dot) / 2 + SIZE.dot / 2;
        const dots: Dot[] = [{ x: start, lane: l, step: 0, conditional: false }];
        beat.flow.steps.forEach((s, i) => dots.push({ x: start + (i + 1) * SIZE.dot, lane: stepLanes[i]!, step: i + 1, conditional: Boolean(s.raw.condition) }));
        items.push({ beat, x, w, lane: l, label, touches: [], dots, depth, dim });
        deepest = Math.max(deepest, depth + 1); // an open flow is a box with a title of its own
        return { w, in: { x: dots[0]!.x, lane: l }, out: { x: dots[dots.length - 1]!.x, lane: dots[dots.length - 1]!.lane } };
      }
      const w = Math.max(SIZE.minItem, textWidth(label) + SIZE.pad);
      items.push({ beat, x, w, lane: l, label, touches: [...new Set(stepLanes)].filter((s) => s !== l), dots: null, depth, dim });
      return { w, in: { x, lane: l }, out: { x: x + w, lane: l } };
    }
    if (beat.kind === "repeat") {
      const inner = row(beat.beats, x + SIZE.box, depth + 1, dim);
      const label = `↻ ${beat.label}`;
      const w = Math.max(inner.w + SIZE.box * 2, textWidth(label) + 60 + MAX_PASSES * 12);
      regions.push({ beat, x, w, depth, label, columns: [], dim });
      return { w, in: inner.in, out: inner.out };
    }
    // A choice or things at once: one column each, side by side, under a heading of its own.
    const parts = beat.kind === "choice" ? beat.branches.map((b) => ({ label: b.when, beats: b.beats })) : beat.tracks.map((t) => ({ label: t.label ?? "meanwhile", beats: t.beats }));
    const taken = beat.kind === "choice" ? branchOf(beat, route) : -1;
    const columns: Column[] = [];
    let at = x + SIZE.box;
    let enter: Port | null = null;
    let leave: Port | null = null;
    parts.forEach((part, index) => {
      const chosen = beat.kind === "together" || index === taken;
      const inner = row(part.beats, at + SIZE.box / 2, depth + 1, dim || !chosen);
      const w = Math.max(inner.w + SIZE.box, textWidth(part.label) + 30, SIZE.column);
      columns.push({ x: at, w, label: part.label, index, chosen });
      if (chosen) {
        enter ??= inner.in;
        leave = inner.out ?? leave;
      }
      at += w + 6;
    });
    const w = at - 6 + SIZE.box - x;
    regions.push({ beat, x, w, depth, label: beat.kind === "choice" ? "one of" : "at the same time", columns, dim });
    return { w, in: enter, out: leave };
  };

  const placed = row(story.beats, SIZE.box, 0, false);
  return { lanes, items, regions, links, width: placed.w + SIZE.box * 2, depth: deepest };
}

// -- time: when the story first reaches each thing -----------------------------------------

/** For every entity a story touches (and everything containing it): the order it is first reached, from 1. */
export function reachOrder(world: World, story: Story): Map<string, number> {
  const out = new Map<string, number>();
  let n = 0;
  const reach = (id: string) => {
    n++;
    for (const at of [id, ...world.ancestors(id)]) if (!out.has(at)) out.set(at, n);
  };
  for (const beat of walk(story.beats)) {
    if (beat.kind === "flow") for (const step of beat.flow.steps) reach(step.at);
    else if (beat.kind === "moment" && beat.at) reach(beat.at);
  }
  return out;
}

/** Flows that pass through the same place as a stop, other than the one being followed: avenues to take from here. */
export function avenues(world: World, stop: Stop): FlowNode[] {
  const at = stop.beat.kind === "flow" ? stop.beat.flow.steps[Math.max(0, stop.step - 1)]?.at : stop.beat.kind === "moment" ? stop.beat.at : null;
  if (!at) return [];
  const current = stop.beat.kind === "flow" ? stop.beat.flow.id : null;
  return world.flows.filter((f) => f.id !== current && f.steps.some((s) => s.at === at));
}

// -- lanes over time: the dock's timeline -------------------------------------------------

export interface TimelineColumn {
  /** Index into the stops the timeline was made from. */
  index: number;
  lane: number;
  kind: "trigger" | "step" | "moment" | "choice";
  chapter: number;
  /** A step that does not always happen. */
  conditional: boolean;
}
export interface Chapter {
  /** First and last column, inclusive. */
  from: number;
  to: number;
  label: string;
  /** The beat the chapter is: a flow, a moment or a decision. */
  path: string;
  /** Which pass of a loop this is, such as "2 of 3", when it is inside one. */
  pass: string | null;
}
export interface Timeline {
  lanes: Lane[];
  columns: TimelineColumn[];
  chapters: Chapter[];
}

/**
 * A story as time running left to right: one column per stop, each in the lane
 * of the codebase it happens in, grouped into chapters (one per flow, moment or
 * decision, and one per pass of a loop). It shows the route the reader has
 * picked and nothing else, so the order on screen is the order Next walks.
 */
export function timeline(world: World, story: Story, stops: Stop[]): Timeline {
  const lanes: Lane[] = [];
  const laneIndex = new Map<string, number>();
  const lane = (key: string, label: string, entity: string | null): number => {
    if (!laneIndex.has(key)) laneIndex.set(key, lanes.push({ key, label, entity }) - 1);
    return laneIndex.get(key)!;
  };
  const placeLane = (id: string): number => {
    const home = homeOf(world, id);
    return home ? lane(home, world.entities.get(home)!.raw.name, home) : lane(OUTSIDE_LANE, "Outside", null);
  };
  const actor = () => lane(ACTOR_LANE, story.actor ?? "someone", null);
  // The person's lane comes first when anything happens outside the code.
  if (stops.some((s) => (s.beat.kind === "moment" && !s.beat.at) || s.beat.kind === "choice")) actor();

  const columns: TimelineColumn[] = [];
  const chapters: Chapter[] = [];
  let last = "";
  stops.forEach((stop, index) => {
    const { beat } = stop;
    const pass = stop.loops.length ? stop.loops.map((l) => `${l.pass} of ${l.of}`).join(", ") : null;
    const key = `${beat.path}|${pass ?? ""}`;
    if (key !== last) {
      last = key;
      const label = beat.kind === "flow" ? beat.flow.raw.name : beat.kind === "moment" ? beat.caption : beat.kind === "choice" ? "Which way?" : "";
      chapters.push({ from: index, to: index, label, path: beat.path, pass });
    }
    chapters[chapters.length - 1]!.to = index;
    const chapter = chapters.length - 1;
    if (beat.kind === "flow") {
      const step = beat.flow.steps[Math.max(0, stop.step - 1)];
      columns.push({ index, lane: step ? placeLane(step.at) : actor(), kind: stop.step === 0 ? "trigger" : "step", chapter, conditional: stop.step > 0 && Boolean(step?.raw.condition) });
    } else if (beat.kind === "moment") {
      columns.push({ index, lane: beat.at && world.entities.has(beat.at) ? placeLane(beat.at) : actor(), kind: "moment", chapter, conditional: false });
    } else {
      columns.push({ index, lane: actor(), kind: "choice", chapter, conditional: false });
    }
  });
  if (!lanes.length) actor();
  return { lanes, columns, chapters };
}

// -- chapters: what Next walks when a story is read by chapter -----------------------------

/**
 * The part of the code a place belongs to, for telling whether a hop moves on: the
 * first thing below its repository that is not just a grouping (a cluster), such as
 * a service, a package or a datastore. A place outside every repository is its own part.
 */
export function componentOf(world: World, id: string): string {
  const chain = [...world.ancestors(id)].reverse().concat(id);
  const repo = chain.findIndex((a) => world.entities.get(a)?.raw.kind === "repository");
  for (let i = repo + 1; i < chain.length; i++) {
    const kind = world.entities.get(chain[i]!)?.raw.kind;
    if (kind !== "cluster" && kind !== "system") return chain[i]!;
  }
  return id;
}

/** Where a stop happens, if anywhere in the code: the step's place, a moment's place. */
export function placeOf(stop: Stop): string | null {
  const { beat } = stop;
  if (beat.kind === "flow") return beat.flow.steps[Math.max(0, stop.step - 1)]?.at ?? null;
  if (beat.kind === "moment") return beat.at;
  if (beat.kind === "repeat") return [...walk(beat.beats)].flatMap((b) => (b.kind === "flow" ? [b.flow.steps[0]?.at ?? null] : b.kind === "moment" ? [b.at] : [])).find(Boolean) ?? null;
  return null;
}

/** Every flow step a stop rides through: one for a step, all of a loop's flows for a later pass. */
export function stepsOf(stop: Stop): { flow: FlowNode; step: number }[] {
  const { beat } = stop;
  if (beat.kind === "flow") return stop.step > 0 ? [{ flow: beat.flow, step: stop.step }] : [];
  if (beat.kind === "repeat") return [...walk(beat.beats)].flatMap((b) => (b.kind === "flow" ? b.flow.steps.map((_, i) => ({ flow: b.flow, step: i + 1 })) : []));
  return [];
}

export interface Part {
  /** First and last stop, inclusive. */
  from: number;
  to: number;
  label: string;
  kind: "flow" | "moment" | "choice" | "again";
  /** The innermost loop and which pass this is, when it is inside one. */
  pass: { label: string; pass: number; of: number } | null;
  /** The stops Next rides through, in order. Never empty. */
  keys: number[];
  /** The lane of each key, in the same order. */
  lanes: number[];
}
export interface Blueprint {
  lanes: Lane[];
  parts: Part[];
  /** For each stop, the part it is in. */
  partOf: number[];
  /** For a key stop, how many hops before it, inside the same part of the code, were folded into it. */
  folded: Map<number, number>;
}
/** Lanes past this many are one lane, "Elsewhere". */
export const MAX_LANES = 7;
/** The one lane past MAX_LANES: every further area shares it, so it is never refused itself. */
const ELSEWHERE_LANE = "elsewhere";

/**
 * A story as chapters, laid out like a service blueprint: one lane for the person,
 * then one per area the story reaches, in the order it reaches them (the top
 * groups of one codebase, or each codebase when it passes through several), then
 * everything outside. A chapter is a flow, a moment, a decision or a later pass of
 * a loop; Next rides through its key stops, the hops that move to another part of
 * the code, and the hops between them fold into the next key.
 */
export function blueprint(world: World, story: Story, stops: Stop[]): Blueprint {
  const lanes: Lane[] = [];
  const laneIndex = new Map<string, number>();
  const lane = (key: string, label: string, entity: string | null): number => {
    if (!laneIndex.has(key)) {
      if (lanes.length >= MAX_LANES && key !== ACTOR_LANE && key !== OUTSIDE_LANE && key !== ELSEWHERE_LANE) return lane(ELSEWHERE_LANE, "Elsewhere", null);
      laneIndex.set(key, lanes.push({ key, label, entity }) - 1);
    }
    return laneIndex.get(key)!;
  };
  const places = stops.map(placeOf).filter((p): p is string => Boolean(p && world.entities.has(p)));
  const homes = new Set(places.map((p) => homeOf(world, p)).filter(Boolean));
  const person = () => lane(ACTOR_LANE, story.actor ?? "someone", null);
  const areaLane = (id: string | null): number => {
    if (!id || !world.entities.has(id)) return person();
    const chain = [...world.ancestors(id)].reverse().concat(id);
    if (chain.some((a) => world.entities.get(a)?.raw.kind === "actor")) return person();
    const r = chain.findIndex((a) => world.entities.get(a)?.raw.kind === "repository");
    if (r < 0) return lane(OUTSIDE_LANE, "Outside", null);
    const area = homes.size > 1 ? chain[r]! : (chain[r + 1] ?? chain[r]!);
    return lane(area, world.entities.get(area)!.raw.name, area);
  };
  // The person comes first whenever anything happens outside the code.
  if (stops.some((s) => s.beat.kind === "choice" || (s.beat.kind === "moment" && !s.beat.at))) person();

  const parts: Part[] = [];
  const partOf: number[] = [];
  const folded = new Map<number, number>();
  let last = "";
  stops.forEach((stop, index) => {
    const { beat } = stop;
    const pass = stop.loops.length ? stop.loops[stop.loops.length - 1]! : null;
    const key = `${beat.path}|${stop.loops.map((l) => l.pass).join(".")}|${stop.again ? "again" : ""}`;
    if (key !== last) {
      last = key;
      const kind = stop.again ? "again" : beat.kind === "flow" || beat.kind === "moment" || beat.kind === "choice" ? beat.kind : "moment";
      const label =
        beat.kind === "flow" ? beat.flow.raw.name : beat.kind === "moment" ? beat.caption : beat.kind === "choice" ? (beat.caption ?? "Which way?") : beat.kind === "repeat" ? `Again, ${beat.label}` : "";
      parts.push({ from: index, to: index, label, kind, pass: pass ? { label: pass.label, pass: pass.pass, of: pass.of } : null, keys: [], lanes: [] });
    }
    const part = parts[parts.length - 1]!;
    part.to = index;
    partOf.push(parts.length - 1);
  });
  // Key stops: the hops that move on to another part of the code, and the last one.
  for (const part of parts) {
    const first = stops[part.from]!;
    if (first.beat.kind === "flow") {
      const steps = first.beat.flow.steps;
      let held = 0;
      for (let i = part.from; i <= part.to; i++) {
        const stop = stops[i]!;
        if (stop.step === 0) continue; // what sets it off: the ride starts at the first step
        const here = steps[stop.step - 1]!;
        const next = steps[stop.step];
        const isKey = stop.step === 1 || !next || i === part.to || componentOf(world, next.at) !== componentOf(world, here.at);
        if (!isKey) {
          held++;
          continue;
        }
        part.keys.push(i);
        part.lanes.push(areaLane(here.at));
        if (held) folded.set(i, held);
        held = 0;
      }
      if (!part.keys.length) {
        part.keys.push(part.from);
        part.lanes.push(areaLane(steps[0]?.at ?? null));
      }
    } else {
      part.keys.push(part.from);
      part.lanes.push(first.beat.kind === "choice" ? person() : areaLane(placeOf(first)));
    }
  }
  if (!lanes.length) person();
  return { lanes, parts, partOf, folded };
}

/** Seconds at speed 1 a chapter of one stop is held, its first key stop takes, and each key stop after it. */
export interface StopTimes {
  single: number;
  first: number;
  hop: number;
}

/**
 * Stops paced by the wire's length (story motion `beat` "today"): each key stop is a wide shot, the ride and a
 * moment to see it land (about 4.6 s, measured), then the chapter is read.
 */
export const BY_WIRE: StopTimes = { single: 4.5, first: 7.3, hop: 4.6 };

/** Seconds a story takes to play by chapter at speed 1, roughly. */
export function playSeconds(board: Blueprint, times: StopTimes = BY_WIRE): number {
  return board.parts.reduce((sum, part) => sum + (part.keys.length === 1 ? times.single : times.first + times.hop * (part.keys.length - 1)), 0);
}
