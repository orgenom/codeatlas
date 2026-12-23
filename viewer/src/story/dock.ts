// The Stories dock: the one place to step through behaviour.
//
// It lists the atlas's stories by the people who live through them, draws the
// one that is open as a blueprint (a lane for the person, one per part of the
// code it reaches, a column per chapter), and walks it a chapter at a time.
// Walking means driving the same view state a flow always used (`state.flow`),
// so the scene, the crates on belts and the right-click menu all keep working
// and all stay in step with the board: starting a flow anywhere else opens it here.
//
// A chapter is a flow, a moment, a decision or a later pass of a loop. Next
// rides the chapter's key stops (the hops that move to another part of the code);
// the hops in between fold into the key they lead to. Opening a chapter (Down)
// steps it key by key instead.
//
// Everything about order and placement is in model.ts. This file is DOM and
// the small amount of state the reader changes: where they are, which branch
// of each choice they took, and how many times round each loop they go.
import { canonicalLens } from "../team/lensAlias";
import { onSpaceTap } from "../ui/spaceTap";
import { onEscape } from "../ui/escape";
import type { World } from "../atlas/world";
import type { Api } from "../ui/api";
import { add, clear, h } from "../ui/dom";
import { reference } from "../ui/panel";
import { facets } from "../view/facets";
import { levels, nearestVisible, openLevel, openToLevel } from "../view/visible";
import {
  avenues,
  blueprint,
  branchOf,
  componentOf,
  emptyRoute,
  findStop,
  flowsIn,
  guidesOf,
  homeOf,
  loneStory,
  MAX_PASSES,
  placeOf,
  playSeconds,
  BY_WIRE,
  reachOrder,
  routeTo,
  sequence,
  stepsOf,
  storiesOf,
  walk,
  type Beat,
  type Blueprint,
  type Part,
  type Route,
  type Stop,
  type StopTimes,
  type Story,
} from "./model";
import { hasPeople, peopleOf } from "./people";
import "./figures";
import { PACE, pace, SPEEDS } from "./pace";
import { EMBED } from "../ui/embedLook";
import { MOTION } from "./motion";
import { reasonOf, readingSeconds, type Reason } from "./reason";
import { conditionAhead, conditionOf, conditionRun, waysOf, type Way } from "./branches";
import { drawAsk, drawFork } from "./fork";
import { sceneSeconds, scenesOf } from "./scenes";
import { mountStage } from "./stage";
import "./story.css";

const SVG = "http://www.w3.org/2000/svg";
/** The blueprint: a row per lane, a column per chapter, the chapter being read wider. */
const LANE = 22;
const HEAD = 12;
const KEY_GAP = 26;
const MIN_COLUMN = 16;
/** Where "show the detail of each step" is remembered. Off unless the reader turns it on. */
const DETAIL_KEY = "codeatlas.stories.detail";
/** Where "the board is folded away" is remembered. */
const FOLD_KEY = "codeatlas.stories.folded";
/** Where the reader's choice between scenes and stepping through is remembered ("scenes" or "stops"). */
const PLAY_KEY = "codeatlas.stories.play";
const LANE_COLORS = ["accent-2", "accent-1", "accent-3", "accent-4", "accent-6", "accent-5"];
/** How strongly the chapter before this one is still drawn on the map: barely, so it does not clutter. */
const TRAIL_OPACITY = 0.15;

type Attrs = Record<string, string | number | null | undefined>;
function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: (SVGElement | string | null | false)[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attrs)) if (value != null) el.setAttribute(name, String(value));
  for (const child of children) if (child) el.append(child);
  return el;
}
/** A tooltip. Atlas text only ever reaches the page as text. */
const tip = (text: string) => svg("title", {}, text);
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const minutes = (seconds: number) => `about ${Math.max(1, Math.round(seconds / 60))} min`;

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
  debug(): { story: Story | null; cursor: number; stops: Stop[]; board: Blueprint | null; part: number; opened: boolean; detail: boolean; scenic: boolean; stage: ReturnType<ReturnType<typeof mountStage>["debug"]> };
  /** Tell stories as scenes, or step through them stop by stop. The open story starts again in the way picked. */
  tell(how: "scenes" | "stops"): void;
  /** For tests, screenshots and tuners: stand at a time in a scene. */
  seekScene(index: number, t: number): void;
  /** For a tuner page: stand on a stop by hand (-1 is the overview), or ride one chapter as Next does. */
  rehearse(how: { go: number } | { ride: number; at?: number }): void;
  /** The map changed under the story (a level folded or opened): frame where the story is again, at the new level. */
  reframe(): void;
}

let mounted: StoryDock | null = null;
/** The dock of the atlas on screen, if any. */
export const storyDock = (): StoryDock | null => mounted;

// One facet per story: the order in which the story first reaches each thing.
// It is what keeps the story's footprint solid while the rest turns to glass,
// and it is on offer under Colour like any other fact.
const facetWorlds = new WeakMap<World, Map<number, Map<string, number>>>();
function storyFacet(index: number): string {
  const name = `story${index + 1}`;
  if (!facets.has(name)) {
    facets.register(name, {
      label: `Story ${index + 1}: order reached`,
      kind: "number",
      meaning: "When this story first gets here. 1 is where it begins.",
      value: (entity, world) => {
        let perWorld = facetWorlds.get(world);
        if (!perWorld) facetWorlds.set(world, (perWorld = new Map()));
        let order = perWorld.get(index);
        if (!order) {
          const story = storiesOf(world)[index];
          perWorld.set(index, (order = story ? reachOrder(world, story) : new Map()));
        }
        return order.get(entity.id) ?? null;
      },
    });
  }
  return name;
}

export function mountStories(root: HTMLElement, api: Api): StoryDock {
  mounted?.destroy();
  const { world, store } = api;
  const stories = storiesOf(world);
  stories.forEach((_, i) => storyFacet(i));
  /** Tours and recipes: walked like stories, listed apart. */
  const guides = guidesOf(world);

  let story: Story | null = null;
  let route: Route = emptyRoute();
  let stops: Stop[] = [];
  let board: Blueprint | null = null;
  /** Index into `stops`. -1 is the overview, before anything has happened. */
  let cursor = -1;
  /** The chapter is open: Next and Back step its key stops one at a time instead of riding them. */
  let opened = false;
  /** Show how each step arrives, what it carries and where the code is. One line per step otherwise. */
  let detail = false;
  try {
    detail = localStorage.getItem(DETAIL_KEY) === "1";
  } catch {
    // No storage: one line per step.
  }
  /** Seconds the chapter just ridden is held while playing, for the countdown line. */
  let held = 0;
  let playing = false;
  let timer = 0;
  /** Stops the story's start while the map uncovers under it (api.uncover), opening the deepest level at once. */
  let uncovering: (() => void) | null = null;
  /** The chapter being ridden through, and which of its key stops the ride is on. */
  let riding: { part: number; key: number } | null = null;
  /** Where Pause stopped a ride, so Play picks the chapter up there; anything done by hand forgets it. */
  let paused: { part: number; key: number; cursor: number } | null = null;
  /** The board is folded away, leaving the title row and the caption. */
  let folded = false;
  try {
    folded = localStorage.getItem(FOLD_KEY) === "1";
  } catch {
    // No storage: the board starts open.
  }
  /**
   * The open story is told as scenes (story/stage.ts), not walked stop by stop. Stories and single flows are, when
   * MOTION.play says so; guides never are.
   */
  let scenic = false;
  /** The dock height the last scene shot was taken for. */
  let shotInset = 0;
  try {
    const saved = localStorage.getItem(PLAY_KEY);
    if (saved === "scenes" || saved === "stops") MOTION.play = saved;
  } catch {
    // No storage: the pick stands.
  }
  let query = "";
  /** Where the reader came from, when they followed an avenue out of a story. */
  const trail: { story: Story; route: Route; cursor: number }[] = [];
  /** What the filter was before a story took it over. */
  let lent: { filter: string; mine: string } | null = null;
  /** Whether the side panel was open before a story closed it. Given back when the story closes. */
  let panelBefore: boolean | null = null;
  /** True while this file is writing view state, so its own writes are not read back as the reader's. */
  let syncing = false;
  /** Why the story came to the stop it is on, and when the marker last came to rest there (ms), for the card over the map. */
  let reason: Reason | null = null;
  let restedAt: number | null = null;
  /** Seconds the why card wants: read at the current pace, plus a moment to look up. */
  const whyHold = (): number => (reason ? (readingSeconds(reason.text) * PACE.why + 0.5) / pace.speed : 0);
  /** At a decision: its ways (worked out once per arrival), the one previewed, and whether playback stopped there to ask. */
  let ways: { key: string; list: Way[] } | null = null;
  let preview: number | null = null;
  let waiting = false;
  /** Playback stopped before a step that does not always happen: the stop, and when it goes there by itself (ms), null once held. */
  let asking: { at: number; end: number; until: number | null } | null = null;
  /** The reader said Go there: no question again before this stop (the rest of a run under the same condition). */
  let granted = -1;
  /** The hop Go there leads to is lit, while the reader hovers it. */
  let askLit = false;
  /** Parts the story opened because it went inside them (MOTION.inside "open"), and the open set before it did. */
  let openedByStory: Set<string> | null = null;

  /** Told after every redraw (story/host.ts). */
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());

  const tab = h("button", { class: "stories-tab surface", title: "Step through what happens: stories, and every single flow", onclick: () => dock.open() });
  const head = h("header", { class: "stories-head" });
  const body = h("div", { class: "stories-body" });
  const foot = h("footer", { class: "stories-foot" });
  // Title and controls, then the chapter being read, then the blueprint it sits on.
  const panel = h("section", { class: "stories surface", "aria-label": "Stories" }, head, foot, body);
  panel.hidden = true;
  // Over the map, under everything else: the spotlight on where it happens now, and the stations of the overview.
  const name = h("div", { class: "story-spot-name" });
  // While the story travels to the next place, why it goes there (story/reason.ts).
  const why = h("div", { class: "story-why" });
  const title = h("div", { class: "story-title-card" });
  const overlay = h("div", { class: "story-overlay", "aria-hidden": "true" }, h("div", { class: "story-spot" }), h("div", { class: "story-ring" }), name, why);
  overlay.append(title);
  overlay.hidden = true;
  root.prepend(overlay);
  // Scenes are drawn over the map by the stage; the dock shows its bar and its card.
  const stage = mountStage(root, api, {
    changed: () => render(),
    // The first Play opens the map to its deepest level, where the story's places are, as a ride's start does.
    starting: () => {
      if (openLevel(world, store.state.open) < levels(world)) write({ open: openToLevel(world, levels(world)) });
    },
  });
  const scenesFor = (s: Story): boolean => MOTION.play === "scenes" && !s.guide && flowsIn(s).length > 0;
  // Where the story asks which way to go: a card over the map (story/fork.ts).
  const fork = h("div", { class: "story-fork surface" });
  fork.hidden = true;
  root.append(tab, panel, fork);
  root.classList.add("has-stories");

  panel.classList.toggle("is-folded", folded);
  function setDetail(on: boolean): void {
    detail = on;
    try {
      localStorage.setItem(DETAIL_KEY, on ? "1" : "0");
    } catch {
      // Not remembered.
    }
    render();
  }
  function setFolded(on: boolean): void {
    folded = on;
    panel.classList.toggle("is-folded", on);
    try {
      localStorage.setItem(FOLD_KEY, on ? "1" : "0");
    } catch {
      // Not remembered.
    }
    render();
  }
  // The scene frames what happens in the part of the screen this dock leaves free.
  // A dock the page has hidden (an embed whose page draws the story, story/host.ts) leaves the whole scene free.
  const report = () => {
    const inset = panel.hidden || !panel.getClientRects().length ? 0 : Math.max(0, root.getBoundingClientRect().bottom - panel.getBoundingClientRect().top);
    root.style.setProperty("--story-dock", `${Math.round(inset)}px`);
    api.inset?.(inset);
    if (scenic && Math.abs(inset - shotInset) > 4) {
      shotInset = inset;
      stage.resized();
    }
  };
  const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => (report(), story && !scenic && !panel.hidden && !folded && renderBoard()));
  watch?.observe(panel);

  const stop = (): Stop | null => stops[cursor] ?? null;
  const partIndex = (): number => (board && cursor >= 0 ? (board.partOf[cursor] ?? -1) : -1);
  const part = (): Part | null => board?.parts[partIndex()] ?? null;
  /** Before anything has happened: the whole route is on show. A lone flow's trigger is its overview. */
  const overview = (): boolean => cursor < 0 || Boolean(story?.lone && cursor === 0);
  const write = (patch: Parameters<typeof store.set>[0]) => {
    syncing = true;
    store.set(patch);
    store.flush();
    syncing = false;
  };
  const colorVar = (p: number) => `var(--${LANE_COLORS[p % LANE_COLORS.length]})`;
  function colorHex(p: number): string {
    const value = getComputedStyle(panel).getPropertyValue(`--${LANE_COLORS[p % LANE_COLORS.length]}`).trim();
    return /^#[0-9a-f]{3,8}$/i.test(value) ? value : "#ffb84d";
  }
  function resequence(): void {
    if (!story) return;
    stops = sequence(story, route, true);
    board = blueprint(world, story, stops);
  }

  // -- moving --------------------------------------------------------------------------

  /** Keep only what the open story touches solid. Give the filter back afterwards. */
  function lend(on: boolean): void {
    const index = story && !story.lone ? stories.indexOf(story) : -1;
    if (on && index >= 0) {
      const name = storyFacet(index);
      const mine = `${name}>=1`;
      if (lent?.mine === mine) return;
      lent = { filter: lent?.filter ?? store.state.filter, mine };
      write({ filter: mine });
    } else if (lent) {
      const patch: Parameters<typeof store.set>[0] = {};
      if (store.state.filter === lent.mine) patch.filter = lent.filter;
      lent = null;
      write(patch);
    }
  }

  /** Make the scene show where the cursor is. The side panel stays shut: the dock says what is happening. */
  function show(): void {
    const at = stop();
    setReason(at && !overview() ? reasonOf(world, at) : null);
    const still = MOTION.pause !== "today";
    if (at?.beat.kind === "flow") {
      write({ flow: { id: at.beat.flow.id, step: at.step }, selection: null, playing: false, panel: false, ...openInside(at) });
    } else if (at?.again) {
      // A later pass of a loop: the loop's first flow, whole, as it is ridden again.
      const first = [...walk(at.beat.kind === "repeat" ? at.beat.beats : [])].find((b) => b.kind === "flow");
      if (still) api.cueStory?.({ hold: true });
      write(first?.kind === "flow" ? { flow: { id: first.flow.id, step: 0 }, selection: null, playing: false, panel: false, ...openInside(null) } : { flow: null, playing: false, selection: null, panel: false, ...openInside(null) });
    } else {
      write({ flow: null, playing: false, selection: null, panel: false, ...openInside(null) });
      if (still) {
        // The camera stays where the story left it, unless the person saying the moment is off the screen.
        const who = at?.beat.kind === "moment" && MOTION.pause === "person" ? (at.beat.at && world.entities.has(at.beat.at) ? at.beat.at : personOf()) : null;
        const frame = api.frame();
        const seen = who && frame ? nearestVisible(world, frame.visible, who) : null;
        const where = seen ? api.screenOf?.(seen) : null;
        if (seen && (!where || where.x < 0 || where.y < 0 || where.x > window.innerWidth || where.y > window.innerHeight * 0.7)) api.frameThings?.([seen]);
      } else if (at?.beat.kind === "moment" && at.beat.at && world.entities.has(at.beat.at)) {
        syncing = true;
        api.reveal(at.beat.at);
        syncing = false;
        write({ panel: false });
      } else if (!at && story) {
        frameStory();
      }
    }
    paintRoutes();
    render();
  }

  /**
   * A step hidden inside a closed part (MOTION.inside "open"): open the parts around it while the story is
   * in there, and close what the story opened once it has left. Returns the view patch, or nothing.
   */
  function openInside(at: Stop | null): { open?: Set<string> } {
    const place = at && MOTION.inside === "open" ? placeOf(at) : null;
    const want = new Set<string>();
    if (place && world.entities.has(place)) {
      const frame = api.frame();
      const seen = frame ? nearestVisible(world, frame.visible, place) : place;
      // Open from the closed part it shows on down to the step's own container; keep what is open already.
      const chain = [...world.ancestors(place)].reverse();
      const from = seen ? chain.indexOf(seen) : -1;
      if (seen && seen !== place && from >= 0) for (const id of chain.slice(from)) want.add(id);
      for (const id of openedByStory ?? []) if (chain.includes(id)) want.add(id);
    }
    const base = new Set(store.state.open);
    for (const id of openedByStory ?? []) if (!want.has(id)) base.delete(id);
    const added = [...want].filter((id) => !base.has(id) || openedByStory?.has(id));
    const next = new Set([...base, ...added]);
    openedByStory = added.length ? new Set(added) : null;
    const same = next.size === store.state.open.size && [...next].every((id) => store.state.open.has(id));
    return same ? {} : { open: next };
  }

  /** Where a run of stops happens, as drawn now: each place once, in order. */
  function placesOf(from: number, to: number, list: Stop[] = stops): string[] {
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

  /** The overview: every place the story goes, framed together. */
  function frameStory(): void {
    const frame = api.frame();
    if (!frame || !story) return;
    const ids = placesOf(0, stops.length - 1);
    if (!ids.length) return;
    if (MOTION.overview !== "today" && api.frameFill) api.frameFill(ids);
    else api.frameThings?.(ids);
  }

  /** Stop riding and playing: anything done by hand does this, so a story never runs away from someone. */
  function halt(): void {
    window.clearTimeout(timer);
    uncovering?.();
    uncovering = null;
    riding = null;
    paused = null;
    playing = false;
    waiting = false;
    asking = null;
    askLit = false;
    granted = -1;
    preview = null;
  }

  /** Stand on one stop, by hand. */
  function go(index: number): void {
    halt();
    cursor = Math.max(-1, Math.min(stops.length - 1, index));
    show();
  }

  /**
   * Ride a chapter: land on each of its key stops in turn, each held until the
   * marker has arrived and been seen. Playing carries on into the next chapter
   * once this one has been read.
   */
  function ride(p: number): void {
    window.clearTimeout(timer);
    if (!board || !story) return;
    if (p < 0) return go(story.lone ? 0 : -1);
    if (p >= board.parts.length) {
      playing = false;
      riding = null;
      render();
      return;
    }
    riding = { part: p, key: 0 };
    cursor = board.parts[p]!.keys[0]!;
    beginChapter(p);
    show();
    scheduleRide();
  }

  /** A chapter begins: tell the scene where it goes, mark it, and draw its route in if the knobs ask. */
  function beginChapter(p: number): void {
    if (!board) return;
    const part = board.parts[p]!;
    const trace = MOTION.chapter === "trace" || MOTION.chapter === "both";
    const delay = trace && part.kind !== "moment" && part.kind !== "choice" ? PACE.trace / pace.speed : 0;
    // At a decision, frame where each way goes first too, so the card's routes are on screen.
    const places = part.kind === "choice" ? [...new Set([...placesOf(part.from, part.to), ...waysHere().flatMap((w) => (w.first < 0 ? [] : placesOf(w.first, w.firstEnd, w.stops)))])] : placesOf(part.from, part.to);
    api.cueStory?.({ chapter: true, places, delay });
    if (MOTION.chapter === "title" || MOTION.chapter === "both") showTitle(p);
  }

  /**
   * The chapter's name over the map for a moment. Not where the page around an embed tells the story
   * (`stories=page`, story/host.ts): its own bar already names the chapter, and the card said it a second time.
   */
  let titleTimer = 0;
  function showTitle(p: number): void {
    if (!board || document.documentElement.classList.contains("stories-on-page")) return;
    clear(title);
    add(title, h("span", { class: "muted" }, `Chapter ${p + 1} of ${board.parts.length}`), h("strong", {}, board.parts[p]!.label));
    title.style.setProperty("--chapter", colorVar(p));
    title.classList.remove("is-on");
    void title.offsetWidth;
    title.classList.add("is-on");
    window.clearTimeout(titleTimer);
    titleTimer = window.setTimeout(() => title.classList.remove("is-on"), (PACE.title / pace.speed) * 1000);
  }

  /** The key stops a ride lands on: with MOTION.inside "fold", stops on the same closed part as the one before are one stop. */
  function rideKeys(p: Part): number[] {
    return foldKeys(p.keys, stops);
  }
  /** `keys` of the stops `list` as a ride lands on them, with the map as it is drawn now. */
  function foldKeys(keys: number[], list: Stop[]): number[] {
    if (MOTION.inside !== "fold") return keys;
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
  /** How many stops a ride passes over after this one, on the same closed part (MOTION.inside "fold"). */
  function foldedAfter(k: number): string[] {
    if (MOTION.inside !== "fold" || !board) return [];
    const p = board.parts[partIndex()];
    if (!p) return [];
    const keys = rideKeys(p);
    const i = keys.indexOf(k);
    if (i < 0) return [];
    const end = keys[i + 1] ?? Infinity;
    return p.keys.filter((x) => x > k && x < end).map((x) => {
      const place = placeOf(stops[x]!);
      return (place && world.entities.get(place)?.raw.name) || "";
    });
  }

  /** How long stops take at speed 1 with the knobs as they are, for the minutes a story card shows (measured on the shopper story). */
  function stopTimes(): StopTimes {
    if (MOTION.beat === "today") return BY_WIRE;
    const read = MOTION.beat === "even" ? PACE.read : 3;
    // A chapter's last stop is held for `end`: counted once per chapter, on its first stop.
    const end = MOTION.beat === "even" ? PACE.end : read;
    return { single: end + 0.6, first: end + 0.4, hop: PACE.travel + read + 0.05 };
  }
  /** Seconds a story plays at speed 1, counting the stops a ride lands on (folded ones are not stops of their own). */
  function storySeconds(b: Blueprint, list: Stop[]): number {
    const ridden = MOTION.inside === "fold" ? { ...b, parts: b.parts.map((p) => ({ ...p, keys: foldKeys(p.keys, list) })) } : b;
    return playSeconds(ridden, stopTimes());
  }

  /** Seconds to read a stop once the marker has arrived (MOTION.beat). `last` is the chapter's last key stop. */
  function readFor(at: Stop | null, last: boolean): number {
    if (MOTION.beat === "even") return (last ? PACE.end : PACE.read) / pace.speed;
    if (MOTION.beat === "words") {
      const words = at ? sentenceOf(at).split(/\s+/).filter(Boolean).length : 8;
      return Math.min(6, Math.max(2, 1.2 + words * 0.28)) / pace.speed;
    }
    return last ? pace.read() : 0.9 / pace.speed;
  }

  function scheduleRide(): void {
    window.clearTimeout(timer);
    if (!riding || !board) return;
    const p = board.parts[riding.part]!;
    const keys = rideKeys(p);
    const arrival = api.arrival?.() ?? 0;
    if (riding.key < keys.length - 1) {
      const wait = Math.max(1.1 / pace.speed, arrival + readFor(stop(), false), whyHold());
      timer = window.setTimeout(() => {
        if (!riding) return;
        // A step on the way there does not always happen: stop and ask before travelling.
        const at = conditionAhead(stops, Math.max(cursor, granted), keys[riding.key + 1]!);
        if (at >= 0) return ask(at);
        land(riding.key + 1);
      }, wait * 1000);
      return;
    }
    if (!playing) {
      // The ride stopped on the chapter's last stop (at once, for a one-stop chapter picked while paused): Play holds
      // it as it would have and goes on from there, rather than past a chapter that was never read.
      paused = { ...riding, cursor };
      riding = null;
      return;
    }
    // At a decision playback stops and the card over the map asks which way (story/fork.ts); Play goes on down the way taken.
    if (p.kind === "choice") {
      playing = false;
      riding = null;
      waiting = true;
      render();
      return;
    }
    const slow = 1;
    held = Math.max(MOTION.beat === "today" ? Math.max(p.keys.length === 1 ? pace.hold() * slow : pace.read() * slow, arrival + pace.read() * slow) : arrival + readFor(stop(), true) * slow, whyHold());
    const next = riding.part + 1;
    timer = window.setTimeout(() => ride(next), held * 1000);
    renderFoot();
    notify();
  }

  /** Ride on to the chapter's key stop `key` (an index into its ride keys), or past its end. */
  function land(key: number): void {
    if (!riding || !board) return;
    const keys = rideKeys(board.parts[riding.part]!);
    if (key >= keys.length) {
      if (playing) return ride(riding.part + 1);
      riding = null;
      render();
      return;
    }
    riding.key = key;
    cursor = keys[key]!;
    show();
    scheduleRide();
  }

  /** Stop before the step at `at`, which does not always happen, and ask on the map. Goes there by itself unless the reader picks. */
  function ask(at: number): void {
    window.clearTimeout(timer);
    const seconds = PACE.ask / pace.speed;
    asking = { at, end: conditionRun(stops, at), until: performance.now() + seconds * 1000 };
    timer = window.setTimeout(goThere, seconds * 1000);
    render();
  }
  function goThere(): void {
    if (!asking || !riding || !board) return;
    const at = asking.at;
    granted = asking.end;
    asking = null;
    askLit = false;
    const keys = rideKeys(board.parts[riding.part]!);
    land(keys.findIndex((k) => k >= at));
  }
  /** Skip the step, and the steps after it under the same condition: ride on to the key stop after them. */
  function skipIt(): void {
    if (!asking || !riding || !board) return;
    const at = asking.end;
    asking = null;
    askLit = false;
    const keys = rideKeys(board.parts[riding.part]!);
    const after = keys.findIndex((k) => k > at);
    land(after < 0 ? keys.length : after);
  }
  function holdAsk(): void {
    if (!asking || asking.until == null) return;
    window.clearTimeout(timer);
    asking.until = null;
    // Said in place: the card is under the reader's pointer or focus.
    const count = fork.querySelector(".story-ask-count");
    if (count) {
      count.textContent = "Waiting for you";
      count.classList.add("is-held");
    }
  }

  /** The ways out of the decision the reader stands on, worked out once per arrival. */
  function waysHere(): Way[] {
    const at = stop();
    if (!story || !at || at.beat.kind !== "choice") return [];
    const key = `${story.id}|${at.beat.path}|${cursor}|${[...route.choices].join(";")}|${[...route.passes].join(";")}`;
    if (ways?.key !== key) ways = { key, list: waysOf(world, story, route, at.beat) };
    return ways.list;
  }
  const wayColour = (i: number) => colorVar(partIndex() + 1 + i);
  const wayHex = (i: number) => colorHex(partIndex() + 1 + i);
  function setPreview(index: number | null): void {
    if (preview === index) return;
    preview = index;
    paintRoutes();
    renderFork();
  }

  /** The card over the map: the ways out of a decision, or a step that does not always happen. */
  function renderFork(): void {
    const at = stop();
    if (story && !panel.hidden && asking) {
      const target = stops[asking.at];
      const reasonThere = target ? reasonOf(world, target) : null;
      fork.hidden = false;
      drawAsk(
        fork,
        { to: reasonThere?.to ?? "the next step", why: reasonThere?.written ? reasonThere.text : null, when: conditionOf(target) ?? "", seconds: asking.until == null ? null : Math.max(0, (asking.until - performance.now()) / 1000), share: asking.until == null ? 0 : Math.min(1, Math.max(0, (asking.until - performance.now()) / 1000 / (PACE.ask / pace.speed))), colour: colorVar(partIndex()) },
        {
          go: () => goThere(),
          skip: () => skipIt(),
          hold: () => holdAsk(),
          preview: (on) => {
            askLit = on;
            paintRoutes();
          },
        },
      );
      return;
    }
    if (!story || panel.hidden || overview() || at?.beat.kind !== "choice") {
      fork.hidden = true;
      return;
    }
    const beat = at.beat;
    fork.hidden = false;
    drawFork(fork, { ways: waysHere(), taken: branchOf(beat, route), preview, waiting, colour: wayColour }, { preview: setPreview, take: (i) => choose(beat, i) });
  }

  /**
   * Next and Back go one stop at a time in an open chapter, and always in a lone
   * flow: a flow by itself is one chapter, so there each step is its own stop.
   */
  const stepping = (): boolean => opened || Boolean(story?.lone);
  const stepStops = (): number[] => (story?.lone ? stops.map((_, i) => i).filter((i) => i > 0) : (board?.parts.flatMap((p) => p.keys) ?? []));

  /** Next: the next chapter, ridden. In an open chapter, the next key stop. */
  function next(): void {
    if (!board) return;
    halt();
    if (stepping() && cursor >= 0) {
      const key = stepStops().find((k) => k > cursor);
      if (key != null) go(key);
      return;
    }
    ride(overview() ? 0 : partIndex() + 1);
  }
  /** Back: the chapter before, where it ended. In an open chapter, the key stop before. */
  function prev(): void {
    if (!board || !story) return;
    halt();
    if (overview()) return;
    if (stepping()) {
      const key = stepStops().filter((k) => k < cursor).pop();
      return go(key ?? (story.lone ? 0 : -1));
    }
    const p = partIndex();
    if (p <= 0) return go(story.lone ? 0 : -1);
    go(board.parts[p - 1]!.keys.at(-1)!);
  }

  /**
   * Play or pause. Playing picks up a chapter where Pause stopped it, carries on a chapter being ridden (one picked
   * while paused), and otherwise rides on from the chapter after this one, or from the first.
   */
  function togglePlay(): void {
    if (playing) {
      const at = riding ? { ...riding, cursor } : null;
      halt();
      paused = at;
      render();
      return;
    }
    if (!board || !story) return;
    if (riding) {
      // A chapter picked while paused is still being ridden: play on from where it is.
      playing = true;
      paused = null;
      render();
      return;
    }
    const at = paused;
    if (at && at.cursor === cursor && board.parts[at.part]) {
      paused = null;
      playing = true;
      riding = { part: at.part, key: at.key };
      show();
      scheduleRide();
      return;
    }
    playing = true;
    if (overview() && board.parts.length && !story.lone) return uncover();
    ride(overview() ? 0 : partIndex() + 1);
  }

  /**
   * Play from the overview: the map folds to its repositories and opens a level at a time to the deepest while the
   * camera flies in to the first chapter (PACE.uncover), then the first chapter is ridden. A map already open to its
   * deepest level, or a pace of 0, goes straight to the first chapter. Pause, or anything done by hand, stops it
   * with the map fully open.
   */
  function uncover(): void {
    const first = board?.parts[0];
    const seconds = PACE.uncover / pace.speed;
    if (!first || !api.uncover || seconds <= 0 || openLevel(world, store.state.open) >= levels(world)) return ride(0);
    // The camera dives toward where the story begins, so each level opens closer in; the chapter's own wide shot follows.
    const begins = first.keys[0] ?? first.from;
    uncovering = api.uncover(seconds, () => placesOf(begins, begins), () => {
      uncovering = null;
      if (playing) ride(0);
    });
    render();
  }

  /** The map changed under the story: frame the stop it is on (the whole route on the overview), as drawn now. */
  function reframe(): void {
    if (!story) return;
    if (overview()) return frameStory();
    const ids = placesOf(cursor, cursor);
    if (ids.length) api.frameThings?.(ids);
  }
  function setOpened(on: boolean): void {
    opened = on;
    if (on) halt();
    render();
  }

  /** `stepped` opens it stop by stop whatever the knob says: a flow started or stepped from elsewhere is at a step. */
  function openStory(next: Story, at = -1, keepTrail = false, stepped = false): void {
    if (!keepTrail) trail.length = 0;
    halt();
    lend(false);
    story = next;
    route = emptyRoute();
    opened = false;
    resequence();
    panel.hidden = false;
    tab.hidden = true;
    root.classList.add("stories-open");
    if (panelBefore == null) panelBefore = store.state.panel;
    lend(true);
    startOverlay();
    scenic = !stepped && scenesFor(next);
    if (scenic) {
      cursor = -1;
      setReason(null);
      write({ flow: null, selection: null, playing: false, panel: false });
      api.storyRoutes?.([]);
      stage.open(next, route, personOf());
      return render();
    }
    stage.close();
    // A lone flow's overview is its trigger, where the scene lights the whole route.
    go(story.lone && at < 0 ? 0 : at);
  }

  /** Go to a beat (and a step of it), taking whatever branches lead there. */
  function goTo(path: string, step = 0): void {
    if (!story) return;
    if (routeTo(story, path, route)) resequence();
    // Prefer the pass the reader is already on, when the beat is inside a loop.
    const here = stop();
    const from = here?.beat.path === path ? cursor - here.step : cursor;
    const index = findStop(stops, path, step, from);
    if (index >= 0) go(index);
  }

  /** Follow a flow from wherever the reader is: within this story if it is here, else out and (later) back. */
  function follow(flowId: string, step = 0): void {
    const inStory = story && [...walk(story.beats)].find((b) => b.kind === "flow" && b.flow.id === flowId);
    if (inStory && !scenic) return goTo(inStory.path, step);
    const flow = world.flows.find((f) => f.id === flowId);
    if (!flow) return;
    if (story) trail.push({ story, route, cursor });
    // Started from the map, the bar or a link, it is at a step: walked stop by stop, so the step can be shared and restored.
    openStory(loneStory(flow), step, true, true);
  }

  function back(): void {
    const prior = trail.pop();
    if (!prior) return;
    openStory(prior.story, -1, true);
    route = prior.route;
    resequence();
    go(prior.cursor);
  }

  function choose(beat: Beat, index: number): void {
    if (!story || beat.kind !== "choice") return;
    // Picked where playback stopped to ask: it plays on down the way picked.
    const resume = playing || waiting;
    halt();
    playing = resume;
    route.choices.set(beat.path, index);
    resequence();
    // Stand on the decision nearest behind the reader, then ride the avenue just picked.
    let at = -1;
    for (let i = Math.min(cursor, stops.length - 1); i >= 0 && at < 0; i--) if (stops[i]!.beat.path === beat.path) at = i;
    if (at < 0) at = findStop(stops, beat.path, 0);
    cursor = at;
    ride(partIndex() + 1);
  }

  function setPasses(beat: Beat, passes: number): void {
    if (!story || beat.kind !== "repeat") return;
    const here = stop();
    route.passes.set(beat.path, Math.max(1, Math.min(MAX_PASSES, passes)));
    resequence();
    cursor = here ? Math.max(-1, findStop(stops, here.beat.path, here.step, 0)) : -1;
    halt();
    show();
  }

  // -- the reader started, stepped or stopped a flow somewhere else ----------------------

  const unsubscribe = store.subscribe((state, changed) => {
    if (syncing || !changed.has("flow")) return;
    if (scenic && !state.flow) return;
    const here = stop();
    if (!state.flow) {
      if (here?.beat.kind === "flow") {
        halt();
        cursor = -1;
        paintRoutes();
        render();
      }
      return;
    }
    if (here?.beat.kind === "flow" && here.beat.flow.id === state.flow.id) {
      const index = findStop(stops, here.beat.path, state.flow.step, cursor - here.step);
      if (index >= 0) cursor = index;
      halt(); // stepped from somewhere else (the bar, the scene): that is by hand too
      paintRoutes();
      render();
    } else {
      follow(state.flow.id, state.flow.step);
    }
  });

  const onKey = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (!story || panel.hidden || /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) || event.metaKey || event.ctrlKey || event.altKey) return;
    if (scenic) {
      if (event.key === "ArrowRight") stage.next();
      else if (event.key === "ArrowLeft") stage.prev();
      else return;
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (event.key === "ArrowRight") next();
    else if (event.key === "ArrowLeft") prev();
    else if (event.key === "ArrowDown") setOpened(true);
    else if (event.key === "ArrowUp") setOpened(false);
    else if (event.key === "d" || event.key === "D") setDetail(!detail);
    else return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  window.addEventListener("keydown", onKey, true);
  // Space plays and pauses on a tap, so Space held while scrolling can slide the board (see spaceTap).
  const dropSpace = onSpaceTap({ active: () => !!story && !panel.hidden, run: () => (scenic ? stage.toggle() : togglePlay()) });
  // Esc closes the dock, story and all, the way its tab opened it (escape.ts: after menus and trays).
  const dropEscape = onEscape({ name: "stories", layer: "dock", el: panel, isOpen: () => !panel.hidden, close: () => dock.close() });

  // -- the map: routes, spotlight, stations ------------------------------------------------

  /** The links a run of stops travels, as the scene draws them now. */
  function linksOf(from: number, to: number, list: Stop[] = stops): { key: string; reversed: boolean }[] {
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

  /**
   * The route on the map: the chapter being read, as far as it has come, in its
   * colour; the chapter before it barely there. On the overview, every chapter.
   */
  function paintRoutes(): void {
    if (!api.storyRoutes) return;
    if (!story || !board || panel.hidden || scenic) return api.storyRoutes([]);
    if (overview()) {
      // Drawn in chapter by chapter when the knobs ask (MOTION.overview "draw"), once per opening.
      const draw = MOTION.overview === "draw";
      const per = Math.min(PACE.overview, 5 / Math.max(1, board.parts.length)) / pace.speed;
      api.storyRoutes(board.parts.map((p, i) => ({ id: draw ? `overview:${story!.id}:${i}` : undefined, links: linksOf(p.from, p.to), color: colorHex(i), opacity: 0.55, reveal: draw ? { seconds: per, after: 0.5 + i * per } : undefined })));
      return;
    }
    const p = partIndex();
    const now = board.parts[p]!;
    const before = board.parts[p - 1];
    const trace = MOTION.chapter === "trace" || MOTION.chapter === "both";
    // Where the chapter is going: dashed, ahead of the story (MOTION.route "ahead", or while a chapter's route is traced).
    const ahead = MOTION.route === "ahead" || trace ? linksOf(cursor + 1, now.to).filter((l) => !linksOf(now.from, cursor).some((d) => d.key === l.key)) : [];
    // At a decision, every way out is drawn faintly, the one previewed brightly.
    const out = now.kind === "choice" ? waysHere().flatMap((w, i) => (w.first < 0 ? [] : [{ id: `way:${story!.id}:${p}:${i}`, links: linksOf(w.first, w.last, w.stops), color: wayHex(i), opacity: preview == null ? 0.4 : preview === i ? 0.95 : 0.1, dashed: preview !== i }])) : [];
    // Before a step that does not always happen, hovering Go there lights the hop.
    const hop = asking && askLit ? [{ links: linksOf(cursor + 1, asking.at), color: colorHex(p), opacity: 0.95, dashed: true }] : [];
    api.storyRoutes([
      ...out,
      ...hop,
      ...(before ? [{ links: linksOf(before.from, before.to), color: colorHex(p - 1), opacity: TRAIL_OPACITY }] : []),
      ...(ahead.length ? [{ id: `ahead:${story.id}:${p}`, links: ahead, color: colorHex(p), opacity: MOTION.route === "ahead" ? 0.6 : 0.4, dashed: true, reveal: trace ? { seconds: PACE.trace / pace.speed } : undefined }] : []),
      { id: `now:${story.id}:${p}`, links: linksOf(now.from, cursor), color: colorHex(p), opacity: 0.95, reveal: trace && cursor === now.keys[0] ? { seconds: PACE.trace / pace.speed } : undefined },
    ]);
  }

  /** Numbered stations on the overview: where each chapter starts, one pin per place. */
  let stations: { el: HTMLElement; id: string }[] = [];
  function placeStations(): void {
    for (const s of stations) s.el.remove();
    stations = [];
    const frame = api.frame();
    if (!frame || !board || !story || !overview()) return;
    const byPlace = new Map<string, number[]>();
    board.parts.forEach((p, i) => {
      const place = placeOf(stops[p.keys[0]!]!);
      const seen = place ? nearestVisible(world, frame.visible, place) : null;
      if (seen) byPlace.set(seen, [...(byPlace.get(seen) ?? []), i]);
    });
    for (const [id, parts] of byPlace) {
      const el = h(
        "button",
        {
          class: `story-station${MOTION.overview === "today" ? "" : " is-raised"}`,
          title: parts.map((i) => `${i + 1}. ${board!.parts[i]!.label}`).join("\n"),
          style: `--chapter:${colorVar(parts[0]!)}`,
          onclick: () => {
            halt();
            ride(parts[0]!);
          },
        },
        parts.slice(0, 3).map((i) => String(i + 1)).join(" · ") + (parts.length > 3 ? " …" : ""),
      );
      overlay.append(el);
      stations.push({ el, id });
    }
  }

  let raf = 0;
  let lastFrame: unknown = null;
  /** The spotlight's size where it last rested: a steady spotlight keeps it while it travels. */
  let lastSpotR = 32;
  /** The person who lives through the open story, if the map draws them. */
  function personOf(): string | null {
    if (!story) return null;
    for (const person of peopleOf(world).values()) if (person.stories.some((s) => s.id === story!.id)) return person.id;
    return null;
  }
  /** Keep what is drawn over the map where the map is, every frame while a story is open. */
  function paintOverlay(): void {
    raf = requestAnimationFrame(paintOverlay);
    const frame = api.frame();
    if (frame !== lastFrame) {
      lastFrame = frame;
      paintRoutes();
    }
    // Scenes draw themselves over the map (story/stage.ts): no spotlight, name card or stations.
    overlay.hidden = !story || panel.hidden || scenic;
    if (overlay.hidden) return;
    for (const s of stations) {
      const at = api.screenOf?.(s.id);
      s.el.hidden = !at;
      if (at) s.el.style.transform = `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px)`;
    }
    const here = stop();
    const place = here && !overview() ? placeOf(here) : null;
    // A moment said by the person (MOTION.pause "person"): the spotlight is on them, or on the moment's own place.
    const speaker = here?.beat.kind === "moment" && MOTION.pause === "person" ? (here.beat.at && world.entities.has(here.beat.at) ? here.beat.at : personOf()) : null;
    const target = speaker ? (frame ? nearestVisible(world, frame.visible, speaker) : speaker) : (frame?.marker?.at ?? (place && frame ? nearestVisible(world, frame.visible, place) : null));
    const resting = (api.arrival?.() ?? 0) < 0.05;
    let spot = target && (resting || speaker) ? api.screenOf?.(target) : null;
    // A steady spotlight (MOTION.spot "steady") rides with the marker between places, at the size it had.
    if (!spot && MOTION.spot === "steady" && target && !resting) {
      const m = api.markerScreen?.();
      if (m) spot = { ...m, r: lastSpotR };
    }
    if (spot && resting) lastSpotR = spot.r;
    // With the spotlight off (MOTION.spot "off") the name card still shows where the story rests; only the ring and the dimming go.
    overlay.classList.toggle("is-lit", Boolean(spot));
    overlay.classList.toggle("no-spot", MOTION.spot === "off");
    overlay.classList.toggle("no-dim", MOTION.spot === "ring");
    overlay.classList.toggle("no-card", MOTION.names === "pin");
    overlay.classList.toggle("is-travelling", !resting && !speaker);
    // The why shows while the marker travels, and stays long enough to read once it has arrived.
    if (!resting) restedAt = null;
    else if (restedAt == null) restedAt = performance.now();
    const reading = restedAt == null || performance.now() - restedAt < whyHold() * 1000;
    why.classList.toggle("is-on", Boolean(reason) && reading);
    if (spot) {
      overlay.style.setProperty("--x", `${Math.round(spot.x)}px`);
      overlay.style.setProperty("--y", `${Math.round(spot.y)}px`);
      overlay.style.setProperty("--r", `${Math.round(Math.min(64, Math.max(18, spot.r)))}px`);
      placeName(spot.x, spot.y, Math.min(64, Math.max(18, spot.r)));
    }
  }
  /**
   * Where the name card goes (EMBED.name). `today` leaves it to the style sheet: right of the ring. `flip` puts it
   * right of the ring when it fits, else left, else under, always inside the frame. `top` and `off` are the style sheet's.
   */
  function placeName(x: number, y: number, r: number): void {
    if (EMBED.name !== "flip") {
      name.style.left = name.style.top = "";
      return;
    }
    const w = name.offsetWidth;
    const h = name.offsetHeight;
    const gap = r * 1.3 + 8;
    const edge = 8;
    const width = overlay.clientWidth || innerWidth;
    const height = overlay.clientHeight || innerHeight;
    let left = x + gap;
    let top = y - 14;
    if (left + w > width - edge) {
      left = x - gap - w;
      if (left < edge) {
        left = x - w / 2;
        top = y + gap;
        if (top + h > height - edge) top = y - gap - h;
      }
    }
    name.style.left = `${Math.round(Math.max(edge, Math.min(width - w - edge, left)))}px`;
    name.style.top = `${Math.round(Math.max(edge, Math.min(height - h - edge, top)))}px`;
  }
  function startOverlay(): void {
    if (!raf && typeof requestAnimationFrame !== "undefined") raf = requestAnimationFrame(paintOverlay);
  }
  function stopOverlay(): void {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    overlay.hidden = true;
    for (const s of stations) s.el.remove();
    stations = [];
    api.storyRoutes?.([]);
  }

  // -- drawing -------------------------------------------------------------------------

  function render(): void {
    // The page around an embed may fold its corner controls away while a story plays (ui/embedLook.ts).
    root.classList.toggle("story-playing", playing);
    const counts = `${stories.length ? `${stories.length} ${stories.length === 1 ? "story" : "stories"} · ` : ""}${world.flows.length} flows`;
    tab.textContent = `▸ Stories · ${counts}`;
    tab.hidden = !panel.hidden || world.flows.length === 0;
    if (panel.hidden) {
      fork.hidden = true;
      return notify();
    }
    panel.classList.toggle("is-opened", opened);
    panel.classList.toggle("is-scenic", scenic && Boolean(story));
    if (story && scenic) {
      root.classList.toggle("story-playing", stage.reading()?.playing ?? false);
      renderScenicHead();
      clear(body);
      stage.drawBar(body);
      clear(foot);
      foot.hidden = false;
      stage.drawCard(foot);
      clear(name);
      for (const s of stations) s.el.remove();
      stations = [];
      fork.hidden = true;
      return notify();
    }
    renderHead();
    clear(body);
    if (story) renderBoard();
    else renderPicker();
    renderFoot();
    renderSpotName();
    placeStations();
    renderFork();
    notify();
  }

  function renderHead(): void {
    clear(head);
    const flows = story ? flowsIn(story) : [];
    const homes = story ? new Set(flows.flatMap((f) => f.steps.map((s) => homeOf(world, s.at))).filter(Boolean)) : new Set();
    const parts = board?.parts.length ?? 0;
    const p = partIndex();
    const atEnd = !board || (!overview() && p >= parts - 1 && (!stepping() || cursor >= (board.parts[p]?.keys.at(-1) ?? 0)));
    add(
      head,
      h("button", { class: "ghost", title: "All stories and flows", "aria-label": "All stories and flows", onclick: () => closeStory() }, "☰"),
      trail.length > 0 && h("button", { class: "chip crumb", title: "Back to where you left this story", onclick: back }, `← ${clip(trail[trail.length - 1]!.story.name, 28)}`),
      h("strong", { class: "stories-title", title: story?.summary ?? undefined }, story ? story.name : "Stories"),
      story?.actor && h("span", { class: "chip", title: "Who lives through this" }, story.actor),
      story?.guide && h("span", { class: "chip", title: story.guide === "recipe" ? "The steps of a common job" : "A walk through the code" }, story.guide === "recipe" ? "Recipe" : "Tour"),
      story && homes.size > 1 && h("span", { class: "chip", title: "Codebases this passes through" }, `${homes.size} codebases`),
      h("span", { class: "spacer" }),
      story && h("span", { class: "stories-progress", title: "Which chapter you are on" }, overview() ? `${parts} chapters` : `Chapter ${p + 1} / ${parts}`),
      story &&
        h(
          "button",
          {
            class: "ghost speed",
            title: `Playback speed. Now ${pace.speed}×. Click to change.`,
            "aria-label": "Playback speed",
            onclick: () => {
              pace.speed = SPEEDS[(SPEEDS.indexOf(pace.speed as (typeof SPEEDS)[number]) + 1) % SPEEDS.length]!;
              scheduleRide();
              render();
            },
          },
          `${pace.speed}×`,
        ),
      story &&
        !story.guide &&
        h("button", { class: "ghost tell", title: "Tell this as a few animated scenes instead of stop by stop", onclick: () => dock.tell("scenes") }, "Scenes"),
      story &&
        h(
          "button",
          { class: "ghost detail", title: "Show how each step arrives, what it carries and where the code is (D). One line otherwise.", "aria-pressed": String(detail), onclick: () => setDetail(!detail) },
          "Detail",
        ),
      story &&
        !story.lone &&
        h(
          "button",
          {
            class: "ghost open-chapter",
            title: opened ? "Close the chapter: Next rides a whole chapter again (Up)" : "Open the chapter: Next and Back step one stop at a time (Down)",
            "aria-pressed": String(opened),
            disabled: overview(),
            onclick: () => setOpened(!opened),
          },
          opened ? "Stops" : "Chapters",
        ),
      story && h("button", { class: "ghost", title: "Back to the whole route", "aria-label": "Back to the whole route", disabled: overview(), onclick: () => go(story!.lone ? 0 : -1) }, "⏮"),
      story && h("button", { class: "ghost step", title: stepping() ? "One stop back (Left arrow)" : "The chapter before (Left arrow)", "aria-label": "Previous", disabled: overview(), onclick: prev }, "‹"),
      story &&
        !overview() &&
        h(
          "button",
          { class: "play", title: part()?.kind === "choice" ? "Play on down the avenue picked (Space)" : "Play chapter after chapter (Space)", "aria-pressed": String(playing), disabled: !playing && atEnd, onclick: togglePlay },
          playing ? "⏸ Pause" : overview() ? "▶ Start" : "▶ Play",
        ),
      story && h("button", { class: "ghost step", title: stepping() ? "One stop on (Right arrow)" : "The next chapter (Right arrow)", "aria-label": "Next", disabled: atEnd, onclick: next }, "›"),
      story &&
        h(
          "button",
          { class: "ghost", title: folded ? "Show the blueprint" : "Fold the blueprint away, keep the caption, so the map has room", "aria-label": folded ? "Show the board" : "Fold the board away", "aria-pressed": String(folded), onclick: () => setFolded(!folded) },
          folded ? "▴" : "▾",
        ),
      h("button", { class: "ghost", title: "Close", "aria-label": "Close", onclick: () => dock.close() }, "×"),
    );
  }

  /** The title row of a story told as scenes: the same places as a walked story's, driving the stage. */
  function renderScenicHead(): void {
    clear(head);
    if (!story) return;
    const reading = stage.reading();
    const count = reading?.scenes.length ?? 0;
    const at = reading?.scene ?? -1;
    add(
      head,
      h("button", { class: "ghost", title: "All stories and flows", "aria-label": "All stories and flows", onclick: () => closeStory() }, "☰"),
      trail.length > 0 && h("button", { class: "chip crumb", title: "Back to where you left this story", onclick: back }, `← ${clip(trail[trail.length - 1]!.story.name, 28)}`),
      h("strong", { class: "stories-title", title: story.summary ?? undefined }, story.name),
      story.actor && h("span", { class: "chip", title: "Who lives through this" }, story.actor),
      h("span", { class: "spacer" }),
      h("span", { class: "stories-progress", title: "Which scene you are on" }, at < 0 ? `${count} ${count === 1 ? "scene" : "scenes"}` : `Scene ${at + 1} / ${count}`),
      h(
        "button",
        {
          class: "ghost speed",
          title: `Playback speed. Now ${pace.speed}×. Click to change.`,
          "aria-label": "Playback speed",
          onclick: () => {
            pace.speed = SPEEDS[(SPEEDS.indexOf(pace.speed as (typeof SPEEDS)[number]) + 1) % SPEEDS.length]!;
            render();
          },
        },
        `${pace.speed}×`,
      ),
      h("button", { class: "ghost tell", title: "Step through every stop of every flow instead, one at a time", onclick: () => dock.tell("stops") }, "Step through"),
      h("button", { class: "ghost", title: "Back to before the first scene", "aria-label": "Back to the start", disabled: at < 0, onclick: () => stage.go(-1) }, "⏮"),
      h("button", { class: "ghost step", title: "This scene again, or the scene before (Left arrow)", "aria-label": "Previous", disabled: at < 0, onclick: () => stage.prev() }, "‹"),
      at >= 0 && h("button", { class: "play", title: "Play or pause this scene (Space)", "aria-pressed": String(reading?.playing ?? false), onclick: () => stage.toggle() }, reading?.playing ? "⏸ Pause" : reading?.ended ? "↻ Replay" : "▶ Play"),
      h("button", { class: `ghost step${reading?.ended && at < count - 1 ? " is-waiting" : ""}`, title: "The next scene (Right arrow)", "aria-label": "Next", disabled: at >= count - 1, onclick: () => stage.next() }, "›"),
      h("button", { class: "ghost", title: folded ? "Show the scenes" : "Fold the scenes away, keep the sentence, so the map has room", "aria-label": folded ? "Show the scenes" : "Fold the scenes away", "aria-pressed": String(folded), onclick: () => setFolded(!folded) }, folded ? "▴" : "▾"),
      h("button", { class: "ghost", title: "Close", "aria-label": "Close", onclick: () => dock.close() }, "×"),
    );
  }

  /** Chapters and minutes for a story card, worked out once. */
  const shapes = new Map<string, { chapters: number; seconds: number }>();
  function shapeOf(s: Story): { chapters: number; seconds: number } {
    let shape = shapes.get(s.id);
    if (!shape) {
      const list = sequence(s, emptyRoute(), true);
      const b = blueprint(world, s, list);
      shapes.set(s.id, (shape = { chapters: b.parts.length, seconds: storySeconds(b, list) }));
    }
    return shape;
  }
  function storyCard(s: Story, extra = ""): HTMLElement {
    const scenes = scenesFor(s) ? scenesOf(world, s, emptyRoute()) : null;
    const shape = scenes ? { chapters: scenes.length, seconds: sceneSeconds(scenes) } : shapeOf(s);
    const unit = scenes ? (shape.chapters === 1 ? "scene" : "scenes") : "chapters";
    const length = scenes ? `about ${Math.max(5, Math.round(shape.seconds / pace.speed / 5) * 5)} s` : minutes(shape.seconds / pace.speed);
    return h(
      "button",
      { class: `story-card${extra}`, title: s.summary ?? undefined, onclick: () => openStory(s) },
      h("strong", {}, s.name),
      h("span", { class: "muted" }, [s.guide ? (s.guide === "recipe" ? "Recipe" : "Tour") : null, `${shape.chapters} ${unit}`, length].filter(Boolean).join(" · ")),
      s.summary && h("span", { class: "story-card-summary" }, clip(s.summary, 120)),
    );
  }

  /**
   * Choosing a story, people first: a row per person with the stories they live
   * through, then what runs by itself, then guides, then every single flow.
   */
  function renderPicker(): void {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (...text: (string | null | undefined)[]) => words.every((w) => text.join(" ").toLowerCase().includes(w));
    const shown = stories.filter((s) => hit(s.name, s.actor, s.summary));
    const rows: { name: string; title: string; stories: Story[] }[] = [];
    const placed = new Set<string>();
    if (hasPeople(world)) {
      for (const person of peopleOf(world).values()) {
        // Matched by id: the people are worked out from their own reading of the atlas.
        const mine = person.stories.flatMap((s) => shown.filter((t) => t.id === s.id && !placed.has(t.id)));
        for (const s of mine) placed.add(s.id);
        if (mine.length) rows.push({ name: person.name, title: "Stories this person lives through", stories: mine });
      }
    } else {
      // No people drawn on the map: the story's own words for who lives through it.
      for (const s of shown) {
        const who = s.actor?.trim() || "Someone";
        const row = rows.find((r) => r.name.toLowerCase() === who.toLowerCase());
        if (row) row.stories.push(s);
        else rows.push({ name: who, title: "Who lives through these", stories: [s] });
        placed.add(s.id);
      }
    }
    const others = shown.filter((s) => !placed.has(s.id));
    if (others.length) rows.push({ name: "Others", title: "Stories no one on the map was matched to", stories: others });

    // Flows nobody sets off: they run on a clock, a queue or another flow.
    const inStories = new Set(stories.flatMap((s) => flowsIn(s).map((f) => f.id)));
    const started = new Set([...peopleOf(world).values()].flatMap((p) => p.flows));
    const byItself = hasPeople(world) ? world.flows.filter((f) => !started.has(f.id) && !inStories.has(f.id) && hit(f.raw.name, f.raw.trigger)) : [];
    // The reader's role first: a designer sees the recipes for designers at the front.
    const role = store.state.role;
    const forRole = (g: (typeof guides)[number]) => Boolean(role && g.for?.some((who) => canonicalLens(who) === canonicalLens(role)));
    const guidesShown = guides.filter((g) => hit(g.name, g.summary)).sort((a, b) => Number(forRole(b)) - Number(forRole(a)));
    const byHome = new Map<string, typeof world.flows>();
    for (const flow of world.flows) {
      if (!hit(flow.raw.name, flow.raw.trigger)) continue;
      const home = homeOf(world, flow.steps[0]!.at);
      const label = home ? world.entities.get(home)!.raw.name : "Outside";
      byHome.set(label, [...(byHome.get(label) ?? []), flow]);
    }
    const flowChip = (flow: (typeof world.flows)[number]) =>
      h("button", { class: `chip flow-chip${inStories.has(flow.id) ? " in-story" : ""}`, title: `${flow.raw.trigger}${inStories.has(flow.id) ? "\nPart of a story" : ""}`, onclick: () => openStory(loneStory(flow)) }, flow.raw.name);
    const singles = h(
      "details",
      { class: "flow-singles" },
      h("summary", { class: "muted" }, `Every single flow (${[...byHome.values()].reduce((n, f) => n + f.length, 0)})`),
      [...byHome].map(([label, flows]) =>
        h("div", { class: "flow-group" }, h("span", { class: "muted flow-group-name", title: "Flows that begin in this codebase" }, label), h("div", { class: "chips" }, flows.map(flowChip))),
      ),
    );
    // Searching shows what matched without a click.
    singles.open = words.length > 0 || !stories.length;
    add(
      body,
      h(
        "div",
        { class: "stories-picker" },
        world.flows.length > 8 &&
          h("input", {
            class: "stories-search",
            type: "search",
            value: query,
            placeholder: "Find a story or a flow",
            "aria-label": "Find a story or a flow",
            oninput: (event) => {
              query = (event.target as HTMLInputElement).value;
              const caret = (event.target as HTMLInputElement).selectionStart;
              render();
              const again = body.querySelector<HTMLInputElement>(".stories-search");
              again?.focus();
              again?.setSelectionRange(caret, caret);
            },
            onkeydown: (event) => event.stopPropagation(),
          }),
        rows.map((row) =>
          h(
            "div",
            { class: "person-row" },
            h("span", { class: "person-name", title: row.title }, h("span", { class: "person-glyph", "aria-hidden": "true" }, "◉"), row.name),
            h("div", { class: "story-cards" }, row.stories.map((s) => storyCard(s))),
          ),
        ),
        !stories.length && h("p", { class: "muted" }, world.flows.length ? "This atlas has no stories yet, only single flows. Each one opens the same way." : "This map has no stories or flows. They say how the code behaves, and an agent writes them: ask one to map this repository with CodeAtlas."),
        byItself.length > 0 &&
          h(
            "div",
            { class: "person-row" },
            h("span", { class: "person-name", title: "Flows no person sets off: a clock, a queue or another flow starts them" }, h("span", { class: "person-glyph", "aria-hidden": "true" }, "⟳"), "Runs by itself"),
            h("div", { class: "chips" }, byItself.map(flowChip)),
          ),
        guidesShown.length > 0 &&
          h(
            "div",
            { class: "person-row" },
            h("span", { class: "person-name", title: "Tours of the code, and recipes for common jobs" }, h("span", { class: "person-glyph", "aria-hidden": "true" }, "☰"), "Guides"),
            h("div", { class: "story-cards" }, guidesShown.map((g) => storyCard(g, " guide-card"))),
          ),
        byHome.size > 0 && singles,
      ),
    );
  }

  /**
   * The blueprint: a lane for the person, one per part of the code the story
   * reaches, one for everything outside; a column per chapter, left to right.
   * The chapter being read is wide and shows its key stops joined by the route
   * between them; the others show which lanes they touch. Everything can be clicked.
   */
  function renderBoard(): void {
    if (!story || !board) return;
    clear(body);
    const { lanes, parts } = board;
    const current = overview() ? -1 : partIndex();
    const width = Math.max(320, body.clientWidth - 156);
    const now = current >= 0 ? parts[current]! : null;
    const wide = now ? Math.max(64, now.keys.length * KEY_GAP + 18) : 0;
    const rest = parts.length - (now ? 1 : 0);
    const column = Math.max(MIN_COLUMN, Math.min(120, (width - wide - 8) / Math.max(1, rest)));
    const xs: number[] = [];
    let x = 4;
    parts.forEach((_, i) => {
      xs.push(x);
      x += i === current ? wide : column;
    });
    const full = Math.max(width, x + 4);
    const height = HEAD + lanes.length * LANE + 4;
    const y = (lane: number) => HEAD + lane * LANE + LANE / 2;
    const art = svg("svg", { class: "story-board", width: full, height, viewBox: `0 0 ${full} ${height}`, role: "img", "aria-label": story.name });
    lanes.forEach((_, i) => art.append(svg("rect", { class: `lane-row${i % 2 ? " odd" : ""}`, x: 0, y: HEAD + i * LANE, width: full, height: LANE })));

    // Where each chapter's dots sit: key stops spread across the wide column, one dot per lane in a narrow one.
    const dotsOf = (i: number): { x: number; lane: number; key: number }[] => {
      const p = parts[i]!;
      const w = i === current ? wide : column;
      if (i === current) return p.keys.map((key, k) => ({ x: xs[i]! + 9 + (p.keys.length === 1 ? (w - 18) / 2 : (k * (w - 18)) / (p.keys.length - 1)), lane: p.lanes[k]!, key }));
      return [...new Set(p.lanes)].map((lane) => ({ x: xs[i]! + w / 2, lane, key: p.keys[p.lanes.indexOf(lane)]! }));
    };
    const all = parts.map((_, i) => dotsOf(i));

    // The line of the story: through every chapter in turn, solid up to here.
    let d = "";
    all.forEach((dots, i) => {
      const order = i === current ? dots : parts[i]!.lanes.map((lane) => dots.find((dot) => dot.lane === lane)!).filter((dot, k, list) => list.indexOf(dot) === k);
      for (const dot of order) d += `${d ? "L" : "M"} ${dot.x.toFixed(1)} ${y(dot.lane)} `;
    });
    if (d) art.append(svg("path", { class: "story-line", d }));

    parts.forEach((p, i) => {
      const w = i === current ? wide : column;
      const state = i === current ? " is-current" : current >= 0 && i < current ? " is-done" : "";
      const g = svg("g", { class: `chapter${state} is-${p.kind}`, style: `--chapter:${colorVar(i)}` });
      const pass = p.pass ? `\n${p.pass.label}, pass ${p.pass.pass} of ${p.pass.of}` : "";
      g.append(
        svg("rect", { class: "chapter-hit", x: xs[i], y: 0, width: w, height }, tip(`${i + 1}. ${p.label}${pass}\n${p.keys.length} ${p.keys.length === 1 ? "stop" : "stops"}. Click to ride it.`)),
        svg("rect", { class: "chapter-band", x: xs[i]! + 1.5, y: 2, width: Math.max(2, w - 3), height: 4, rx: 2 }),
      );
      g.addEventListener("click", () => ride(i));
      const dots = all[i]!;
      if (i === current) {
        for (let k = 1; k < dots.length; k++) {
          const [a, b] = [dots[k - 1]!, dots[k]!];
          const mid = (a.x + b.x) / 2;
          g.append(svg("path", { class: `rail${b.key > cursor ? " ahead" : ""}`, d: `M ${a.x} ${y(a.lane)} H ${mid} V ${y(b.lane)} H ${b.x}` }));
        }
      } else if (dots.length > 1) {
        const ys = dots.map((dot) => y(dot.lane));
        g.append(svg("line", { class: "rail thin", x1: dots[0]!.x, x2: dots[0]!.x, y1: Math.min(...ys), y2: Math.max(...ys) }));
      }
      for (const dot of dots) {
        const on = i === current && dot.key === cursor;
        const cx = dot.x;
        const cy = y(dot.lane);
        const mark =
          p.kind === "choice"
            ? svg("rect", { class: `dot${on ? " is-on" : ""}`, x: cx - 5, y: cy - 5, width: 10, height: 10, transform: `rotate(45 ${cx} ${cy})` })
            : p.kind === "moment"
              ? svg("rect", { class: `dot${on ? " is-on" : ""}`, x: cx - 4.5, y: cy - 4.5, width: 9, height: 9, rx: 2 })
              : svg("circle", { class: `dot${on ? " is-on" : ""}${p.kind === "again" ? " is-again" : ""}`, cx, cy, r: on ? 6.5 : i === current ? 5 : 4 });
        if (i === current) {
          const at = stops[dot.key]!;
          const step = at.beat.kind === "flow" && at.step ? at.beat.flow.steps[at.step - 1] : undefined;
          const placeName = step ? world.entities.get(step.at)?.raw.name : null;
          mark.append(tip(`${placeName ?? p.label}${step ? `\n${step.raw.caption}` : ""}\nClick to stand here.`));
          mark.addEventListener("click", (event) => {
            event.stopPropagation();
            opened = true;
            go(dot.key);
          });
        }
        g.append(mark);
      }
      if (p.kind === "again") g.append(svg("text", { class: "again-mark", x: xs[i]! + w / 2, y: HEAD - 1.5, "text-anchor": "middle" }, "↻"));
      art.append(g);
    });

    const labels = h(
      "div",
      { class: "story-lanes", style: `padding-top:${HEAD}px` },
      lanes.map((lane) =>
        h(
          "button",
          {
            class: "story-lane",
            style: `height:${LANE}px`,
            title: lane.entity ? `${lane.label}\nShow it in the scene` : lane.key === "actor" ? "What the person does and sees, outside the code" : lane.key === "outside" ? "Services outside these codebases" : "Everything else",
            disabled: !lane.entity,
            onclick: () => lane.entity && api.reveal(lane.entity),
          },
          lane.label,
        ),
      ),
    );
    const scroller = h("div", { class: "story-scroll" });
    scroller.append(art);
    add(body, h("div", { class: "story-stage" }, labels, scroller));
    // Keep the chapter being read in view when there are too many to fit.
    if (current >= 0 && full > width) queueMicrotask(() => (scroller.scrollLeft = Math.max(0, xs[current]! - scroller.clientWidth / 2)));
  }

  /** The name card beside the spotlight: the real place, and the part of the code it is in. */
  /** Say why the story is heading where it goes now. The card shows from the next frame on (paintOverlay). */
  function setReason(next: Reason | null): void {
    reason = next;
    restedAt = null;
    clear(why);
    why.classList.remove("is-on");
    if (!next) return;
    why.classList.toggle("is-said", !next.written);
    add(why, h("strong", {}, `→ ${next.to}`), h("span", {}, next.text));
  }

  function renderSpotName(): void {
    const at = stop();
    clear(name);
    if (at?.beat.kind === "moment" && MOTION.pause === "person" && !overview()) {
      const who = at.beat.at && world.entities.has(at.beat.at) ? at.beat.at : personOf();
      const entity = who ? world.entities.get(who) : null;
      if (entity) add(name, h("strong", {}, entity.raw.name), h("span", { class: "said" }, clip(at.beat.caption, 70)));
      return;
    }
    const place = at && !overview() ? placeOf(at) : null;
    const entity = place ? world.entities.get(place) : null;
    if (!entity) return;
    const component = componentOf(world, entity.id);
    const more = foldedAfter(cursor).filter(Boolean);
    add(
      name,
      h("strong", {}, entity.raw.name),
      component !== entity.id && h("span", {}, world.entities.get(component)?.raw.name ?? ""),
      more.length > 0 && h("span", { class: "then", title: more.join("\n") }, `then ${clip(more.join(", "), 60)}`),
    );
  }

  /** What the key stop says, in one sentence. */
  function sentenceOf(at: Stop): string {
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

  function renderFoot(): void {
    clear(foot);
    foot.hidden = !story;
    if (!story || !board) return;
    if (overview()) {
      const seconds = storySeconds(board, stops) / pace.speed;
      add(
        foot,
        h(
          "div",
          { class: "story-start" },
          h(
            "div",
            { class: "story-start-text" },
            h("p", { class: "story-caption" }, story.summary ?? (story.lone ? story.beats[0]?.kind === "flow" ? story.beats[0].flow.raw.trigger : story.name : story.name)),
            h("span", { class: "muted" }, `${board.parts.length} ${board.parts.length === 1 ? "chapter" : "chapters"} · ${minutes(seconds)} · the whole route is on the map, numbered where each chapter starts`),
          ),
          h("button", { class: "play start", onclick: togglePlay }, "▶ Start"),
        ),
        detail && h("p", { class: "muted" }, "Right rides the next chapter, Left goes back one. Down opens a chapter to step its stops one at a time, Up closes it. Space plays, D shows more about each step."),
      );
      return;
    }
    const at = stop()!;
    const { beat } = at;
    const p = partIndex();
    const now = board.parts[p]!;
    // While playing, a line fills across the top of the caption: how long until the next chapter.
    if (playing && riding && riding.key >= now.keys.length - 1) {
      const bar = h("div", { class: "story-countdown", "aria-hidden": "true" });
      bar.style.animationDuration = `${held || pace.hold()}s`;
      add(foot, bar);
    }
    const k = now.keys.indexOf(cursor);
    // A lone flow is one chapter: there every step is a stop, counted as the flow counts them.
    const where =
      story.lone && beat.kind === "flow"
        ? `Step ${at.step} of ${beat.flow.steps.length}`
        : [`Chapter ${p + 1} of ${board.parts.length}`, now.keys.length > 1 ? (k >= 0 ? `stop ${k + 1} of ${now.keys.length}` : "between stops") : null].filter(Boolean).join(" · ");
    const loops = at.loops.map((l) => {
      const repeat = [...walk(story!.beats)].find((b) => b.path === l.path);
      return h(
        "span",
        { class: "chip loop", title: `Inside the loop "${l.label}". The first pass is shown in full, each later pass as one chapter.` },
        `↻ ${l.label} · pass ${l.pass} of ${l.of}`,
        repeat?.kind === "repeat" && h("button", { class: "ghost tiny", title: "One pass fewer", disabled: l.of <= 1, onclick: () => setPasses(repeat, l.of - 1) }, "−"),
        repeat?.kind === "repeat" && h("button", { class: "ghost tiny", title: "One pass more", disabled: l.of >= MAX_PASSES, onclick: () => setPasses(repeat, l.of + 1) }, "+"),
      );
    });
    const step = beat.kind === "flow" && at.step ? beat.flow.steps[at.step - 1] : undefined;
    const hidden = story.lone ? 0 : (board.folded.get(cursor) ?? 0);
    const inside = hidden && step ? world.entities.get(componentOf(world, step.at))?.raw.name : null;
    add(
      foot,
      h(
        "div",
        { class: "story-headline", style: `--chapter:${colorVar(p)}` },
        h("strong", { class: "story-chapter" }, now.label),
        h("span", { class: "story-meta" }, where),
        loops,
        step?.raw.condition && h("span", { class: "chip only-when", title: "This step does not always happen" }, step.raw.condition),
      ),
      reason?.written && h("p", { class: "story-why-line", title: "Why the story comes here" }, `→ ${reason.text}`),
      h(
        "p",
        { class: "story-caption" },
        sentenceOf(at) !== now.label && sentenceOf(at),
        hidden > 0 && h("span", { class: "muted story-folded", title: "Hops inside the same part of the code, folded into this one. Open the chapter to see each." }, ` (+${hidden} inside ${inside ?? "here"})`),
      ),
    );
    if (beat.kind === "choice") {
      const taken = branchOf(beat, route);
      add(
        foot,
        h(
          "div",
          { class: "story-branches" },
          beat.branches.map((branch, i) =>
            h(
              "button",
              { class: "branch", "aria-pressed": String(i === taken), title: branch.beats.length ? "Follow this avenue" : "Nothing more happens on this avenue", onclick: () => choose(beat, i), onpointerenter: () => setPreview(i), onpointerleave: () => setPreview(null) },
              h("strong", {}, branch.when),
              h("span", { class: "muted" }, branch.beats.length ? [...walk(branch.beats)].flatMap((b) => (b.kind === "flow" ? [b.flow.raw.name] : b.kind === "moment" ? [b.caption] : [])).slice(0, 3).join(" → ") : "nothing more"),
            ),
          ),
        ),
      );
    }
    if (beat.kind === "moment" && story.guide && beat.show?.source) add(foot, reference(api, beat.doc, beat.show));
    if (!detail) return;
    if (beat.kind === "flow") {
      const via = step && step.via != null ? world.relationships[step.via] : null;
      const others = avenues(world, at);
      add(
        foot,
        at.step === 0 && beat.caption && h("p", { class: "muted" }, beat.caption),
        // More about the step, as small tags: how it arrives, what it carries, the state it leaves, where the code is.
        step &&
          h(
            "div",
            { class: "story-tags" },
            h("button", { class: "tag where", title: "Show where this happens", onclick: () => api.reveal(step.at) }, `at ${world.entities.get(step.at)?.raw.name ?? step.at}`),
            via && h("span", { class: "tag", title: "How this step arrives" }, `→ ${via.raw.kind}${via.raw.label ? ` · ${via.raw.label}` : ""}`),
            step.raw.carries && h("span", { class: "tag", title: "What it carries" }, `⧉ ${step.raw.carries}`),
            step.raw.state && h("span", { class: "tag", title: "The state this leaves it in" }, `◍ ${step.raw.state.to}`),
            (step.raw.evidence ?? []).slice(0, 3).map((ref) => (ref.source ? reference(api, beat.doc, ref) : null)),
          ),
        step?.raw.notes?.length ? h("ul", { class: "story-notes" }, step.raw.notes.map((n) => h("li", {}, h("span", { class: "chip" }, n.aspect), " ", n.text))) : null,
        others.length > 0 &&
          h(
            "div",
            { class: "story-avenues" },
            h("span", { class: "muted", title: "Other flows that pass through this same place" }, "Also through here"),
            others.slice(0, 6).map((flow) => {
              const inStory = [...walk(story!.beats)].some((b) => b.kind === "flow" && b.flow.id === flow.id);
              return h("button", { class: `chip avenue${inStory ? " in-story" : ""}`, title: `${flow.raw.trigger}\n${inStory ? "Later or earlier in this story." : "Leaves this story. You can come back."}`, onclick: () => follow(flow.id) }, `↪ ${flow.raw.name}`);
            }),
            others.length > 6 && h("span", { class: "muted", title: others.slice(6).map((f) => f.raw.name).join("\n") }, `and ${others.length - 6} more`),
          ),
      );
    }
    if (beat.notes.length) {
      add(foot, h("ul", { class: "story-notes" }, beat.notes.map((n) => h("li", {}, h("span", { class: "chip" }, n.aspect), " ", n.text))));
    }
  }

  function closeStory(): void {
    halt();
    lend(false);
    story = null;
    board = null;
    stops = [];
    cursor = -1;
    opened = false;
    trail.length = 0;
    setReason(null);
    stopOverlay();
    stage.close();
    scenic = false;
    write({ flow: null, playing: false, ...(panelBefore != null ? { panel: panelBefore } : {}) });
    panelBefore = null;
    render();
  }

  const dock: StoryDock = {
    open(id) {
      panel.hidden = false;
      root.classList.add("stories-open");
      const wanted = id == null ? null : (stories.find((s) => s.id === id) ?? guides.find((g) => g.id === id) ?? (id.startsWith("flow:") ? world.flows.find((f) => f.id === id.slice(5)) : null));
      if (wanted) openStory("beats" in wanted ? wanted : loneStory(wanted));
      else render();
    },
    close() {
      closeStory();
      panel.hidden = true;
      root.classList.remove("stories-open");
      render();
      report();
    },
    destroy() {
      halt();
      stopOverlay();
      stage.destroy();
      watch?.disconnect();
      api.inset?.(0);
      window.removeEventListener("keydown", onKey, true);
      dropSpace();
      dropEscape();
      unsubscribe();
      listeners.clear();
      panel.remove();
      tab.remove();
      overlay.remove();
      fork.remove();
      root.classList.remove("has-stories", "stories-open");
      if (mounted === dock) mounted = null;
    },
    reading() {
      if (!story || !board) return null;
      const told = scenic ? stage.reading() : null;
      if (told) {
        // A page that draws the story itself (story/host.ts) reads scenes as its chapters.
        return {
          story: { id: story.id, name: story.name, summary: story.summary, actor: story.actor },
          told: "scenes",
          chapters: told.scenes.map((s) => ({ label: s.title, kind: "flow" as const, pass: null, stops: Math.max(1, s.needs) })),
          chapter: told.scene,
          stop: 0,
          stops: told.scene < 0 ? 0 : Math.max(1, told.scenes[told.scene]?.needs ?? 1),
          caption: told.scene < 0 ? (story.summary ?? story.name) : told.sentence,
          reason: null,
          fork: null,
          ask: null,
          playing: told.playing,
          seconds: told.seconds,
        };
      }
      const p = overview() ? -1 : partIndex();
      const now = board.parts[p];
      const at = stop();
      return {
        story: { id: story.id, name: story.name, summary: story.summary, actor: story.actor },
        told: "stops",
        chapters: board.parts.map((part) => ({ label: part.label, kind: part.kind, pass: part.pass ? `${part.pass.label} · pass ${part.pass.pass} of ${part.pass.of}` : null, stops: part.keys.length })),
        chapter: p,
        stop: now ? Math.max(0, now.keys.indexOf(cursor)) : 0,
        stops: now?.keys.length ?? 0,
        caption: p < 0 || !at ? (story.summary ?? story.name) : sentenceOf(at) || now!.label,
        reason,
        fork:
          now?.kind === "choice" && at?.beat.kind === "choice"
            ? { ways: waysHere().map((w) => ({ when: w.when, what: w.what, why: w.why, chapters: w.chapters })), taken: branchOf(at.beat, route), waiting }
            : null,
        ask: (() => {
          const target = asking ? stops[asking.at] : undefined;
          const there = target ? reasonOf(world, target) : null;
          return target ? { to: there?.to ?? "the next step", why: there?.written ? there.text : null, when: conditionOf(target) ?? "" } : null;
        })(),
        playing,
        seconds: playSeconds(board) / pace.speed,
      };
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    play() {
      if (scenic) return stage.play();
      if (!playing) togglePlay();
    },
    pause() {
      if (scenic) return stage.pause();
      if (playing) togglePlay();
    },
    step(direction) {
      if (scenic) return direction > 0 ? stage.next() : stage.prev();
      if (direction > 0) next();
      else prev();
    },
    chapter(index) {
      if (scenic) return stage.go(index);
      halt();
      ride(index);
      render();
    },
    debug: () => ({ story, cursor, stops, board, part: partIndex(), opened, detail, scenic, stage: stage.debug() }),
    tell(how) {
      MOTION.play = how;
      try {
        localStorage.setItem(PLAY_KEY, how);
      } catch {
        // Not remembered.
      }
      shapes.clear();
      if (story) openStory(story, -1, true);
      else render();
    },
    seekScene: (index, t) => stage.seek(index, t),
    reframe: () => {
      if (scenic) return stage.reframe();
      // The uncovering at a story's start is itself the map changing: it frames the first chapter as it goes.
      if (!uncovering) reframe();
    },
    rehearse: (how) => {
      if ("go" in how) return go(how.go);
      if (how.at == null || !board) return ride(how.ride);
      // Ride on from a stop in the middle of a chapter: the first key stop at or after it.
      halt();
      const keys = rideKeys(board.parts[how.ride]!);
      const key = Math.max(0, keys.findIndex((k) => k >= how.at!));
      riding = { part: how.ride, key };
      cursor = keys[key]!;
      show();
      scheduleRide();
    },
  };
  mounted = dock;

  // A link that already names a flow opens it here.
  if (store.state.flow) follow(store.state.flow.id, store.state.flow.step);
  else render();
  return dock;
}
