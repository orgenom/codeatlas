// The Stories dock: the one place to step through behaviour.
//
// It lists the atlas's stories and every flow, draws the one that is open as a
// storyboard, and walks it. Walking means driving the same view state a flow
// always used (`state.flow`), so the scene, the panel, the crates on belts and
// the right-click menu all keep working and all stay in step with the board:
// starting a flow anywhere else opens it here.
//
// Everything about order and placement is in model.ts. This file is DOM and
// the small amount of state the reader changes: where they are, which branch
// of each choice they took, and how many times round each loop they go.
import type { World } from "../atlas/world";
import type { Api } from "../ui/api";
import { add, clear, h } from "../ui/dom";
import { reference } from "../ui/panel";
import { facets } from "../view/facets";
import {
  avenues,
  branchOf,
  emptyRoute,
  findStop,
  flowsIn,
  guidesOf,
  homeOf,
  loneStory,
  MAX_PASSES,
  reachOrder,
  routeTo,
  sequence,
  storiesOf,
  timeline,
  walk,
  type Beat,
  type Route,
  type Stop,
  type Story,
  type Timeline,
} from "./model";
import "./figures";
import { pace, SPEEDS } from "./pace";
import "./story.css";

const SVG = "http://www.w3.org/2000/svg";
/** The timeline: one column per stop, one row per codebase, chapter names above. */
const LANE = 24;
const HEAD = 24;
const COLUMN = 30;
/** Where "show the detail of each step" is remembered. Off unless the reader turns it on. */
const DETAIL_KEY = "codeatlas.stories.detail";
/** Where "the board is folded away" is remembered. */
const FOLD_KEY = "codeatlas.stories.folded";
const LANE_COLORS = ["accent-2", "accent-1", "accent-3", "accent-4", "accent-6", "accent-5"];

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

export interface StoryDock {
  /** Show the dock. With an id, open that story (or `flow:<id>` for a lone flow). */
  open(id?: string): void;
  close(): void;
  destroy(): void;
  /** For tests and screenshots. */
  debug(): { story: Story | null; cursor: number; stops: Stop[]; board: Timeline | null; detail: boolean };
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
  /** Index into `stops`. -1 is the overview, before anything has happened. */
  let cursor = -1;
  let board: Timeline | null = null;
  /** Show how each step arrives, what it carries and where the code is. One line per step otherwise. */
  let detail = false;
  try {
    detail = localStorage.getItem(DETAIL_KEY) === "1";
  } catch {
    // No storage: one line per step.
  }
  /** Seconds the stop under the cursor is being held while playing, for the countdown line. */
  let held = 0;
  let playing = false;
  let timer = 0;
  /** The board is folded away, leaving the title row and the caption. */
  let folded = false;
  try {
    folded = localStorage.getItem(FOLD_KEY) === "1";
  } catch {
    // No storage: the board starts open.
  }
  let query = "";
  /** Where the reader came from, when they followed an avenue out of a story. */
  const trail: { story: Story; route: Route; cursor: number }[] = [];
  /** What the filter was before a story took it over. */
  let lent: { filter: string; mine: string } | null = null;
  /** True while this file is writing view state, so its own writes are not read back as the reader's. */
  let syncing = false;

  const tab = h("button", { class: "stories-tab surface", title: "Step through what happens: stories, and every single flow", onclick: () => dock.open() });
  const head = h("header", { class: "stories-head" });
  const body = h("div", { class: "stories-body" });
  const foot = h("footer", { class: "stories-foot" });
  // Title and controls, then the step being read, then the timeline it sits on.
  const panel = h("section", { class: "stories surface", "aria-label": "Stories" }, head, foot, body);
  panel.hidden = true;
  root.append(tab, panel);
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
  const report = () => api.inset?.(panel.hidden ? 0 : Math.max(0, root.getBoundingClientRect().bottom - panel.getBoundingClientRect().top));
  const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(report);
  watch?.observe(panel);

  const stop = (): Stop | null => stops[cursor] ?? null;
  const write = (patch: Parameters<typeof store.set>[0]) => {
    syncing = true;
    store.set(patch);
    store.flush();
    syncing = false;
  };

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

  /** Make the scene show where the cursor is. */
  function show(): void {
    const at = stop();
    if (at?.beat.kind === "flow") {
      write({ flow: { id: at.beat.flow.id, step: at.step }, selection: null, playing: false, panel: true });
    } else {
      write({ flow: null, playing: false, selection: null });
      if (at?.beat.kind === "moment" && at.beat.at && world.entities.has(at.beat.at)) {
        syncing = true;
        api.reveal(at.beat.at);
        syncing = false;
      }
    }
    render();
  }

  /**
   * Move to a stop. Anything the reader does by hand (a click on the board, an
   * arrow key, a branch) pauses: only the play timer passes `auto`, so a story
   * never runs away from someone who went back to look at something.
   */
  function go(index: number, auto = false): void {
    cursor = Math.max(-1, Math.min(stops.length - 1, index));
    if (!auto || cursor >= stops.length - 1) playing = false;
    show();
    schedule();
    if (playing) renderFoot();
  }

  /** Play or pause. Playing from the overview starts with the first stop straight away. */
  function togglePlay(): void {
    setPlaying(!playing);
    if (playing && cursor < 0) go(0, true);
    else render();
  }

  /**
   * Seconds the stop under the cursor is held while playing. A decision is held
   * longer: play carries on down the avenue already picked, and the reader gets
   * time to pick another (which pauses, like anything done by hand).
   */
  const holdFor = (): number => pace.hold() * (stop()?.beat.kind === "choice" ? 1.6 : 1);

  function setPlaying(on: boolean): void {
    playing = on && Boolean(story) && cursor < stops.length - 1;
    schedule();
  }
  function schedule(): void {
    window.clearTimeout(timer);
    if (!playing) return;
    // Long enough to watch the marker arrive (the wide shot, then the ride) and then read the step.
    const reading = pace.read() * (stop()?.beat.kind === "choice" ? 1.6 : 1);
    held = Math.max(holdFor(), (api.arrival?.() ?? 0) + reading);
    timer = window.setTimeout(() => go(cursor + 1, true), held * 1000);
  }

  function openStory(next: Story, at = -1, keepTrail = false): void {
    if (!keepTrail) trail.length = 0;
    lend(false);
    story = next;
    route = emptyRoute();
    stops = sequence(story, route);
    panel.hidden = false;
    tab.hidden = true;
    root.classList.add("stories-open");
    lend(true);
    // A lone flow has no overview worth a stop: start on its trigger, where the scene lights the whole route.
    go(story.lone && at < 0 ? 0 : at);
  }

  /** Go to a beat (and a step of it), taking whatever branches lead there. */
  function goTo(path: string, step = 0): void {
    if (!story) return;
    if (routeTo(story, path, route)) stops = sequence(story, route);
    // Prefer the pass the reader is already on, when the beat is inside a loop.
    const here = stop();
    const from = here?.beat.path === path ? cursor - here.step : cursor;
    const index = findStop(stops, path, step, from);
    if (index >= 0) go(index);
  }

  /** Follow a flow from wherever the reader is: within this story if it is here, else out and (later) back. */
  function follow(flowId: string, step = 0): void {
    const inStory = story && [...walk(story.beats)].find((b) => b.kind === "flow" && b.flow.id === flowId);
    if (inStory) return goTo(inStory.path, step);
    const flow = world.flows.find((f) => f.id === flowId);
    if (!flow) return;
    if (story) trail.push({ story, route, cursor });
    openStory(loneStory(flow), step, true);
  }

  function back(): void {
    const prior = trail.pop();
    if (!prior) return;
    openStory(prior.story, -1, true);
    route = prior.route;
    stops = sequence(prior.story, route);
    go(prior.cursor);
  }

  function choose(beat: Beat, index: number): void {
    if (!story || beat.kind !== "choice") return;
    route.choices.set(beat.path, index);
    stops = sequence(story, route);
    // Stand on the decision nearest behind the reader, so the next step goes down the avenue just picked.
    let at = -1;
    for (let i = Math.min(cursor, stops.length - 1); i >= 0 && at < 0; i--) if (stops[i]!.beat.path === beat.path) at = i;
    if (at < 0) at = findStop(stops, beat.path, 0);
    go(at);
  }

  function setPasses(beat: Beat, passes: number): void {
    if (!story || beat.kind !== "repeat") return;
    const here = stop();
    route.passes.set(beat.path, Math.max(1, Math.min(MAX_PASSES, passes)));
    stops = sequence(story, route);
    cursor = here ? Math.max(-1, findStop(stops, here.beat.path, here.step, 0)) : -1;
    show();
  }

  // -- the reader started, stepped or stopped a flow somewhere else ----------------------

  const unsubscribe = store.subscribe((state, changed) => {
    if (syncing || !changed.has("flow")) return;
    const here = stop();
    if (!state.flow) {
      if (here?.beat.kind === "flow") {
        cursor = -1;
        setPlaying(false);
        render();
      }
      return;
    }
    if (here?.beat.kind === "flow" && here.beat.flow.id === state.flow.id) {
      const index = findStop(stops, here.beat.path, state.flow.step, cursor - here.step);
      if (index >= 0) cursor = index;
      setPlaying(false); // stepped from somewhere else (the bar, the scene): that is by hand too
      render();
    } else {
      follow(state.flow.id, state.flow.step);
    }
  });

  const onKey = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (!story || panel.hidden || /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowRight") go(cursor + 1);
    else if (event.key === "ArrowLeft") go(cursor - 1);
    else if (event.key === " ") togglePlay();
    else if (event.key === "d" || event.key === "D") setDetail(!detail);
    else return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  window.addEventListener("keydown", onKey, true);

  // -- drawing -------------------------------------------------------------------------

  function render(): void {
    const counts = `${stories.length ? `${stories.length} ${stories.length === 1 ? "story" : "stories"} · ` : ""}${world.flows.length} flows`;
    tab.textContent = `▸ Stories · ${counts}`;
    tab.hidden = !panel.hidden || world.flows.length === 0;
    if (panel.hidden) return;
    renderHead();
    clear(body);
    if (story) renderLanes();
    else renderPicker();
    renderFoot();
  }

  function renderHead(): void {
    clear(head);
    const at = stop();
    const flows = story ? flowsIn(story) : [];
    const homes = story ? new Set(flows.flatMap((f) => f.steps.map((s) => homeOf(world, s.at))).filter(Boolean)) : new Set();
    add(
      head,
      h("button", { class: "ghost", title: "All stories and flows", "aria-label": "All stories and flows", onclick: () => closeStory() }, "☰"),
      trail.length > 0 && h("button", { class: "chip crumb", title: "Back to where you left this story", onclick: back }, `← ${clip(trail[trail.length - 1]!.story.name, 28)}`),
      h("strong", { class: "stories-title", title: story?.summary ?? undefined }, story ? story.name : "Stories"),
      story?.actor && h("span", { class: "chip", title: "Who lives through this" }, story.actor),
      story?.guide && h("span", { class: "chip", title: story.guide === "recipe" ? "The steps of a common job" : "A walk through the code" }, `${story.guide === "recipe" ? "Recipe" : "Tour"} · ${story.beats.length} steps`),
      story && !story.lone && !story.guide && h("span", { class: "chip", title: flows.map((f) => f.raw.name).join("\n") }, `${flows.length} flows`),
      story && homes.size > 1 && h("span", { class: "chip", title: "Codebases this passes through" }, `${homes.size} codebases`),
      h("span", { class: "spacer" }),
      story && h("span", { class: "stories-progress", title: "Where you are" }, cursor < 0 ? "start" : `${cursor + 1} / ${stops.length}`),
      story &&
        h(
          "button",
          {
            class: "ghost speed",
            title: `Playback speed. Now ${pace.speed}×: each step is held ${Math.round(pace.hold() * 10) / 10} s. Click to change.`,
            "aria-label": "Playback speed",
            onclick: () => {
              pace.speed = SPEEDS[(SPEEDS.indexOf(pace.speed as (typeof SPEEDS)[number]) + 1) % SPEEDS.length]!;
              schedule();
              render();
            },
          },
          `${pace.speed}×`,
        ),
      story &&
        h(
          "button",
          { class: "ghost detail", title: "Show how each step arrives, what it carries and where the code is (D). One line per step otherwise.", "aria-pressed": String(detail), onclick: () => setDetail(!detail) },
          "Detail",
        ),
      story && h("button", { class: "ghost", title: "Back to the start", "aria-label": "Back to the start", disabled: cursor < 0, onclick: () => go(-1) }, "⏮"),
      story && h("button", { class: "ghost step", title: "One step back (Left arrow). Pauses.", "aria-label": "Previous", disabled: cursor < 0, onclick: () => go(cursor - 1) }, "‹"),
      story &&
        h(
          "button",
          { class: "play", title: at?.beat.kind === "choice" ? "Play on down the avenue picked (Space)" : "Play from here (Space)", "aria-pressed": String(playing), disabled: cursor >= stops.length - 1, onclick: togglePlay },
          playing ? "⏸ Pause" : "▶ Play",
        ),
      story && h("button", { class: "ghost step", title: "One step on (Right arrow). Pauses.", "aria-label": "Next", disabled: cursor >= stops.length - 1, onclick: () => go(cursor + 1) }, "›"),
      story &&
        h(
          "button",
          { class: "ghost", title: folded ? "Show the timeline" : "Fold the timeline away, keep the caption, so the map has room", "aria-label": folded ? "Show the board" : "Fold the board away", "aria-pressed": String(folded), onclick: () => setFolded(!folded) },
          folded ? "▴" : "▾",
        ),
      h("button", { class: "ghost", title: "Close", "aria-label": "Close", onclick: () => dock.close() }, "×"),
    );
  }

  function renderPicker(): void {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (...text: (string | null | undefined)[]) => words.every((w) => text.join(" ").toLowerCase().includes(w));
    const inStories = new Map<string, number>();
    for (const s of stories) for (const f of flowsIn(s)) inStories.set(f.id, (inStories.get(f.id) ?? 0) + 1);
    // Flows by the codebase they start in, in the order the atlas has them.
    const byHome = new Map<string, typeof world.flows>();
    for (const flow of world.flows) {
      if (!hit(flow.raw.name, flow.raw.trigger)) continue;
      const home = homeOf(world, flow.steps[0]!.at);
      const label = home ? world.entities.get(home)!.raw.name : "Outside";
      byHome.set(label, [...(byHome.get(label) ?? []), flow]);
    }
    const shown = stories.filter((s) => hit(s.name, s.actor, s.summary));
    // The reader's role first: a designer sees the recipes for designers at the front.
    const role = store.state.role;
    const guidesShown = guides.filter((g) => hit(g.name, g.summary)).sort((a, b) => Number(Boolean(role && b.for?.includes(role))) - Number(Boolean(role && a.for?.includes(role))));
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
        shown.length > 0 &&
          h(
            "div",
            { class: "story-cards" },
            shown.map((s) => {
              const flows = flowsIn(s);
              return h(
                "button",
                { class: "story-card", title: s.summary ?? undefined, onclick: () => openStory(s) },
                h("strong", {}, s.name),
                h("span", { class: "muted" }, [s.actor, `${flows.length} flows`].filter(Boolean).join(" · ")),
                s.summary && h("span", { class: "story-card-summary" }, clip(s.summary, 110)),
              );
            }),
          ),
        !stories.length && h("p", { class: "muted" }, "This atlas has no stories yet, only single flows. Each one opens the same way."),
        guidesShown.length > 0 &&
          h(
            "div",
            { class: "flow-group" },
            h("span", { class: "muted flow-group-name", title: "Tours of the code, and recipes for common jobs" }, "Guides"),
            h(
              "div",
              { class: "story-cards" },
              guidesShown.map((g) =>
                h(
                  "button",
                  { class: "story-card guide-card", title: g.summary ?? undefined, onclick: () => openStory(g) },
                  h("strong", {}, g.name),
                  h("span", { class: "muted" }, [g.guide === "recipe" ? "Recipe" : "Tour", `${g.beats.length} steps`].join(" · ")),
                  g.summary && h("span", { class: "story-card-summary" }, clip(g.summary, 110)),
                ),
              ),
            ),
          ),
        [...byHome].map(([label, flows]) =>
          h(
            "div",
            { class: "flow-group" },
            h("span", { class: "muted flow-group-name", title: "Flows that begin in this codebase" }, label),
            h(
              "div",
              { class: "chips" },
              flows.map((flow) =>
                h(
                  "button",
                  { class: `chip flow-chip${inStories.has(flow.id) ? " in-story" : ""}`, title: `${flow.raw.trigger}${inStories.has(flow.id) ? "\nPart of a story" : ""}`, onclick: () => openStory(loneStory(flow)) },
                  flow.raw.name,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  /**
   * The timeline: time runs left to right, one column per stop, one lane per
   * codebase. A chapter (a flow, a moment, a decision, or one pass of a loop)
   * is named above its columns. Every mark is a way to go there.
   */
  function renderLanes(): void {
    if (!story) return;
    board = timeline(world, story, stops);
    const { lanes, columns, chapters } = board;
    const width = columns.length * COLUMN + 16;
    const height = HEAD + lanes.length * LANE + 6;
    const x = (index: number) => index * COLUMN + COLUMN / 2 + 4;
    const y = (lane: number) => HEAD + lane * LANE + LANE / 2;
    const color = (chapter: number) => `var(--${LANE_COLORS[chapter % LANE_COLORS.length]})`;
    const art = svg("svg", { class: "story-board", width, height, viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": story.name });
    lanes.forEach((_, i) => art.append(svg("line", { class: "lane-line", x1: 0, x2: width, y1: y(i), y2: y(i) })));

    chapters.forEach((chapter, i) => {
      const g = svg("g", { class: `chapter${cursor >= chapter.from && cursor <= chapter.to ? " is-current" : ""}`, style: `--chapter:${color(i)}` });
      const x0 = x(chapter.from) - COLUMN / 2 + 2;
      const w = (chapter.to - chapter.from + 1) * COLUMN - 4;
      g.append(svg("rect", { class: "chapter-band", x: x0, y: 3, width: w, height: 5, rx: 2 }));
      const room = Math.floor(w / 6.2);
      const text = `${chapter.pass ? `↻ ${chapter.pass} · ` : ""}${chapter.label}`;
      if (room >= 6) g.append(svg("text", { class: "chapter-label", x: x0 + 1, y: 20 }, clip(text, room)));
      g.append(svg("rect", { class: "chapter-hit", x: x0, y: 0, width: w, height: HEAD }), tip(`${text}\nClick to go to its start`));
      g.addEventListener("click", () => go(chapter.from));
      art.append(g);
    });

    // The path the story takes from lane to lane.
    for (let i = 1; i < columns.length; i++) {
      const [a, b] = [columns[i - 1]!, columns[i]!];
      art.append(svg("path", { class: `rail${i > cursor ? " dim" : ""}`, style: `stroke:${color(b.chapter)}`, d: `M ${x(i - 1)} ${y(a.lane)} H ${x(i) - 9} V ${y(b.lane)} H ${x(i)}` }));
    }
    if (cursor >= 0) art.append(svg("line", { class: "playhead", x1: x(cursor), x2: x(cursor), y1: HEAD - 3, y2: height - 3 }));
    columns.forEach((column, i) => {
      const at = stops[column.index]!;
      const [cx, cy] = [x(i), y(column.lane)];
      const now = i === cursor;
      const cls = `dot is-${column.kind}${now ? " is-current" : ""}${i > cursor ? " dim" : ""}${column.conditional ? " is-conditional" : ""}`;
      const mark =
        column.kind === "choice"
          ? svg("rect", { class: cls, x: cx - 6, y: cy - 6, width: 12, height: 12, transform: `rotate(45 ${cx} ${cy})` })
          : column.kind === "moment"
            ? svg("rect", { class: cls, x: cx - 5, y: cy - 5, width: 10, height: 10, rx: 2 })
            : svg("circle", { class: cls, cx, cy, r: now ? 7 : 5 });
      mark.style.setProperty("--chapter", color(column.chapter));
      const says = at.beat.kind === "flow" ? (at.step ? at.beat.flow.steps[at.step - 1]!.raw.caption : at.beat.flow.raw.trigger) : at.beat.kind === "choice" ? (at.beat.caption ?? "Which way?") : (at.beat.caption ?? "");
      mark.append(tip(`${i + 1}. ${says}`));
      mark.addEventListener("click", () => go(i));
      art.append(mark);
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
            title: lane.entity ? "Show this codebase in the scene" : lane.key === "actor" ? "What the person does, outside the code" : "Services outside these codebases",
            disabled: !lane.entity,
            onclick: () => lane.entity && api.reveal(lane.entity),
          },
          clip(lane.label, 16),
        ),
      ),
    );
    const scroller = h("div", { class: "story-scroll" });
    scroller.append(art);
    add(body, h("div", { class: "story-stage" }, labels, scroller));
    // Keep the place being read in view.
    queueMicrotask(() => (scroller.scrollLeft = Math.max(0, x(Math.max(0, cursor)) - scroller.clientWidth / 2)));
  }

  function renderFoot(): void {
    clear(foot);
    foot.hidden = !story;
    if (!story) return;
    const at = stop();
    if (!at) {
      add(
        foot,
        h("p", { class: "story-caption" }, story.summary ?? "Press Play, or pick anything on the board."),
        detail && h("p", { class: "muted" }, "▶ plays from the start. Every dot, chapter name and lane can be clicked. Left and Right step, Space plays, D shows more about each step."),
      );
      return;
    }
    const { beat } = at;
    // While playing, a line fills across the top of the caption: how long until the next step.
    if (playing) {
      const bar = h("div", { class: "story-countdown", "aria-hidden": "true" });
      bar.style.animationDuration = `${held || holdFor()}s`;
      add(foot, bar);
    }
    const loops = at.loops.map((l) => {
      const repeat = story && [...walk(story.beats)].find((b) => b.path === l.path);
      return h(
        "span",
        { class: "chip loop", title: `Inside the loop "${l.label}"` },
        `↻ ${l.label} · ${l.pass} of ${l.of}`,
        repeat?.kind === "repeat" && h("button", { class: "ghost tiny", title: "One pass fewer", disabled: l.of <= 1, onclick: () => setPasses(repeat, l.of - 1) }, "−"),
        repeat?.kind === "repeat" && h("button", { class: "ghost tiny", title: "One pass more", disabled: l.of >= MAX_PASSES, onclick: () => setPasses(repeat, l.of + 1) }, "+"),
      );
    });
    // One line per step unless the reader asked for detail: where it is, and what happens.
    if (!detail && beat.kind !== "choice" && !(beat.kind === "moment" && story.guide)) {
      const step = beat.kind === "flow" ? beat.flow.steps[at.step - 1] : undefined;
      const placeId = step?.at ?? (beat.kind === "flow" ? beat.flow.steps[0]?.at : beat.kind === "moment" ? beat.at : null);
      const place = placeId ? world.entities.get(placeId) : null;
      const home = placeId ? homeOf(world, placeId) : null;
      const where = [String(cursor + 1), home && home !== placeId ? world.entities.get(home)?.raw.name : null, place?.raw.name ?? story.actor ?? "outside the code"].filter(Boolean).join(" · ");
      const says = beat.kind === "flow" ? (step ? step.raw.caption : beat.flow.raw.trigger) : beat.kind === "moment" ? beat.caption : "";
      add(
        foot,
        h(
          "div",
          { class: "story-where" },
          placeId ? h("button", { class: "story-at", title: "Show where this happens", onclick: () => api.reveal(placeId) }, where) : h("span", { class: "story-at" }, where),
          loops,
          step?.raw.condition && h("span", { class: "chip only-when", title: "This step does not always happen" }, step.raw.condition),
        ),
        h("p", { class: "story-caption" }, says),
      );
      return;
    }
    if (beat.kind === "flow") {
      const step = beat.flow.steps[at.step - 1];
      const via = step && step.via != null ? world.relationships[step.via] : null;
      const others = avenues(world, at);
      add(
        foot,
        h(
          "div",
          { class: "story-where" },
          loops,
          h("span", { class: "chip", title: beat.flow.raw.trigger }, beat.flow.raw.name),
          h("span", { class: "muted" }, at.step === 0 ? "what sets it off" : `step ${at.step} of ${beat.flow.steps.length}`),
          step &&
            h(
              "button",
              { class: "chip where", title: "Show where this happens", onclick: () => api.reveal(step.at) },
              `at ${world.entities.get(step.at)?.raw.name ?? step.at}`,
            ),
          step?.raw.condition && h("span", { class: "chip only-when", title: "This step does not always happen" }, step.raw.condition),
        ),
        h("p", { class: "story-caption" }, step ? step.raw.caption : beat.flow.raw.trigger),
        at.step === 0 && beat.caption && h("p", { class: "muted" }, beat.caption),
        // More about the step, as small tags: how it arrives, what it carries, the state it leaves, where the code is.
        step &&
          h(
            "div",
            { class: "story-tags" },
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
              const inStory = story && [...walk(story.beats)].some((b) => b.kind === "flow" && b.flow.id === flow.id);
              return h("button", { class: `chip avenue${inStory ? " in-story" : ""}`, title: `${flow.raw.trigger}\n${inStory ? "Later or earlier in this story." : "Leaves this story. You can come back."}`, onclick: () => follow(flow.id) }, `↪ ${flow.raw.name}`);
            }),
            others.length > 6 && h("span", { class: "muted", title: others.slice(6).map((f) => f.raw.name).join("\n") }, `and ${others.length - 6} more`),
          ),
      );
    } else if (beat.kind === "moment" && story.guide) {
      const place = beat.at ? world.entities.get(beat.at)?.raw.name : null;
      add(
        foot,
        h(
          "div",
          { class: "story-where" },
          h("span", { class: "chip", title: beat.edit ? "A change to make" : "A place to look" }, beat.edit ? "change" : "look"),
          place && h("span", { class: "muted" }, place),
        ),
        h("p", { class: "story-caption" }, beat.caption),
        beat.show && beat.show.source ? reference(api, beat.doc, beat.show) : null,
      );
    } else if (beat.kind === "moment") {
      add(
        foot,
        h("div", { class: "story-where" }, loops, h("span", { class: "chip", title: "Something that happens outside the code" }, story.actor ?? "outside the code")),
        h("p", { class: "story-caption" }, beat.caption),
      );
    } else if (beat.kind === "choice") {
      const taken = branchOf(beat, route);
      add(
        foot,
        h("div", { class: "story-where" }, loops, h("span", { class: "chip", title: "The story forks here" }, "which way?")),
        beat.caption && h("p", { class: "story-caption" }, beat.caption),
        h(
          "div",
          { class: "story-branches" },
          beat.branches.map((branch, i) =>
            h(
              "button",
              { class: "branch", "aria-pressed": String(i === taken), title: branch.beats.length ? "Follow this avenue" : "Nothing more happens on this avenue", onclick: () => (choose(beat, i), go(cursor + 1)) },
              h("strong", {}, branch.when),
              h("span", { class: "muted" }, branch.beats.length ? [...walk(branch.beats)].flatMap((b) => (b.kind === "flow" ? [b.flow.raw.name] : b.kind === "moment" ? [b.caption] : [])).slice(0, 3).join(" → ") : "nothing more"),
            ),
          ),
        ),
      );
    }
    if (beat.notes.length) {
      add(foot, h("ul", { class: "story-notes" }, beat.notes.map((n) => h("li", {}, h("span", { class: "chip" }, n.aspect), " ", n.text))));
    }
  }

  function closeStory(): void {
    setPlaying(false);
    lend(false);
    story = null;
    board = null;
    stops = [];
    cursor = -1;
    trail.length = 0;
    write({ flow: null, playing: false });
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
      window.clearTimeout(timer);
      watch?.disconnect();
      api.inset?.(0);
      window.removeEventListener("keydown", onKey, true);
      unsubscribe();
      panel.remove();
      tab.remove();
      root.classList.remove("has-stories", "stories-open");
      if (mounted === dock) mounted = null;
    },
    debug: () => ({ story, cursor, stops, board, detail }),
  };
  mounted = dock;

  // A link that already names a flow opens it here.
  if (store.state.flow) follow(store.state.flow.id, store.state.flow.step);
  else render();
  return dock;
}
