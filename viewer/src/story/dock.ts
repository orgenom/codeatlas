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
import { facets } from "../view/facets";
import {
  avenues,
  branchOf,
  emptyRoute,
  findStop,
  flowsIn,
  homeOf,
  layout,
  loneStory,
  MAX_PASSES,
  passesOf,
  reachOrder,
  routeTo,
  sequence,
  storiesOf,
  walk,
  type Beat,
  type Board,
  type Item,
  type Region,
  type Route,
  type Stop,
  type Story,
} from "./model";
import "./figures";
import "./story.css";

const SVG = "http://www.w3.org/2000/svg";
const LANE = 46;
const HEAD = 22;
const CAPSULE = 26;
/** Seconds each stop is held while playing. */
const HOLD = 2.6;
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
  debug(): { story: Story | null; cursor: number; stops: Stop[]; board: Board | null };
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

  let story: Story | null = null;
  let route: Route = emptyRoute();
  let stops: Stop[] = [];
  /** Index into `stops`. -1 is the overview, before anything has happened. */
  let cursor = -1;
  let board: Board | null = null;
  let playing = false;
  let timer = 0;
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
  const panel = h("section", { class: "stories surface", "aria-label": "Stories" }, head, body, foot);
  panel.hidden = true;
  root.append(tab, panel);
  root.classList.add("has-stories");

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

  function go(index: number): void {
    cursor = Math.max(-1, Math.min(stops.length - 1, index));
    if (cursor >= stops.length - 1 || stop()?.beat.kind === "choice") setPlaying(false); // a choice waits for the reader
    show();
    schedule();
  }

  function setPlaying(on: boolean): void {
    playing = on && Boolean(story) && cursor < stops.length - 1;
    schedule();
  }
  function schedule(): void {
    window.clearTimeout(timer);
    if (playing) timer = window.setTimeout(() => go(cursor + 1), HOLD * 1000);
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
    else if (event.key === " ") setPlaying(!playing), render();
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
    if (story) renderBoard();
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
      story && !story.lone && h("span", { class: "chip", title: flows.map((f) => f.raw.name).join("\n") }, `${flows.length} flows`),
      story && homes.size > 1 && h("span", { class: "chip", title: "Codebases this passes through" }, `${homes.size} codebases`),
      h("span", { class: "spacer" }),
      story && h("span", { class: "stories-progress", title: "Where you are" }, cursor < 0 ? "start" : `${cursor + 1} / ${stops.length}`),
      story && h("button", { class: "ghost", title: "Back to the start", "aria-label": "Back to the start", disabled: cursor < 0, onclick: () => go(-1) }, "⏮"),
      story && h("button", { class: "ghost", title: "Previous (Left arrow)", "aria-label": "Previous", disabled: cursor < 0, onclick: () => go(cursor - 1) }, "◀"),
      story &&
        h(
          "button",
          { class: "play", title: at?.beat.kind === "choice" ? "Play on down the avenue picked (Space)" : "Play from here (Space)", "aria-pressed": String(playing), disabled: cursor >= stops.length - 1, onclick: () => (setPlaying(!playing), playing && cursor < 0 ? go(0) : render()) },
          playing ? "⏸ Pause" : "▶ Play",
        ),
      story && h("button", { class: "ghost", title: "Next (Right arrow)", "aria-label": "Next", disabled: cursor >= stops.length - 1, onclick: () => go(cursor + 1) }, "▶"),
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

  function renderBoard(): void {
    if (!story) return;
    const at = stop();
    const open = at?.beat.kind === "flow" ? at.beat.path : null;
    board = layout(world, story, route, open);
    const top = Math.max(1, board.depth) * HEAD + 4;
    const height = top + board.lanes.length * LANE + 8;
    const y = (lane: number) => top + lane * LANE + LANE / 2;
    const color = (lane: number) => `var(--${LANE_COLORS[lane % LANE_COLORS.length]})`;
    const art = svg("svg", { class: "story-board", width: board.width, height, viewBox: `0 0 ${board.width} ${height}`, role: "img", "aria-label": story.name });

    board.lanes.forEach((_, i) => art.append(svg("rect", { class: `lane${i % 2 ? " odd" : ""}`, x: 0, y: top + i * LANE + 2, width: board!.width, height: LANE - 4, rx: 6 })));

    // Boxes, outermost first, so inner ones draw on top.
    for (const region of [...board.regions].sort((a, b) => a.depth - b.depth)) art.append(drawRegion(region, height));

    for (const link of board.links) {
      const [x1, y1, x2, y2] = [link.from.x, y(link.from.lane), link.to.x, y(link.to.lane)];
      const mid = (x1 + x2) / 2;
      art.append(svg("path", { class: `rail${link.dim ? " dim" : ""}`, d: `M ${x1} ${y1} C ${mid} ${y1} ${mid} ${y2} ${x2} ${y2}` }));
    }

    for (const item of board.items) art.append(item.dots ? drawOpenFlow(item, height, y, color) : drawItem(item, y, color));

    const labels = h(
      "div",
      { class: "story-lanes", style: `padding-top:${top}px` },
      board.lanes.map((lane, i) =>
        h(
          "button",
          {
            class: "story-lane",
            style: `height:${LANE}px;--lane:${color(i)}`,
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
    const focus = at && board.items.find((i) => i.beat.path === at.beat.path);
    const focusX = focus ? (focus.dots?.find((d) => d.step === at!.step)?.x ?? focus.x + focus.w / 2) : at ? (board.regions.find((r) => r.beat.path === at.beat.path)?.x ?? 0) : 0;
    queueMicrotask(() => (scroller.scrollLeft = Math.max(0, focusX - scroller.clientWidth / 2)));
  }

  function drawRegion(region: Region, height: number): SVGElement {
    const { beat } = region;
    const y0 = region.depth * HEAD + 2;
    const here = stop();
    const g = svg("g", { class: `region ${beat.kind}${region.dim ? " dim" : ""}${here?.beat.path === beat.path ? " current" : ""}` });
    g.append(svg("rect", { class: "region-box", x: region.x, y: y0, width: region.w, height: height - y0 - 3 - region.depth * 3, rx: 9 }));
    if (beat.kind === "repeat") {
      const passes = passesOf(beat, route);
      const on = here?.loops.find((l) => l.path === beat.path)?.pass ?? 0;
      const label = svg("text", { class: "region-label", x: region.x + 10, y: y0 + 15 }, region.label);
      label.append(tip(`Everything in this box happens again and again: ${beat.label}.${beat.caption ? `\n${beat.caption}` : ""}${notesText(beat)}`));
      g.append(label);
      let x = region.x + 18 + region.label.length * 7.1;
      for (let pass = 1; pass <= passes; pass++, x += 12) {
        const pip = svg("circle", { class: `pip${pass === on ? " on" : pass < on ? " done" : ""}`, cx: x + 5, cy: y0 + 11, r: 4.5 });
        pip.append(tip(`Pass ${pass} of ${passes}. Click to go to the start of this pass.`));
        const first = beat.beats[0];
        pip.addEventListener("click", () => {
          if (!first) return;
          const index = stops.findIndex((s) => s.loops.some((l) => l.path === beat.path && l.pass === pass));
          if (index >= 0) go(index);
        });
        g.append(pip);
      }
      for (const [text, delta, what] of [["−", -1, "One pass fewer"], ["+", 1, "One more pass"]] as const) {
        const button = svg("text", { class: "region-button", x: x + 6, y: y0 + 15 }, text);
        button.append(tip(`${what}. Playback goes round ${passes} time${passes === 1 ? "" : "s"}${beat.times ? `, and ${beat.times} is typical` : ""}.`));
        button.addEventListener("click", () => setPasses(beat, passes + delta));
        g.append(button);
        x += 16;
      }
      return g;
    }
    const glyph = svg("text", { class: "region-glyph", x: region.x + 3, y: y0 + 15 }, beat.kind === "choice" ? "◇" : "‖");
    glyph.append(tip(beat.kind === "choice" ? `One of these happens.${beat.caption ? `\n${beat.caption}` : ""}${notesText(beat)}\nClick a heading to take that avenue.` : `These happen at the same time.${beat.caption ? `\n${beat.caption}` : ""}${notesText(beat)}`));
    if (beat.kind === "choice") glyph.addEventListener("click", () => goTo(beat.path));
    g.append(glyph);
    region.columns.forEach((column, i) => {
      if (i) g.append(svg("path", { class: "column-line", d: `M ${column.x - 3} ${y0 + HEAD} V ${height - 8 - region.depth * 3}` }));
      const w = Math.min(column.w - 4, column.label.length * 6.4 + 18);
      const chip = svg(
        "g",
        { class: `column-chip${column.chosen ? " chosen" : ""}`, role: "button", tabindex: 0 },
        svg("rect", { x: column.x + 2, y: y0 + 3, width: w, height: 17, rx: 8.5 }),
        svg("text", { x: column.x + 11, y: y0 + 15 }, clip(column.label, Math.max(4, Math.floor((column.w - 20) / 6.4)))),
        tip(beat.kind === "choice" ? `${column.label}\n${column.chosen ? "The avenue being followed." : "Click to follow this avenue instead."}` : `${column.label}\nRuns alongside the others.`),
      );
      if (beat.kind === "choice") chip.addEventListener("click", () => choose(beat, column.index));
      g.append(chip);
    });
    return g;
  }

  function drawItem(item: Item, y: (lane: number) => number, color: (lane: number) => string): SVGElement {
    const { beat } = item;
    const here = stop();
    const cy = y(item.lane);
    const g = svg("g", { class: `beat ${beat.kind}${item.dim ? " dim" : ""}${here?.beat.path === beat.path ? " current" : ""}`, role: "button", tabindex: 0, style: `--lane:${color(item.lane)}` });
    for (const lane of item.touches) {
      g.append(svg("path", { class: "touch-line", d: `M ${item.x + item.w / 2} ${cy} V ${y(lane)}` }), svg("circle", { class: "touch", cx: item.x + item.w / 2, cy: y(lane), r: 4.5, style: `--lane:${color(lane)}` }));
    }
    g.append(svg("rect", { class: "capsule", x: item.x, y: cy - CAPSULE / 2, width: item.w, height: CAPSULE, rx: CAPSULE / 2 }));
    g.append(svg("text", { class: "beat-label", x: item.x + item.w / 2, y: cy + 4, "text-anchor": "middle" }, clip(item.label, 34)));
    g.append(
      tip(
        beat.kind === "flow"
          ? `${beat.flow.raw.name}\n${beat.flow.raw.trigger}${beat.caption ? `\n${beat.caption}` : ""}\n${beat.flow.steps.length} steps. Click to step through it.${notesText(beat)}`
          : `${beat.caption}\nThis happens outside the code.${notesText(beat)}`,
      ),
    );
    g.addEventListener("click", () => goTo(beat.path));
    return g;
  }

  function drawOpenFlow(item: Item, height: number, y: (lane: number) => number, color: (lane: number) => string): SVGElement {
    const beat = item.beat as Extract<Beat, { kind: "flow" }>;
    const here = stop();
    const y0 = item.depth * HEAD + 2;
    const g = svg("g", { class: `open-flow${item.dim ? " dim" : ""}`, style: `--lane:${color(item.lane)}` });
    g.append(svg("rect", { class: "open-box", x: item.x, y: y0, width: item.w, height: height - y0 - 3 - item.depth * 3, rx: 9 }));
    const title = svg("text", { class: "open-title", x: item.x + 10, y: y0 + 15 }, clip(item.label, Math.floor((item.w - 16) / 6.4)));
    title.append(tip(`${beat.flow.raw.name}\n${beat.flow.raw.trigger}${beat.flow.raw.summary ? `\n${beat.flow.raw.summary}` : ""}`));
    g.append(title);
    const dots = item.dots!;
    g.append(svg("path", { class: "open-line", d: dots.map((d, i) => `${i ? "L" : "M"} ${d.x} ${y(d.lane)}`).join(" ") }));
    for (const dot of dots) {
      const step = beat.flow.steps[dot.step - 1];
      const current = here?.beat.path === beat.path && here.step === dot.step;
      const done = here?.beat.path === beat.path && here.step > dot.step;
      const d = svg(
        "g",
        { class: `dot${current ? " current" : done ? " done" : ""}${dot.conditional ? " conditional" : ""}`, role: "button", tabindex: 0, style: `--lane:${color(dot.lane)}` },
        svg("circle", { cx: dot.x, cy: y(dot.lane), r: 10 }),
        svg("text", { x: dot.x, y: y(dot.lane) + 4, "text-anchor": "middle" }, dot.step === 0 ? "▸" : String(dot.step)),
        tip(step ? `${dot.step}. ${step.raw.caption}${step.raw.condition ? `\n${step.raw.condition}` : ""}\nAt ${world.entities.get(step.at)?.raw.name ?? step.at}` : `What sets it off: ${beat.flow.raw.trigger}`),
      );
      d.addEventListener("click", () => goTo(beat.path, dot.step));
      g.append(d);
    }
    return g;
  }

  const notesText = (beat: Beat) => (beat.notes.length ? `\n${beat.notes.map((n) => `${n.aspect}: ${n.text}`).join("\n")}` : "");

  function renderFoot(): void {
    clear(foot);
    foot.hidden = !story;
    if (!story) return;
    const at = stop();
    if (!at) {
      add(
        foot,
        h("p", { class: "story-caption" }, story.summary ?? "Press Play, or pick anything on the board."),
        h("p", { class: "muted" }, "▶ plays from the start. Every capsule, dot, box heading and lane can be clicked. Left and Right step, Space plays."),
      );
      return;
    }
    const { beat } = at;
    const loops = at.loops.map((l) => h("span", { class: "chip loop", title: `Inside the loop "${l.label}"` }, `↻ ${l.pass} of ${l.of}`));
    if (beat.kind === "flow") {
      const step = beat.flow.steps[at.step - 1];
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
      const wanted = id == null ? null : (stories.find((s) => s.id === id) ?? (id.startsWith("flow:") ? world.flows.find((f) => f.id === id.slice(5)) : null));
      if (wanted) openStory("beats" in wanted ? wanted : loneStory(wanted));
      else render();
    },
    close() {
      closeStory();
      panel.hidden = true;
      root.classList.remove("stories-open");
      render();
    },
    destroy() {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKey, true);
      unsubscribe();
      panel.remove();
      tab.remove();
      root.classList.remove("has-stories", "stories-open");
      if (mounted === dock) mounted = null;
    },
    debug: () => ({ story, cursor, stops, board }),
  };
  mounted = dock;

  // A link that already names a flow opens it here.
  if (store.state.flow) follow(store.state.flow.id, store.state.flow.step);
  else render();
  return dock;
}
