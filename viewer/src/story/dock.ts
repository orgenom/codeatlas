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
// This file puts the dock together: which story is open, how it is told, and what
// opens and closes it. Each piece is in story/dock/: where the reader is (reader),
// moving through the story (ride), what is drawn over the map (overMap, forkCard)
// and in the dock (head, picker, boardArt, foot). They share story/dock/desk.ts.
import type { World } from "../atlas/world";
import type { Api } from "../ui/api";
import { clear, h } from "../ui/dom";
import { onEscape } from "../ui/escape";
import { onSpaceTap } from "../ui/spaceTap";
import type { ViewState } from "../view/state";
import { levels, openLevel, openToLevel } from "../view/visible";
import { conditionOf } from "./branches";
import { BoardArt } from "./dock/boardArt";
import type { Desk } from "./dock/desk";
import { Foot } from "./dock/foot";
import { ForkCard } from "./dock/forkCard";
import { Head } from "./dock/head";
import { OverMap } from "./dock/overMap";
import { Picker } from "./dock/picker";
import { Reader, sentenceOf } from "./dock/reader";
import { recall, remember } from "./dock/remember";
import { Ride } from "./dock/ride";
import { LentFilter, storyFacet } from "./dock/storyFacet";
import type { Reading, StoryDock } from "./dock/types";
import "./figures";
import { branchOf, findStop, flowsIn, guidesOf, loneStory, storiesOf, walk, type Route, type Story } from "./model";
import { MOTION } from "./motion";
import { pace } from "./pace";
import { reasonOf } from "./reason";
import { mountStage, type Stage } from "./stage";
import "./story.css";

export type { Reading, StoryDock };

let mounted: StoryDock | null = null;
/** The dock of the atlas on screen, if any. */
export const storyDock = (): StoryDock | null => mounted;

export function mountStories(root: HTMLElement, api: Api): StoryDock {
  mounted?.destroy();
  const dock = new Dock(root, api);
  mounted = dock;
  // A link that already names a flow opens it here.
  const { flow } = api.store.state;
  if (flow) dock.follow(flow.id, flow.step);
  else dock.render();
  return dock;
}

class Dock implements StoryDock, Desk {
  readonly world: World;
  readonly stories: Story[];
  readonly guides: Story[];
  readonly trail: { story: Story; route: Route; cursor: number }[] = [];

  readonly reader = new Reader(this);
  readonly ride = new Ride(this);
  readonly map = new OverMap(this);
  readonly fork = new ForkCard(this);
  readonly head = new Head(this);
  readonly foot = new Foot(this);
  readonly board = new BoardArt(this);
  readonly picker = new Picker(this);
  readonly stage: Stage;

  private readonly tab = h("button", { class: "stories-tab surface", title: "Step through what happens: stories, and every single flow", onclick: () => this.open() });
  readonly body = h("div", { class: "stories-body" });
  // Title and controls, then the chapter being read, then the blueprint it sits on.
  readonly panel = h("section", { class: "stories surface", "aria-label": "Stories" }, this.head.el, this.foot.el, this.body);

  /** Stories and single flows are told as scenes when MOTION.play says so; guides never are. */
  scenic = false;
  detail = recall("detail") === "1";
  folded = recall("folded") === "1";
  /** The dock height the last scene shot was taken for. */
  private shotInset = 0;
  private readonly filter: LentFilter;
  /** Whether the side panel was open before a story closed it. Given back when the story closes. */
  private panelBefore: boolean | null = null;
  /** True while the dock is writing view state, so its own writes are not read back as the reader's. */
  private syncing = false;
  /** Told after every redraw (story/host.ts). */
  private readonly listeners = new Set<() => void>();
  /** What to undo when the dock goes. */
  private readonly drops: (() => void)[] = [];

  constructor(
    readonly root: HTMLElement,
    readonly api: Api,
  ) {
    const { world, store } = api;
    this.world = world;
    this.stories = storiesOf(world);
    this.stories.forEach((_, i) => storyFacet(i));
    this.guides = guidesOf(world);
    this.filter = new LentFilter(api, (patch) => this.write(patch));
    const how = recall("play");
    if (how === "scenes" || how === "stops") MOTION.play = how;

    this.panel.hidden = true;
    // Over the map, under everything else.
    root.prepend(this.map.el);
    // Scenes are drawn over the map by the stage; the dock shows its bar and its card.
    this.stage = mountStage(root, api, {
      changed: () => this.render(),
      // The first Play opens the map to its deepest level, where the story's places are, as a ride's start does.
      starting: () => {
        if (openLevel(world, store.state.open) < levels(world)) this.write({ open: openToLevel(world, levels(world)) });
      },
    });
    root.append(this.tab, this.panel, this.fork.el);
    root.classList.add("has-stories");
    this.panel.classList.toggle("is-folded", this.folded);

    if (typeof ResizeObserver !== "undefined") {
      const watch = new ResizeObserver(() => {
        this.report();
        if (this.reader.story && !this.scenic && !this.panel.hidden && !this.folded) this.board.render();
      });
      watch.observe(this.panel);
      this.drops.push(() => watch.disconnect());
    }
    this.drops.push(store.subscribe((state, changed) => changed.has("flow") && this.flowChanged(state.flow)));
    const onKey = (event: KeyboardEvent) => this.pressed(event);
    window.addEventListener("keydown", onKey, true);
    this.drops.push(
      () => window.removeEventListener("keydown", onKey, true),
      // Space plays and pauses on a tap, so Space held while scrolling can slide the board (see spaceTap).
      onSpaceTap({ active: () => !!this.reader.story && !this.panel.hidden, run: () => (this.scenic ? this.stage.toggle() : this.ride.toggle()) }),
      // Esc closes the dock, story and all, the way its tab opened it (escape.ts: after menus and trays).
      onEscape({ name: "stories", layer: "dock", el: this.panel, isOpen: () => !this.panel.hidden, close: () => this.close() }),
    );
  }

  // -- opening and closing ---------------------------------------------------------------

  open(id?: string): void {
    this.panel.hidden = false;
    this.root.classList.add("stories-open");
    const story = id == null ? null : this.find(id);
    if (story) this.openStory(story);
    else this.render();
  }

  private find(id: string): Story | null {
    const named = this.stories.find((s) => s.id === id) ?? this.guides.find((g) => g.id === id);
    if (named) return named;
    const flow = id.startsWith("flow:") ? this.world.flows.find((f) => f.id === id.slice(5)) : null;
    return flow ? loneStory(flow) : null;
  }

  close(): void {
    this.closeStory();
    this.panel.hidden = true;
    this.root.classList.remove("stories-open");
    this.render();
    this.report();
  }

  destroy(): void {
    this.ride.halt();
    this.map.stop();
    this.stage.destroy();
    this.api.inset?.(0);
    for (const drop of this.drops) drop();
    this.listeners.clear();
    for (const el of [this.panel, this.tab, this.map.el, this.fork.el]) el.remove();
    this.root.classList.remove("has-stories", "stories-open");
    if (mounted === this) mounted = null;
  }

  /** `stepped` opens it stop by stop whatever the knob says: a flow started or stepped from elsewhere is at a step. */
  openStory(story: Story, at = -1, keepTrail = false, stepped = false): void {
    const { reader, ride, map, stage, api } = this;
    if (!keepTrail) this.trail.length = 0;
    ride.halt();
    this.filter.giveBack();
    reader.take(story);
    this.panel.hidden = false;
    this.tab.hidden = true;
    this.root.classList.add("stories-open");
    if (this.panelBefore == null) this.panelBefore = api.store.state.panel;
    // Keep only what the open story touches solid.
    const index = story.lone ? -1 : this.stories.indexOf(story);
    if (index >= 0) this.filter.take(index);
    map.start();
    this.scenic = !stepped && this.scenesFor(story);
    if (this.scenic) {
      map.setReason(null);
      this.write({ flow: null, selection: null, playing: false, panel: false });
      api.storyRoutes?.([]);
      stage.open(story, reader.route, reader.personOf());
      return this.render();
    }
    stage.close();
    // A lone flow's overview is its trigger, where the scene lights the whole route.
    ride.go(story.lone && at < 0 ? 0 : at);
  }

  closeStory(): void {
    this.ride.halt();
    this.filter.giveBack();
    this.reader.take(null);
    this.trail.length = 0;
    this.map.setReason(null);
    this.map.stop();
    this.stage.close();
    this.scenic = false;
    this.write({ flow: null, playing: false, ...(this.panelBefore != null ? { panel: this.panelBefore } : {}) });
    this.panelBefore = null;
    this.render();
  }

  follow(flowId: string, step = 0): void {
    const { story, route, cursor } = this.reader;
    const inStory = story && [...walk(story.beats)].find((b) => b.kind === "flow" && b.flow.id === flowId);
    if (inStory && !this.scenic) return this.ride.goTo(inStory.path, step);
    const flow = this.world.flows.find((f) => f.id === flowId);
    if (!flow) return;
    if (story) this.trail.push({ story, route, cursor });
    // Started from the map, the bar or a link, it is at a step: walked stop by stop, so the step can be shared and restored.
    this.openStory(loneStory(flow), step, true, true);
  }

  back(): void {
    const prior = this.trail.pop();
    if (!prior) return;
    this.openStory(prior.story, -1, true);
    this.reader.route = prior.route;
    this.reader.resequence();
    this.ride.go(prior.cursor);
  }

  scenesFor(story: Story): boolean {
    return MOTION.play === "scenes" && !story.guide && flowsIn(story).length > 0;
  }

  tell(how: "scenes" | "stops"): void {
    MOTION.play = how;
    remember("play", how);
    this.picker.forget();
    if (this.reader.story) this.openStory(this.reader.story, -1, true);
    else this.render();
  }

  // -- the reader's hand -------------------------------------------------------------------

  play(): void {
    if (this.scenic) return this.stage.play();
    if (!this.ride.playing) this.ride.toggle();
  }

  pause(): void {
    if (this.scenic) return this.stage.pause();
    if (this.ride.playing) this.ride.toggle();
  }

  step(direction: 1 | -1): void {
    const mover = this.scenic ? this.stage : this.ride;
    if (direction > 0) mover.next();
    else mover.prev();
  }

  chapter(index: number): void {
    if (this.scenic) return this.stage.go(index);
    this.ride.halt();
    this.ride.to(index);
    this.render();
  }

  seekScene(index: number, t: number): void {
    this.stage.seek(index, t);
  }

  rehearse(how: { go: number } | { ride: number; at?: number }): void {
    if ("go" in how) return this.ride.go(how.go);
    if (how.at == null || !this.reader.board) return this.ride.to(how.ride);
    this.ride.from(how.ride, how.at);
  }

  reframe(): void {
    if (this.scenic) return this.stage.reframe();
    // The uncovering at a story's start is itself the map changing: it frames the first chapter as it goes.
    if (!this.ride.uncovering) this.ride.reframe();
  }

  setDetail(on: boolean): void {
    this.detail = on;
    remember("detail", on);
    this.render();
  }

  setFolded(on: boolean): void {
    this.folded = on;
    this.panel.classList.toggle("is-folded", on);
    remember("folded", on);
    this.render();
  }

  private pressed(event: KeyboardEvent): void {
    const target = event.target as HTMLElement;
    if (!this.reader.story || this.panel.hidden || /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowRight") this.step(1);
    else if (event.key === "ArrowLeft") this.step(-1);
    else if (event.key === "ArrowDown" && !this.scenic) this.ride.setOpened(true);
    else if (event.key === "ArrowUp" && !this.scenic) this.ride.setOpened(false);
    else return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  /** The reader started, stepped or stopped a flow somewhere else. */
  private flowChanged(flow: ViewState["flow"]): void {
    if (this.syncing || (this.scenic && !flow)) return;
    const { reader, ride, map } = this;
    const here = reader.stop();
    if (!flow) {
      if (here?.beat.kind !== "flow") return;
      ride.halt();
      reader.cursor = -1;
    } else if (here?.beat.kind === "flow" && here.beat.flow.id === flow.id) {
      const index = findStop(reader.stops, here.beat.path, flow.step, reader.cursor - here.step);
      if (index >= 0) reader.cursor = index;
      ride.halt(); // stepped from somewhere else (the bar, the scene): that is by hand too
    } else {
      return this.follow(flow.id, flow.step);
    }
    map.paintRoutes();
    this.render();
  }

  // -- drawing -----------------------------------------------------------------------------

  write(patch: Partial<ViewState>): void {
    this.syncing = true;
    this.api.store.set(patch);
    this.api.store.flush();
    this.syncing = false;
  }

  render(): void {
    const { root, panel, tab, body, world, stories, reader, map, fork, foot } = this;
    // The page around an embed may fold its corner controls away while a story plays (ui/embedFrame.ts).
    root.classList.toggle("story-playing", this.ride.playing);
    const counts = `${stories.length ? `${stories.length} ${stories.length === 1 ? "story" : "stories"} · ` : ""}${world.flows.length} flows`;
    tab.textContent = `▸ Stories · ${counts}`;
    tab.hidden = !panel.hidden || world.flows.length === 0;
    if (panel.hidden) {
      fork.el.hidden = true;
      return this.notify();
    }
    panel.classList.toggle("is-opened", reader.opened);
    panel.classList.toggle("is-scenic", this.scenic && Boolean(reader.story));
    if (reader.story && this.scenic) {
      root.classList.toggle("story-playing", this.stage.reading()?.playing ?? false);
      this.head.renderScenes();
      clear(body);
      this.stage.drawBar(body);
      clear(foot.el);
      foot.el.hidden = false;
      this.stage.drawCard(foot.el);
      map.clearPlaces();
      fork.el.hidden = true;
      return this.notify();
    }
    this.head.render();
    clear(body);
    if (reader.story) this.board.render();
    else this.picker.render();
    foot.render();
    map.nameSpot();
    map.placeStations();
    fork.render();
    this.notify();
  }

  /**
   * The scene frames what happens in the part of the screen this dock leaves free.
   * A dock the page has hidden (an embed whose page draws the story, story/host.ts) leaves the whole scene free.
   */
  private report(): void {
    const { root, panel } = this;
    const inset = panel.hidden || !panel.getClientRects().length ? 0 : Math.max(0, root.getBoundingClientRect().bottom - panel.getBoundingClientRect().top);
    root.style.setProperty("--story-dock", `${Math.round(inset)}px`);
    this.api.inset?.(inset);
    if (this.scenic && Math.abs(inset - this.shotInset) > 4) {
      this.shotInset = inset;
      this.stage.resized();
    }
  }

  // -- saying where the reader is -------------------------------------------------------------

  notify(): void {
    for (const listener of this.listeners) listener();
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  reading(): Reading | null {
    const { reader, ride, world } = this;
    const { story, board } = reader;
    if (!story || !board) return null;
    const named = { id: story.id, name: story.name, summary: story.summary, actor: story.actor };
    const told = this.scenic ? this.stage.reading() : null;
    if (told) {
      // A page that draws the story itself (story/host.ts) reads scenes as its chapters.
      return {
        story: named,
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
    const p = reader.overview() ? -1 : reader.chapterIndex();
    const now = board.parts[p];
    const at = reader.stop();
    const asked = ride.asking ? reader.stops[ride.asking.at] : undefined;
    const there = asked ? reasonOf(world, asked) : null;
    return {
      story: named,
      told: "stops",
      chapters: board.parts.map((part) => ({ label: part.label, kind: part.kind, pass: part.pass ? `${part.pass.label} · pass ${part.pass.pass} of ${part.pass.of}` : null, stops: part.keys.length })),
      chapter: p,
      stop: now ? Math.max(0, now.keys.indexOf(reader.cursor)) : 0,
      stops: now?.keys.length ?? 0,
      caption: p < 0 || !at ? (story.summary ?? story.name) : sentenceOf(at) || now!.label,
      reason: this.map.reason,
      fork:
        now?.kind === "choice" && at?.beat.kind === "choice"
          ? { ways: reader.waysHere().map((w) => ({ when: w.when, what: w.what, why: w.why, chapters: w.chapters })), taken: branchOf(at.beat, reader.route), waiting: ride.waiting }
          : null,
      ask: asked ? { to: there?.to ?? "the next step", why: there?.written ? there.text : null, when: conditionOf(asked) ?? "" } : null,
      playing: ride.playing,
      seconds: reader.storySeconds(board, reader.stops) / pace.speed,
    };
  }

  debug(): ReturnType<StoryDock["debug"]> {
    const { story, cursor, stops, board, opened } = this.reader;
    return { story, cursor, stops, board, part: this.reader.chapterIndex(), opened, detail: this.detail, scenic: this.scenic, stage: this.stage.debug() };
  }
}
