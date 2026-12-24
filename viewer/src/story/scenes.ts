// Stories as scenes: a handful of short animations instead of a long walk of stops.
//
// A story is cut into scenes, one per top-level beat (a flow, a loop, a fork or work
// that happens side by side); the moments before a beat fold into its scene. A scene is
// compiled into a timeline: `legs` are movements from one place to another, `marks` are
// things that happen at a place, and `needs` are the reason for a trip, a question asked
// of a part and the answer it gives (a step's `asks` and `gives`). The stage
// (story/stage.ts) draws the timeline over the map; nothing here touches the DOM.
//
// The shape of a beat is carried by how it moves, not by more stops:
//   a loop        plays once in full, then each later pass as a fast, faint echo
//   side by side  every track plays in the same scene, each starting a beat after the last
//   a fork        plays the branch taken; the others are drawn as dashed roads
//   a link kind   moves its own way (MOVES): a call goes out and comes back, a write
//                 closes over the store, a read opens it, a queue hand-off is dashed
//   inside a part hops between places in one part of the code are a quick spark
//   pass-through  a step that neither asks nor gives is thin and fast
//
// Two registries make this extensible: `MOVES` (how a link kind moves) and `BEATS`
// (how a kind of beat is laid on the timeline). A pack or plugin adds to either.
import type { FlowNode, FlowStep, World } from "../atlas/world";
import { knobs } from "../knobs";
import { branchOf, componentOf, passesOf, walk, type Beat, type ChoiceBeat, type MomentBeat, type RepeatBeat, type Route, type Story, type TogetherBeat } from "./model";

// -- knobs --------------------------------------------------------------------------------

/** How scenes are timed, in seconds at speed 1, and how they advance: what the maintainer picked (2026-12-21). */
export const SCENES_PICKED = {
  /** One hop from a part of the code to another. */
  hop: 0.55,
  /** How much quicker a hop inside one part, or through a step that only passes work along, is. */
  quick: 0.33,
  /** A call coming back, as a share of the hop out. */
  back: 0.55,
  /** The pause at a part once its question has arrived, before it answers. */
  ask: 0.5,
  /** How long an answer is held before the story moves on: the beat per need. */
  hold: 1.0,
  /** A moment said by the person. */
  moment: 1.2,
  /** How fast a later pass of a loop plays, as a share of the first pass's time. */
  echo: 0.2,
  /** How long after the track before it a side-by-side track starts. */
  stagger: 0.5,
  /** Before the first movement, and after the last. */
  lead: 0.35,
  tail: 0.3,
  /**
   * How steep the still shot of a scene may look down, in degrees above the floor. A wide map is held back by the
   * width of the screen, so looking down more steeply fills the height above the dock and spreads the parts out.
   * At or under Fit's own tilt the shot keeps the reader's.
   */
  steepest: 72,
  /** When a scene ends: `wait` for Next, or go on to the next scene by itself (`auto`). */
  advance: "wait" as "wait" | "auto",
};
/** The knobs everything reads: the picks, until a tuner or a test changes them in place. */
export const SCENES: typeof SCENES_PICKED = { ...SCENES_PICKED };
knobs.register("story-scenes", SCENES as unknown as Record<string, unknown>);

// -- how a link kind moves ----------------------------------------------------------------

/**
 * A way of moving along a link. `go` travels there. `call` travels there and, when the next
 * step does not go deeper, comes straight back. `read` opens the place it reads from.
 * `write` closes over the place it writes to. `queue` is a hand-off: drawn dashed.
 */
export type Move = "go" | "call" | "read" | "write" | "queue";

/** Relationship kind to the way it moves. Kinds not listed here `go`. */
export const MOVES: Record<string, Move> = {
  calls: "call",
  reads: "read",
  verifies: "read",
  loads: "read",
  writes: "write",
  consumes: "queue",
  notifies: "queue",
};

/** Entity kinds a write to is a hand-off, not a store: drawn dashed like a queue. */
export const QUEUE_KINDS = new Set(["queue", "topic", "broker", "stream"]);

// -- the timeline -------------------------------------------------------------------------

export interface Leg {
  from: string;
  to: string;
  /** The relationship it travels, by index, and whether it goes along it backwards. */
  via: number | null;
  reversed: boolean;
  t0: number;
  t1: number;
  move: Move;
  /** A hop inside one part of the code. */
  inside: boolean;
  /** Thin and fast: a hop inside one part, a pass-through step, or a call coming back. */
  thin: boolean;
  dashed: boolean;
  /** A call coming back. */
  back: boolean;
  /** A later pass of a loop: faint. */
  ghost: boolean;
  /** A branch not taken: a dashed road, drawn but not travelled. */
  road: boolean;
  /** Which side-by-side track it is on, from 0. */
  track: number;
}

export type Mark =
  /** Something happens at a place with no travel: a flow's first step, a step at the place the last one was. */
  | { type: "pop"; at: string; t: number; ghost: boolean }
  /** A write lands: a ring closes over the place. */
  | { type: "close"; at: string; t: number }
  /** A read: a ring opens from the place read. */
  | { type: "open"; at: string; t: number }
  /** The person says or does something. `at` is null when the map draws no such person. */
  | { type: "moment"; at: string | null; t: number; seconds: number; text: string }
  /** A loop's counter: which pass it is on. `ticks` is when each pass starts. */
  | { type: "loop"; at: string | null; t: number; end: number; label: string; of: number; ticks: number[] }
  /** The condition of a branch not taken, at the end of its road. */
  | { type: "way"; at: string; t: number; text: string; path: string; index: number };

/** Why a trip happens: what a part is asked for, and what it gives back. */
export interface Need {
  at: string;
  /** Where the request comes from, when it travels. */
  from: string | null;
  asks: string;
  /** Null when the atlas does not say: the stage shows it as done. */
  gives: string | null;
  /** True when `asks` is the atlas's own word for what is wanted (a step's `asks`), false when it is said from the caption or the why. */
  written: boolean;
  /** When the request sets off: the question shows from here. */
  tShow: number;
  /** When it arrives. */
  tAsk: number;
  /** When the part answers. */
  tFill: number;
  track: number;
}

export interface SceneStep {
  /** A heading in the list (the flow's name), not a step. */
  heading?: boolean;
  text: string;
  /** Where it happens, by entity id. */
  at: string | null;
  t0: number;
  t1: number;
  /** Said by the person. */
  person?: boolean;
}

export interface Fork {
  /** The choice beat's path, for picking another way. */
  path: string;
  t: number;
  taken: number;
  branches: { when: string; index: number; empty: boolean }[];
}

export interface Scene {
  index: number;
  beats: Beat[];
  title: string;
  /** One sentence: the beat's own caption when the atlas wrote one, else said from its flows. */
  sentence: string;
  legs: Leg[];
  marks: Mark[];
  needs: Need[];
  /** Every step the scene shows, for the list that opens. */
  steps: SceneStep[];
  /** The parts of the code the scene passes through, in order, and when it first reaches each. */
  chain: { part: string; t: number }[];
  /** Every place anything happens at. */
  places: string[];
  forks: Fork[];
  /** Seconds at speed 1. */
  seconds: number;
  /** How many steps the atlas holds for these beats, loops unrolled and every branch counted. */
  count: number;
}

/** Where compiling is on the timeline, and how what it lays down is drawn. */
export interface Cursor {
  t: number;
  /** Multiplies every duration: 1 for a first pass, `SCENES.echo` for a loop's later passes, 0 for a road. */
  speed: number;
  ghost: boolean;
  road: boolean;
  track: number;
  /** Said before a flow's name in the step list: "if the card is declined", a track's label. */
  tag: string;
}

/** What a beat compiler may use: the scene being built and the way to lay other beats down. */
export interface Compiling {
  world: World;
  route: Route;
  scene: Scene;
  /** The person who lives through the story, when the map draws them. */
  actor: string | null;
  /** Lay a list of beats down from `cx.t`. Returns when they end. */
  run(beats: Beat[], cx: Cursor): number;
}

/** How a kind of beat is laid on the timeline. Returns when it ends. Add a kind here to teach scenes a new beat. */
export const BEATS: Record<string, (beat: Beat, cx: Cursor, c: Compiling) => number> = {
  flow: (beat, cx, c) => (beat.kind === "flow" ? layFlow(beat.flow, cx, c) : cx.t),
  moment: (beat, cx, c) => (beat.kind === "moment" ? layMoment(beat, cx, c) : cx.t),
  repeat: (beat, cx, c) => (beat.kind === "repeat" ? layRepeat(beat, cx, c) : cx.t),
  together: (beat, cx, c) => (beat.kind === "together" ? layTogether(beat, cx, c) : cx.t),
  choice: (beat, cx, c) => (beat.kind === "choice" ? layChoice(beat, cx, c) : cx.t),
};

// -- cutting a story into scenes ----------------------------------------------------------

/** A story's beats in scenes: one per top-level beat that is not a moment, each with the moments before it. */
export function cutScenes(story: Story): Beat[][] {
  const groups: Beat[][] = [];
  let carry: Beat[] = [];
  for (const beat of story.beats) {
    if (beat.kind === "moment") carry.push(beat);
    else {
      groups.push([...carry, beat]);
      carry = [];
    }
  }
  // Moments after the last beat close its scene; a story of moments alone is one scene.
  if (carry.length) {
    if (groups.length) groups[groups.length - 1]!.push(...carry);
    else groups.push(carry);
  }
  return groups;
}

/** How many steps the atlas holds for these beats: loops as many times as they typically run, every branch and track. */
export function stepCount(beats: Beat[]): number {
  let n = 0;
  for (const beat of beats) {
    if (beat.kind === "flow") n += beat.flow.steps.length;
    else if (beat.kind === "moment") n += 1;
    else if (beat.kind === "repeat") n += stepCount(beat.beats) * (beat.times ?? 1);
    else if (beat.kind === "choice") n += beat.branches.reduce((sum, b) => sum + stepCount(b.beats), 0);
    else if (beat.kind === "together") n += beat.tracks.reduce((sum, t) => sum + stepCount(t.beats), 0);
  }
  return n;
}

const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const flowNames = (beats: Beat[]): string[] => [...new Set([...walk(beats)].flatMap((b) => (b.kind === "flow" ? [b.flow.raw.name] : [])))].slice(0, 5);

function titleOf(beats: Beat[]): string {
  const main = beats.find((b) => b.kind !== "moment") ?? beats[0];
  if (!main) return "";
  if (main.kind === "repeat") return `${upper(main.label)}${main.times ? `, ${main.times} times` : ""}`;
  if (main.kind === "choice") {
    const whens = main.branches.map((b) => b.when).filter((w) => w.toLowerCase() !== "otherwise");
    return whens.map((w, i) => (i ? lower(w) : upper(w))).join(", or ") || "Which way?";
  }
  if (main.kind === "together") return `${upper(main.tracks.map((t) => t.label ?? "meanwhile").join(" and "))}, side by side`;
  if (main.kind === "moment") return main.caption;
  return main.flow.raw.name;
}

function sentenceOf(beats: Beat[]): string {
  const main = beats.find((b) => b.kind !== "moment");
  // The atlas's own sentence for the beat wins: phase 7b writes one per scene.
  if (main?.caption) return main.caption;
  const out: string[] = [];
  for (const beat of beats) {
    if (beat.kind === "moment") out.push(beat.caption);
    else if (beat.kind === "flow") out.push(beat.flow.raw.summary ?? beat.flow.raw.trigger);
    else {
      const names = flowNames(beat.kind === "choice" ? (beat.branches.find((b) => b.beats.length)?.beats ?? []) : [beat]);
      if (names.length) out.push(`${names.map((n, i) => (i ? lower(n) : n)).join(", ")}.`);
    }
    if (out.length === 2) break;
  }
  return out.join(" ");
}

// -- compiling a scene --------------------------------------------------------------------

const within = (world: World, id: string, other: string): boolean => id === other || world.ancestors(id).includes(other);
const touches = (world: World, a: string, b: string): boolean => within(world, a, b) || within(world, b, a);

/** Where a step's work comes from: the other end of the link it arrives by, else the step before. */
export function fromOf(world: World, steps: FlowStep[], index: number): string | null {
  const step = steps[index]!;
  const before = index > 0 ? steps[index - 1]!.at : null;
  const link = step.via != null ? world.relationships[step.via] : undefined;
  if (!link) return before;
  const atTo = touches(world, step.at, link.to);
  const atFrom = touches(world, step.at, link.from);
  const other = atTo && !atFrom ? link.from : atFrom && !atTo ? link.to : null;
  if (!other || !world.entities.has(other)) return before;
  // The step before is the finer place when it sits inside the link's end.
  return before && within(world, before, other) ? before : other;
}

const trimStop = (text: string) => text.trim().replace(/[.!]$/, "");

/** What a step is for: its `asks` and `gives`; in a flow that has none anywhere, said from its why or caption. */
function needOf(step: FlowStep, written: boolean, visit: boolean): { asks: string; gives: string | null; written: boolean } | null {
  const asks = step.raw.asks?.trim();
  const gives = step.raw.gives?.trim();
  if (asks || gives) return { asks: asks || trimStop(step.raw.caption), gives: gives || null, written: Boolean(asks) };
  if (written || !visit) return null;
  return { asks: trimStop(step.raw.why?.trim() || step.raw.caption), gives: step.raw.carries?.trim() || null, written: false };
}

function touch(c: Compiling, id: string, t: number): void {
  const part = componentOf(c.world, id);
  const chain = c.scene.chain;
  if (chain[chain.length - 1]?.part !== part) chain.push({ part, t });
}

function layFlow(flow: FlowNode, cx: Cursor, c: Compiling): number {
  const { world, scene } = c;
  const steps = flow.steps;
  const real = !cx.ghost && !cx.road;
  /** The flow says what its stops are for somewhere: a step with neither word only passes the work along. */
  const written = steps.some((s) => s.raw.asks?.trim() || s.raw.gives?.trim());
  let t = cx.t;
  let open: Need | null = null;
  let visiting: string | null = null;
  let visits = 0;
  const close = (): void => {
    if (!open) return;
    open.tFill = t;
    t += SCENES.hold * cx.speed;
    open = null;
  };
  if (real) scene.steps.push({ heading: true, text: `${cx.tag ? `${cx.tag}: ` : ""}${flow.raw.name}`, at: null, t0: t, t1: t });
  steps.forEach((step, i) => {
    const to = step.at;
    const from = fromOf(world, steps, i);
    const part = componentOf(world, to);
    const visit = part !== visiting;
    if (visit) {
      visiting = part;
      visits++;
    }
    // In a flow that names no needs, the first part reached is where it starts, not a stop with a purpose.
    const need = real ? needOf(step, written, visit && visits > 1) : null;
    const line: SceneStep = { text: step.raw.caption, at: to, t0: t, t1: t };
    if (real) {
      scene.steps.push(line);
      touch(c, to, t);
    }
    if (need) close();
    const entry: Need | null = need ? { at: to, from: null, asks: need.asks, gives: need.gives, written: need.written, tShow: t, tAsk: t, tFill: Infinity, track: cx.track } : null;
    if (entry) scene.needs.push(entry);
    if (!from || from === to) {
      if (!cx.road) scene.marks.push({ type: "pop", at: to, t, ghost: cx.ghost });
      t += 0.25 * cx.speed;
      if (entry) {
        entry.tAsk = t;
        open = entry;
        t += SCENES.ask * cx.speed;
      }
      line.t1 = t;
      return;
    }
    const inside = componentOf(world, from) === part;
    const link = step.via != null ? world.relationships[step.via] : undefined;
    const move: Move = inside ? "go" : ((link && MOVES[link.raw.kind]) ?? "go");
    // A step that neither asks nor gives, in a flow that says what its stops are for, only passes the work along.
    const passing = written && !need && !open;
    const thin = inside || passing;
    const seconds = SCENES.hop * cx.speed * (thin ? SCENES.quick : 1);
    const dashed = move === "queue" || (move === "write" && QUEUE_KINDS.has(world.entities.get(to)?.raw.kind ?? ""));
    const reversed = Boolean(link && touches(world, from, link.to) && !touches(world, from, link.from));
    const leg: Leg = { from, to, via: step.via ?? null, reversed, t0: t, t1: t + seconds, move, inside, thin, dashed, back: false, ghost: cx.ghost, road: cx.road, track: cx.track };
    scene.legs.push(leg);
    t += seconds;
    if (entry) {
      entry.from = from;
      entry.tAsk = t;
      open = entry;
      t += SCENES.ask * cx.speed;
    }
    if (real && move === "write") scene.marks.push({ type: "close", at: to, t: leg.t1 });
    if (real && move === "read") scene.marks.push({ type: "open", at: to, t: leg.t1 });
    // A call whose next step does not go deeper comes straight back, with its answer.
    const next = steps[i + 1];
    const nextFrom = next ? fromOf(world, steps, i + 1) : null;
    if (move === "call" && next && nextFrom && nextFrom !== to && componentOf(world, nextFrom) !== part) {
      if (open === entry) close();
      const home = SCENES.hop * cx.speed * SCENES.back;
      scene.legs.push({ ...leg, from: to, to: from, reversed: !reversed, t0: t, t1: t + home, thin: true, back: true });
      t += home;
    }
    line.t1 = t;
  });
  close();
  return t;
}

function layMoment(beat: MomentBeat, cx: Cursor, c: Compiling): number {
  const seconds = SCENES.moment * cx.speed;
  if (!cx.ghost && !cx.road) {
    const at = beat.at && c.world.entities.has(beat.at) ? beat.at : c.actor;
    c.scene.marks.push({ type: "moment", at, t: cx.t, seconds, text: beat.caption });
    c.scene.steps.push({ text: beat.caption, at, t0: cx.t, t1: cx.t + seconds, person: true });
  }
  return cx.t + seconds;
}

/** A loop: once in full, then each later pass as a fast, faint echo, with a counter. */
function layRepeat(beat: RepeatBeat, cx: Cursor, c: Compiling): number {
  const passes = passesOf(beat, c.route);
  const first = [...walk(beat.beats)].find((b) => b.kind === "flow");
  const at = first?.kind === "flow" ? (first.flow.steps[0]?.at ?? null) : c.actor;
  const counter: Mark = { type: "loop", at, t: cx.t, end: cx.t, label: beat.label, of: passes, ticks: [cx.t] };
  if (!cx.road) c.scene.marks.push(counter);
  let t = c.run(beat.beats, cx);
  for (let pass = 1; pass < passes; pass++) {
    counter.ticks.push(t);
    t = c.run(beat.beats, { ...cx, t, ghost: true, speed: cx.speed * SCENES.echo });
  }
  counter.end = t;
  return t;
}

/** Work that happens side by side: every track in the same scene, each starting a beat after the one before. */
function layTogether(beat: TogetherBeat, cx: Cursor, c: Compiling): number {
  let end = cx.t;
  beat.tracks.forEach((track, k) => {
    end = Math.max(end, c.run(track.beats, { ...cx, t: cx.t + k * SCENES.stagger * cx.speed, track: cx.track + k, tag: track.label ?? cx.tag }));
  });
  return end;
}

/** A fork: the branch taken plays; every other branch that goes somewhere is a dashed road with its condition. */
function layChoice(beat: ChoiceBeat, cx: Cursor, c: Compiling): number {
  const live = beat.branches.map((b, index) => ({ ...b, index })).filter((b) => b.beats.length);
  const picked = c.route.choices.has(beat.path) ? branchOf(beat, c.route) : (live[0]?.index ?? 0);
  if (!cx.road && !cx.ghost) {
    c.scene.forks.push({ path: beat.path, t: cx.t, taken: picked, branches: beat.branches.map((b, index) => ({ when: b.when, index, empty: !b.beats.length })) });
    for (const other of live) {
      if (other.index === picked) continue;
      const before = c.scene.legs.length;
      c.run(other.beats, { ...cx, ghost: true, road: true, speed: 0 });
      const roads = c.scene.legs.slice(before);
      for (const leg of roads) {
        leg.t0 = cx.t;
        leg.t1 = cx.t + 0.6;
      }
      const last = roads[roads.length - 1];
      if (last) c.scene.marks.push({ type: "way", at: last.to, t: cx.t, text: other.when, path: beat.path, index: other.index });
    }
  }
  const taken = beat.branches[picked];
  return taken ? c.run(taken.beats, { ...cx, tag: `if ${taken.when}` }) : cx.t;
}

/** Compile one scene's beats into its timeline. `actor` is the person's entity, when the map draws them. */
export function compileScene(world: World, beats: Beat[], route: Route, index = 0, actor: string | null = null): Scene {
  const scene: Scene = { index, beats, title: titleOf(beats), sentence: sentenceOf(beats), legs: [], marks: [], needs: [], steps: [], chain: [], places: [], forks: [], seconds: 0, count: stepCount(beats) };
  const compiling: Compiling = {
    world,
    route,
    scene,
    actor,
    run(list, cx) {
      let t = cx.t;
      for (const beat of list) t = BEATS[beat.kind]?.(beat, { ...cx, t }, compiling) ?? t;
      return t;
    },
  };
  const end = compiling.run(beats, { t: SCENES.lead, speed: 1, ghost: false, road: false, track: 0, tag: "" });
  scene.seconds = end + SCENES.tail;
  const places = new Set<string>();
  for (const leg of scene.legs) places.add(leg.from).add(leg.to);
  for (const mark of scene.marks) if (mark.at) places.add(mark.at);
  for (const need of scene.needs) places.add(need.at);
  scene.places = [...places];
  return scene;
}

/** Every scene of a story, for the route the reader has picked. */
export function scenesOf(world: World, story: Story, route: Route, actor: string | null = null): Scene[] {
  return cutScenes(story).map((beats, index) => compileScene(world, beats, route, index, actor));
}

/** Seconds a story plays as scenes, at speed 1. */
export function sceneSeconds(scenes: Scene[]): number {
  return scenes.reduce((sum, scene) => sum + scene.seconds, 0);
}

// -- reading a timeline at a time ---------------------------------------------------------

/** How far along a leg is at `t`, 0 to 1. */
export const along = (leg: Leg, t: number): number => Math.max(0, Math.min(1, (t - leg.t0) / (leg.t1 - leg.t0 || 1)));

/** The leg carrying the story at `t`: the last one moving that is neither an echo, a road nor a call coming back. */
export function leadAt(scene: Scene, t: number): Leg | null {
  let lead: Leg | null = null;
  for (const leg of scene.legs) if (!leg.ghost && !leg.road && !leg.back && t >= leg.t0 && t < leg.t1) lead = leg;
  return lead;
}

/** Which pass a loop's counter shows at `t`, from 1. */
export function passAt(mark: Extract<Mark, { type: "loop" }>, t: number): number {
  let pass = 0;
  mark.ticks.forEach((tick, i) => {
    if (t >= tick) pass = i + 1;
  });
  return pass;
}

/** How far through the scene's parts the story is at `t`: the index into `chain` of the last part reached, or -1. */
export function chainAt(scene: Scene, t: number): number {
  let at = -1;
  scene.chain.forEach((link, i) => {
    if (t >= link.t) at = i;
  });
  return at;
}
