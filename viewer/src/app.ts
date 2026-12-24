// The app: wires the host, the world, view state, the scene and the UI.
// Data flows one way. Controls change view state, a change composes a new
// frame, and the scene and UI draw it.
import { knobs } from "./knobs";
import { onSpaceTap } from "./ui/spaceTap";
import { openOverlays } from "./ui/escape";
import { health } from "./view/health";
import { loading, megabytes } from "./ui/loading";
import { parseAtlas, type Problem } from "./atlas/load";
import { mountLive } from "./live";
import { mountStories, storyDock } from "./story/dock";
import { mountStoryHost } from "./story/host";
import { mountEmbedLook } from "./ui/embedLook";
import { mountStructures } from "./structures";
import { loadOverlay } from "./atlas/overlay";
import { World } from "./atlas/world";
import { dropped, overlayName, type AtlasFile, type Host, type OverlayFile } from "./host";
import "./xray";
import { applyLens, lensesOf, mountTeam } from "./team";
// After the team's own, so panel sections and layers keep their order.
import { mountChanges } from "./changes";
import "./layout/strategies";
import { clearPins, emptySidecar, pinCount, pinsFor, readSidecar, savedLayout, setPin, viewToSave, isLink, type Sidecar } from "./layout/sidecar";
import { getChosenAspect, strategies } from "./layout/types";
import { SMALL } from "./circuit/small";
import { BOARD } from "./view/board";
import { cameras } from "./scene/cameras";
import { isPhone } from "./scene/graphics";
import { SceneView, type Pick as Ref } from "./scene/SceneView";
import { shapes } from "./shapes";
import type { LookContext } from "./style/looks";
import { themes, withOverrides, type Theme } from "./style/themes";
import type { Api } from "./ui/api";
import { createChrome, type CardSpot, type Chrome } from "./ui/chrome";
import { mountGraphicsNotice, noGraphics, UNAVAILABLE, unavailableHelp } from "./ui/graphicsNotice";
import { describer, type Action } from "./ui/describe";
import { affordance, insideXray, isGround } from "./ui/affordance";
import { opensTo } from "./xray/styles";
import { refKey } from "./scene/dataref";
import { tabRequest, refreshPanel } from "./ui/panel";
import "./ui/glance";
import { counts, facet } from "./view/facets";
import { History } from "./view/history";
import { compose, warm, type ComposeOptions, type Frame, type LayoutCache } from "./view/compose";
import { RouteService } from "./layout/routeService";
import { initialState, Store, type Selection, type ViewState } from "./view/state";
import { decodeView, encodeView } from "./view/url";
import { defaultOpen, levelNames, levels, openLevel, openToLevel, reveal } from "./view/visible";
import { planCounts, REVEAL, revealPlan, wantsReveal } from "./view/reveal";
import { Vocab } from "./vocab/vocab";
import { pace } from "./story/pace";
import { eyeOf } from "./scene/eye";
import { zoomOpen } from "./view/zoomOpen";
import { planOf } from "./circuit/floorplan";
import { treeOf } from "./view/layoutInput";
import { readCovers } from "./ui/covers";
import { isEmbedded } from "./ui/embed";
import { depthBudget, FIRST, openingLayout, uprightAspect } from "./view/firstView";
import { lookByHand, useLayoutLook } from "./scene/look";
import { later, notLater } from "./ui/later";
import { isDetailsKey } from "./keys";
import { DEFAULT_FIT } from "./scene/framing";
import { frameSignature } from "./view/signature";

/** Seconds each step stays up during autoplay. Slow on purpose: the point is to follow along. */
/** View state keys that are saved with the sidecar because they are preferences, not a place. */
/** Marks a saved camera as chosen since the map camera became the default; see where the sidecar is read. */
const CAMERAS_VERSION = 2;
const PREFERENCES = ["strategy", "theme", "labels", "edges", "motion", "camera", "quality", "stats"] as const;
/** View state keys that make up "where the reader is", for back and forward. Not "time": a drag along the timeline would fill back and forward with every stop it passed. */
const PLACE = ["open", "selection", "lenses", "flow", "tierCap", "colorBy", "sizeBy", "baseBy", "filter", "trace", "show", "hide", "isolate", "xray", "role"] as const;

type Place = { state: Pick<ViewState, (typeof PLACE)[number]>; pose: ReturnType<SceneView["pose"]> | null };
const placeKey = (p: Place) =>
  JSON.stringify(PLACE.map((k) => (p.state[k] instanceof Set ? [...(p.state[k] as Set<string>)].sort() : k === "flow" ? (p.state.flow?.id ?? null) : p.state[k])));

/** A link that sets any of these points somewhere, and the opening reveal leaves it alone. */
const STEERED = ["open", "selection", "flow", "trace", "isolate", "xray"] as const;

/** From this many links on, dependency health is worked out while the loading bar is still up. */
const HEALTH_AHEAD_FROM = 20000;
/** Changes that can bring a panel over the map, or pick something else to keep clear of one. */
const COVERING = ["selection", "panel", "outline", "show", "colorBy"] as const;
/** The two things a link joins, as drawn. */
const endsOf = (frame: Frame | null, key: string): string[] => {
  const link = frame?.bundles.find((b) => b.key === key);
  return link ? [link.a, link.b] : [];
};

export class App {
  private readonly chrome: Chrome;
  private readonly sceneHost: HTMLElement;
  private scene: SceneView | null = null;
  private vocab: Vocab;
  private world: World | null = null;
  private store: Store | null = null;
  private files: AtlasFile[] = [];
  private problems: Problem[] = [];
  private sidecar: Sidecar = emptySidecar();
  private frame: Frame | null = null;
  private cache: LayoutCache = { version: 0 };
  /** Routes big scenes in a worker, so an explode step does not stop the page. */
  private readonly routeService = new RouteService();
  private initialOpen = new Set<string>();
  private playTimer = 0;
  private saveTimer = 0;
  private api: Api | null = null;
  private statsEl: HTMLElement | null = null;
  private statsTimer = 0;
  /** Zoom opens zones (view/zoomOpen.ts): what it has opened, the pose it last looked from, and whether a change is its own. */
  private zoom = { timer: 0, opened: new Set<string>(), pose: "", still: 0, own: false };
  private history = new History<Place>((a, b) => placeKey(a) === placeKey(b));
  private restoring = false;
  private pointer = { x: 0, y: 0 };
  /** Where the last press in the scene landed, so a click's card stands beside it. */
  private pressed = { x: 0, y: 0 };
  /** How much of the scene's bottom a panel covers, kept so a rebuilt scene knows too. */
  private insetBottom = 0;
  /** The opening reveal while it runs (view/reveal.ts): `own` is set while it changes the view itself. */
  private revealing: { own: boolean; stop: (finish: boolean) => void } | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly host: Host,
  ) {
    this.vocab = host.vocab ? new Vocab(host.vocab) : Vocab.core();
    this.sceneHost = document.createElement("div");
    this.sceneHost.className = "scene";
    root.append(this.sceneHost);
    this.chrome = createChrome(root);
    this.bindGlobal();
    this.bindInfoKey();
  }

  async start(pluginFailures: string[] = []): Promise<void> {
    this.applyTheme(this.theme("dark"));
    try {
      const file = await this.host.initialAtlas();
      if (file) await this.open(file);
      else this.showWelcome([]);
    } catch (error) {
      loading.hide();
      this.showWelcome([{ severity: "error", pointer: "/", message: String(error instanceof Error ? error.message : error) }]);
    }
    for (const failure of pluginFailures) this.chrome.toast(failure);
  }

  // -- opening ----------------------------------------------------------------------

  private showWelcome(problems: Problem[], fileName?: string): void {
    loading.hide();
    this.chrome.welcome({
      problems,
      fileName,
      onOpenFile: () => this.pickFile(),
      onExample:
        this.host.kind === "static"
          ? async () => {
              const url = new URL("examples/tiny.atlas.json", location.href).href;
              const response = await fetch(url);
              await this.open({ text: await response.text(), url, name: "tiny.atlas.json" });
            }
          : undefined,
    });
  }

  private lookContext(theme: Theme): LookContext {
    return { vocab: this.vocab, theme, hasBuilder: (name) => shapes.has(name) };
  }

  private theme(name: string): Theme {
    const tokens = this.world?.root?.atlas.theme?.tokens as Record<string, unknown> | undefined;
    return withOverrides(themes.getOr(name, "dark"), tokens);
  }

  async open(file: AtlasFile): Promise<void> {
    // Each slow step is named on the loading bar before it starts: a big atlas keeps the page busy for seconds.
    await loading.step("Reading and checking the atlas", 0.2, megabytes(file.text.length));
    const loaded = parseAtlas(file.text);
    if (!loaded.atlas) {
      this.showWelcome(loaded.problems, file.name);
      return;
    }
    this.chrome.welcome(null);
    this.files = [file];
    this.problems = [...this.host.diagnostics, ...loaded.problems];
    this.sidecar = readSidecar(await this.host.loadSidecar(file).catch(() => ({})));
    this.cache = { version: 0 };

    const atlas = loaded.atlas;
    const saved = (this.sidecar.view ?? {}) as Partial<ViewState>;
    const preferences: Partial<ViewState> = {};
    if (themes.has(atlas.theme?.name)) preferences.theme = atlas.theme!.name!;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) preferences.motion = false;
    // A "factory" saved before circuit became the default (no `layouts: 2`) was the old default, not a choice.
    // An embed opens in circuit unless its address or a saved pick names a layout (view/firstView.ts).
    const opening = openingLayout({ atlas: atlas.layout?.strategy, saved: savedLayout(this.sidecar.view), asked: new URLSearchParams(location.search).get("layout"), embedded: isEmbedded(), has: (name) => strategies.has(name) });
    if (opening) preferences.strategy = opening;
    // What the address asks for holds for this visit; it is not the reader's choice, so it is never saved as one.
    this.lent.clear();
    const address = new URLSearchParams(location.search);
    if (opening && opening === address.get("layout")) this.lent.add("strategy");
    this.linked = isLink(location.search, location.hash);
    if (typeof saved.theme === "string" && themes.has(saved.theme)) preferences.theme = saved.theme;
    if (saved.labels === "off" || saved.labels === "few" || saved.labels === "more") preferences.labels = saved.labels;
    if (saved.edges === "all" || saved.edges === "focus") preferences.edges = saved.edges;
    if (typeof saved.motion === "boolean") preferences.motion = saved.motion;
    // Every save wrote the camera, so "free" from before the map camera (round 13) was the old default,
    // not a choice: only a camera saved since then (cameras: 2) is kept.
    const chosen = (saved as { cameras?: unknown }).cameras === CAMERAS_VERSION || saved.camera !== "free";
    if (typeof saved.camera === "string" && cameras.has(saved.camera) && chosen) preferences.camera = saved.camera;
    if (saved.quality === "auto" || saved.quality === "sharp" || saved.quality === "fast") preferences.quality = saved.quality;
    // What the reader switched off in the Show tray is kept with the atlas, as a list.
    const hide = (saved as { hide?: unknown }).hide;
    if (Array.isArray(hide)) preferences.hide = new Set(hide.filter((k): k is string => typeof k === "string"));
    if (typeof saved.stats === "boolean") preferences.stats = saved.stats;
    // `?stats=1`: the frame rate readout from the start, for checking a phone that has no developer tools at hand.
    if (address.get("stats") === "1") {
      preferences.stats = true;
      this.lent.add("stats");
    }

    const state = initialState(preferences);
    this.keptView = JSON.stringify(this.viewNow(state));
    loading.tone(themes.getOr(state.theme, "dark").dark !== false);
    const count = (n: number, one: string) => `${n.toLocaleString("en")} ${one}${n === 1 ? "" : "s"}`;
    const size = `${count(atlas.entities.length, "part")}, ${count(atlas.relationships?.length ?? 0, "link")}`;
    await loading.step("Building the model", 0.4, size);
    const world = new World(this.lookContext(withOverrides(themes.getOr(state.theme, "dark"), atlas.theme?.tokens as Record<string, unknown>)));
    // The board shape saved beside the atlas holds as if the atlas pinned it, until a re-run writes it in (`keepAspect`).
    if (atlas.layout?.aspect == null && this.sidecar.aspect != null) atlas.layout = { ...atlas.layout, aspect: this.sidecar.aspect };
    // A phone held upright gets a board planned upright. It holds for this visit only: a given aspect is never saved.
    const upright = uprightAspect({ phone: isPhone(), width: window.innerWidth, height: window.innerHeight, dragged: pinCount(this.sidecar) });
    if (upright != null) atlas.layout = { ...atlas.layout, aspect: upright };
    world.addDoc(atlas, { url: file.url });
    // Numbers that go stale faster than the atlas (git history) live in a file beside it.
    // One that does not fit its schema is left out, and the problems say why.
    const files: OverlayFile[] = this.host.overlays
      ? await this.host.overlays(file)
      : [
          await this.host.overlay(file).then(
            (value) => ({ name: overlayName(file.name), value }),
            (error: unknown) => ({ name: overlayName(file.name), error: error instanceof Error ? error.message : String(error) }),
          ),
        ];
    for (const found of files) {
      if (found.error != null) {
        this.problems.push({ severity: "warning", pointer: found.name, message: `The overlay was left out. ${found.error}` });
        continue;
      }
      if (found.value == null) continue;
      const loaded = loadOverlay(found.value, found.name, (id) => world.entities.has(id));
      this.problems.push(...loaded.problems);
      if (loaded.overlay) world.applyOverlay(loaded.overlay);
    }
    this.world = world;
    this.revealing?.stop(false);
    const fromLink = this.validView(decodeView(location.hash));
    // `?reveal=1` opens on the closed system and unfolds it to the deepest level (view/reveal.ts), unless the link
    // already points somewhere, or the reader asked for less motion. The deepest level is then the view the hash is
    // written against, so the address stays short once the reveal is over.
    const revealed = wantsReveal() && state.motion && !STEERED.some((k) => fromLink[k] != null) && levels(world) > 0;
    // How much opens on load (view/firstView.ts): a fixed budget, or one from the free screen; containers that hide where work
    // enters, where data lives, what is outside and who uses it first. Only what is open depends on the screen, never a position.
    const screen = this.freeScreen();
    this.initialOpen = revealed ? openToLevel(world, levels(world)) : defaultOpen(world, depthBudget(screen[0], screen[1]), FIRST.open === "salient");
    state.open = revealed ? openToLevel(world, 0) : new Set(this.initialOpen);
    Object.assign(state, fromLink);
    this.history = new History<Place>((a, b) => placeKey(a) === placeKey(b));
    document.title = `${(atlas.meta as { title: string }).title} · CodeAtlas`;

    this.store = new Store(state);
    this.api = this.makeApi(world, this.store);
    this.store.subscribe((_, changed) => this.onChange(changed));
    this.zoom.opened = new Set();
    this.watchZoom();
    const theme = this.theme(state.theme);
    this.applyTheme(theme);
    await loading.step("Laying out and drawing the map", 0.6, size);
    this.scene?.destroy();
    this.scene = null;
    try {
      this.scene = this.makeScene(theme, state);
    } catch (error) {
      // No WebGL: say what is wrong with the browser, not that the file is not a valid atlas.
      if (!noGraphics(error)) throw error;
      loading.hide();
      this.chrome.welcome({ problems: [], onOpenFile: () => this.pickFile(), blocked: { title: UNAVAILABLE.title, body: unavailableHelp((message) => this.chrome.toast(message)) } });
      return;
    }
    this.scene.fitStyle = DEFAULT_FIT;
    // A click puts the card away (chrome.ts); turning and zooming keep it beside its spot (part card pick 12C).
    this.scene.onDrawn(() => this.chrome.follow());
    this.scene.setMotion(state.motion);
    this.scene.setInsets(this.insetBottom);
    const sceneHost = this.sceneHost;
    this.scene.covers = () => readCovers(sceneHost);
    await this.finishOpen(world, state, file, revealed, size, fromLink);
  }

  private makeScene(theme: Theme, state: ViewState): SceneView {
    return new SceneView(this.sceneHost, theme, {
      onHover: (pick, x, y) => this.onHover(pick, x, y),
      onSelect: (pick) => this.onPick(pick),
      onOpen: (pick) => this.onOpen(pick),
      onDetails: (pick) => {
        this.chrome.describe(null, null, 0, 0);
        if (pick.type === "entity") this.store?.set({ selection: { type: "entity", id: pick.id }, panel: true });
      },
      acts: (pick) => (this.api ? affordance(pick, this.api).acts : true),
      onHeading: (degrees) => this.chrome.heading(degrees),
      onReveal: (id) => this.api?.reveal(id),
      onMenu: (pick, x, y) => {
        this.pointer = { x, y };
        // The same right-click that brought the menu up puts it away (pick 10B).
        if (this.chrome.before().menu === (refKey(pick) ?? "scene")) return;
        const actions = pick ? (describer(pick)?.actions?.(pick, this.api!) ?? []) : [];
        this.chrome.menu(actions.length ? actions : this.sceneActions(), x, y, pick);
      },
      onDragEnd: (id, delta) => this.onDragEnd(id, delta),
      onBuildError: (shape, error) => {
        const message = `The builder for '${shape}' failed, so a plain shape is drawn instead: ${error instanceof Error ? error.message : String(error)}`;
        this.problems.push({ severity: "warning", pointer: `shape ${shape}`, message });
        this.chrome.toast(message);
      },
    }, { camera: state.camera, quality: state.quality });
  }

  private async finishOpen(world: World, state: ViewState, file: AtlasFile, revealed: boolean, size: string, fromLink: Partial<ViewState>): Promise<void> {
    if (!this.scene || !this.api) return;
    this.onChange(null);
    // The first click reads the dependency health. On a huge atlas that takes seconds, so it is paid here, named, not as a freeze later.
    if (world.relationships.length >= HEALTH_AHEAD_FROM) {
      await loading.step("Checking dependencies for loops", 0.85, size);
      health(world);
      // The first hover card counts every part's notes and links: a third of a second on the kernel map, paid here too.
      counts(world);
    }
    loading.done();
    // A browser with its graphics acceleration off paints the map on the processor, many times slower. Say so, with the way to fix it.
    mountGraphicsNotice(this.chrome.root, this.scene.graphics(), (message) => this.chrome.toast(message));
    // Stories and flows are stepped through in one dock. It drives `state.flow`, so it mounts once the scene is up.
    mountStories(this.chrome.root, this.api);
    // `?embed=1&stories=page`: the page around the frame lists and follows the stories itself (story/host.ts).
    mountStoryHost(this.api, this.scene.graphics());
    // A small embedded frame: the "Tap to explore" cover, the two-finger note, Details to full screen (ui/embedLook.ts).
    mountEmbedLook(this.chrome.root, this.api);
    mountStructures(this.chrome.root, this.api);
    // Team knowledge: a published site's freshness, and the reader's role (from the link, the last visit, or asked once).
    mountTeam(this.chrome.root, this.api, { role: fromLink.role ?? null, steered: Object.keys(fromLink).some((k) => k !== "role") });
    // What a branch or a pull request changed, and whether the code has moved on since the map was made.
    mountChanges(this.chrome.root, this.api, { redraw: () => this.chrome.redrawBar(), refit: () => this.scene?.refit() });
    // Live data, from `codeatlas view --live` or a snapshot beside the atlas. Its numbers change without the view changing.
    void mountLive(this.chrome.root, this.api, this.scene, file, () => this.onChange(new Set(["live" as keyof ViewState])));
    // The first Fit ran with the first frame, before the title, the mini-map and the corner controls were laid out:
    // frame again for what they cover, unless the reader has already moved (FIT.covers).
    if (!revealed) this.scene.refit();
    this.makeRoom();
    if (revealed) this.reveal();
  }

  /**
   * The opening reveal (`?reveal=1`, view/reveal.ts): the map starts closed, opens a level at a time to the
   * deepest one, and the camera flies in from straight above while it does. The reader's first press, scroll or
   * key ends it at once on the deepest level, with the camera left where it is. Anything else that changes the
   * view (a story the page around the frame starts, the depth control) ends it there and then.
   */
  private reveal(): void {
    const { world, store, scene } = this;
    if (!world || !store || !scene) return;
    const plan = revealPlan(world);
    if (!plan.steps.length) return;
    const deepest = plan.steps[plan.steps.length - 1]!.level;
    const timers: number[] = [];
    const run = { own: false, stop: (_finish: boolean) => {} };
    const apply = (level: number) => {
      run.own = true;
      try {
        store.set({ open: openToLevel(world, level), tierCap: null });
        store.flush();
      } finally {
        run.own = false;
      }
    };
    const input = new AbortController();
    const unsubscribe = store.subscribe(() => {
      if (!run.own) run.stop(false);
    });
    run.stop = (finish) => {
      if (this.revealing !== run) return;
      this.revealing = null;
      for (const timer of timers) window.clearTimeout(timer);
      input.abort();
      unsubscribe();
      if (finish) {
        scene.stopFlight();
        if (openLevel(world, store.state.open) < deepest) apply(deepest);
      }
      this.remember();
    };
    // The reader takes over: whatever they reach for is there, fully open.
    const takeOver = () => run.stop(true);
    for (const type of ["pointerdown", "wheel", "touchstart"] as const) this.sceneHost.addEventListener(type, takeOver, { capture: true, passive: true, signal: input.signal });
    window.addEventListener("keydown", takeOver, { capture: true, signal: input.signal });
    this.revealing = run;
    plan.steps.forEach((step, i) => {
      timers.push(
        window.setTimeout(() => {
          apply(step.level);
          if (i === plan.steps.length - 1) timers.push(window.setTimeout(() => run.stop(false), 400));
        }, step.at * 1000),
      );
    });
    scene.flyIn(plan.seconds + 0.4);
  }

  /**
   * A story's start (story/dock.ts, `api.uncover`): the map folds to its top level of parts, the repositories
   * (explode level 1; level 0 is the actors around one closed system), then opens a level at a time to the deepest
   * on the opening reveal's timing scaled to `seconds`, while the camera flies in to frame `things()`. Returns the
   * way to stop early, which opens the deepest level at once.
   */
  private uncover(seconds: number, things: () => string[], done: () => void): () => void {
    const { world, store, scene } = this;
    if (!world || !store || !scene) return () => {};
    this.revealing?.stop(true);
    const counts = levelNames(world).map((n) => n.count);
    const top = Math.min(1, counts.length - 1);
    const plan = planCounts(counts.slice(top), { ...REVEAL, seconds, hold: Math.min(REVEAL.hold, seconds / 6) });
    if (!plan.steps.length || seconds <= 0) {
      done();
      return () => {};
    }
    const deepest = top + plan.steps[plan.steps.length - 1]!.level;
    const apply = (level: number) => {
      store.set({ open: openToLevel(world, level), tierCap: null });
      store.flush();
    };
    const timers: number[] = [];
    let live = true;
    const stop = (finish: boolean) => {
      if (!live) return;
      live = false;
      for (const timer of timers) window.clearTimeout(timer);
      if (finish && openLevel(world, store.state.open) < deepest) apply(deepest);
    };
    apply(top);
    for (const step of plan.steps) timers.push(window.setTimeout(() => apply(top + step.level), step.at * 1000));
    timers.push(
      window.setTimeout(() => {
        stop(false);
        done();
      }, plan.seconds * 1000),
    );
    scene.flyToThings(plan.seconds, things, 2.6);
    return () => stop(true);
  }

  /** The screen the map has, in CSS pixels, less the bar and title an unembedded viewer stands them in. Read before the chrome is laid out. */
  private freeScreen(): [number, number] {
    const width = this.sceneHost.clientWidth || innerWidth;
    const height = this.sceneHost.clientHeight || innerHeight;
    return isEmbedded() ? [width, height] : [width, Math.max(0, height - 92)];
  }

  /** Drop anything in a shared link that this atlas does not have. */
  private validView(view: Partial<ViewState>): Partial<ViewState> {
    const world = this.world!;
    const out = { ...view };
    if (out.open) out.open = new Set([...out.open].filter((id) => world.entities.has(id)));
    if (out.selection?.type === "entity" && !world.entities.has(out.selection.id)) delete out.selection;
    if (out.selection?.type === "group" && !world.groups.has(out.selection.id)) delete out.selection;
    for (const key of ["colorBy", "sizeBy", "baseBy"] as const) if (out[key] && !facet(world, out[key]!)) delete out[key];
    if (out.trace && !world.entities.has(out.trace.id)) delete out.trace;
    if (out.xray && !world.entities.has(out.xray)) delete out.xray;
    if (out.isolate && !world.entities.has(out.isolate)) delete out.isolate;
    if (out.time != null && !world.timeline) delete out.time;
    if (out.flow) {
      const flow = world.flows.find((f) => f.id === out.flow!.id);
      if (!flow) delete out.flow;
      else out.flow.step = Math.min(flow.steps.length, out.flow.step);
    }
    if (out.playing && !out.flow) delete out.playing;
    return out;
  }

  private applyTheme(theme: Theme): void {
    const style = this.root.style;
    style.setProperty("--bg", theme.background);
    style.setProperty("--bg-edge", theme.backgroundEdge);
    style.setProperty("--panel", theme.panel);
    style.setProperty("--panel-border", theme.panelBorder);
    for (const [token, value] of Object.entries(theme.tokens)) style.setProperty(`--${token}`, value);
    this.root.dataset.theme = theme.dark ? "dark" : "light";
  }

  // -- the loop: state in, frame out ----------------------------------------------------

  private composeOptions(world: World, state: ViewState): ComposeOptions {
    return {
      seed: Number(world.root?.atlas.layout?.seed ?? 1),
      pinned: pinsFor(this.sidecar, state.strategy),
      cache: this.cache,
      later: {
        can: (routing) => this.routeService.can(routing),
        route: (routing, requests, scene) => this.routeService.route(routing, requests, scene),
        // Routes came back from the worker: draw the current state again, which now finds them cached.
        done: () => {
          if (!this.world || !this.store || !this.scene || this.world !== world) return;
          // Nobody is waiting on this press, so composing and redrawing each get a frame of their own.
          this.frame = this.composeFrame(this.world, this.store.state);
          this.sceneSoon(this.scene);
        },
      },
    };
  }

  private composeFrame(world: World, state: ViewState): Frame {
    const frame = compose(world, state, this.composeOptions(world, state));
    this.keepAspect(world);
    return frame;
  }

  /**
   * When the band guard had to step away from the default board shape to keep the map readable, save the shape it
   * stepped to beside the atlas, so the next visit and the next re-run (`layout.aspect`) draw the same board.
   */
  private keepAspect(world: World): void {
    if (world.docs[0]?.atlas.layout?.aspect != null || this.files.length !== 1) return;
    const aspect = getChosenAspect(world);
    if (aspect == null || aspect === SMALL.aspect || aspect === this.sidecar.aspect) return;
    // Opening a link writes nothing: the shape is worked out again from the atlas the next time it is opened plainly.
    if (this.linked) return;
    this.sidecar.aspect = aspect;
    this.writeSidecar();
  }

  /** Hand the scene a frame at once: what every press does. */
  private sceneNow(scene: SceneView, frame: Frame): void {
    notLater("scene-soon");
    scene.update(frame);
  }

  /**
   * Hand the scene the newest frame after the next one is drawn: for a change nobody pressed for
   * (`watchZoom`, routes back from the worker), so composing and redrawing do not share one frame. Anything that draws at once
   * in between (`sceneNow`) makes this unnecessary and drops it.
   */
  private sceneSoon(scene: SceneView): void {
    later("scene-soon", () => {
      if (this.scene === scene && this.frame) scene.update(this.frame);
    });
  }

  /** Set while `debug().retune()` redraws: the camera stays put. */
  private retuning = false;

  private onChange(changed: ReadonlySet<keyof ViewState> | null): void {
    const { world, store, scene, api } = this;
    if (!world || !store || !scene || !api) return;
    const state = store.state;
    const has = (...keys: (keyof ViewState)[]) => !changed || keys.some((k) => changed.has(k));

    // Each layout draws with its own picked look (scene/look.ts), the cheap version without a graphics card.
    // Without a graphics card, or on a phone, the scene draws with the lite look (scene/graphics.ts isPhone).
    if (has("strategy") && useLayoutLook(state.strategy, scene.graphics().software || isPhone())) scene.restyle();
    if (has("theme")) {
      const theme = this.theme(state.theme);
      world.restyle(this.lookContext(theme));
      this.applyTheme(theme);
      if (changed) scene.setTheme(theme);
    }
    if (has("motion")) scene.setMotion(state.motion);
    // The time scrubber: every number with a dated series takes its value at that date.
    if (has("time") && world.setTime(state.time)) world.restyle(this.lookContext(this.theme(state.theme)));
    if (changed?.has("camera")) scene.setCamera(state.camera);
    if (changed?.has("quality")) scene.setQuality(state.quality);
    if (has("stats")) this.showStats(state.stats);

    // Anything else that changes what is open takes over: zooming gives up what it had opened.
    if (changed?.has("open") && !this.zoom.own) this.zoom.opened = new Set();
    if (has("open", "strategy")) this.zoom.pose = "";
    if (changed && this.frame && !this.zoom.own && !this.revealing?.own && PLACE.some((k) => changed.has(k))) this.remember();
    const quiet = new Set<keyof ViewState>(["panel", "outline", "playing", "camera", "quality", "stats"]);
    const affectsFrame = !changed || [...changed].some((k) => !quiet.has(k));
    if (affectsFrame) {
      this.frame = this.composeFrame(world, state);
      if (this.zoom.own && changed?.size === 1 && changed.has("open")) this.sceneSoon(scene);
      else this.sceneNow(scene, this.frame);
    }
    this.chrome.update(api, changed);
    refreshPanel(this.chrome.panel, api, changed?.size === 1 && changed.has("live" as keyof ViewState));

    if (!changed) this.remember();
    // A new layout is framed; the same layout retuned in place (a tuner page) keeps the camera where it is.
    if (changed?.has("strategy") && !this.retuning) scene.fit();
    // Isolating a part frames what is left.
    if (changed?.has("isolate") && this.frame?.nodes.length) scene.frameThings(this.frame.nodes.map((n) => n.id));
    if (changed?.has("trace") && state.trace && this.frame) scene.frameThings(this.frame.nodes.filter((n) => !n.glass).map((n) => n.id));
    if (changed?.has("xray") && state.xray && this.frame) {
      // Frame the station and the floors above it.
      const parts = this.frame.extras.filter((e) => e.key.startsWith("xray:") && e.kind === "box") as Extract<Frame["extras"][number], { kind: "box" }>[];
      if (parts.length) {
        const lo = [0, 1, 2].map((i) => Math.min(...parts.map((p) => p.center[i]! - p.size[i]! / 2)));
        const hi = [0, 1, 2].map((i) => Math.max(...parts.map((p) => p.center[i]! + p.size[i]! / 2)));
        // Something flat (a die on its tray) needs less room around it than a stack of floors.
        const flat = hi[1]! - lo[1]! < 0.4 * Math.max(hi[0]! - lo[0]!, hi[2]! - lo[2]!);
        const [middle, size] = [[0, 1, 2].map((i) => (lo[i]! + hi[i]!) / 2), [0, 1, 2].map((i) => hi[i]! - lo[i]!)] as [[number, number, number], [number, number, number]];
        if (BOARD.cardFacing && flat) scene.frameFacing(middle, size);
        else scene.frameBox(middle, size, flat ? 1.15 : 1.6);
      }
    }
    // A part put back gives back the view it was opened from, unless something else is taking the camera somewhere.
    if (changed?.has("xray") && !state.xray && !(["strategy", "isolate", "trace", "flow", "open"] as const).some((k) => changed.has(k))) scene.turnBack();
    if (changed?.has("flow") && state.flow && this.frame) {
      // Follow the flow: frame the step and where it came from, or the whole route on the trigger.
      const marker = this.frame.marker;
      const edge = marker?.edge ? this.frame.bundles.find((b) => b.key === marker.edge) : null;
      const route = this.frame.nodes.filter((n) => !n.glass).map((n) => n.id);
      if (marker) scene.followStep(marker.at, marker.edge, edge ? [edge.a, edge.b] : []);
      else if (!scene.holding()) scene.frameThings(route);
    }
    if (changed && COVERING.some((k) => changed.has(k))) this.makeRoom();
    if (has("playing", "flow")) this.schedulePlay();
    if (changed) {
      history.replaceState(null, "", `#${encodeView(state, { open: this.initialOpen })}`);
      for (const k of PREFERENCES) if (changed.has(k)) this.lent.delete(k);
      if (PREFERENCES.some((k) => changed.has(k)) || changed.has("hide")) if (JSON.stringify(this.viewNow(state)) !== this.keptView) this.saveSidecar();
    }
  }

  /**
   * Keep what is picked, or the whole map at Fit, clear of the panels on the page (scene/SceneView.ts `keepClear`).
   * Two frames on, when every panel that hears of the same change stands where it will: some draw themselves in the
   * next one (the matrix). A flow or a story frames its own steps.
   */
  private makeRoom(): void {
    cancelAnimationFrame(this.roomFrame);
    const room = () => {
      const { world, store, scene } = this;
      if (!world || !store || !scene || store.state.flow || storyDock()?.reading()) return;
      const picked = store.state.selection;
      const ids = !picked ? [] : picked.type === "entity" ? [picked.id] : picked.type === "group" ? (world.groups.get(picked.id)?.members ?? []) : endsOf(this.frame, picked.key);
      scene.keepClear(ids);
    };
    this.roomFrame = requestAnimationFrame(() => (this.roomFrame = requestAnimationFrame(room)));
  }
  private roomFrame = 0;

  private schedulePlay(): void {
    window.clearTimeout(this.playTimer);
    const store = this.store!;
    const { flow, playing } = store.state;
    if (!flow || !playing) return;
    const total = this.world!.flows.find((f) => f.id === flow.id)?.steps.length ?? 0;
    this.playTimer = window.setTimeout(() => {
      if (flow.step >= total) store.set({ playing: false });
      else this.api!.setStep(flow.step + 1);
      // Long enough to watch the marker arrive and then read the step.
    }, Math.max(pace.hold(), (this.scene?.arrival() ?? 0) + pace.read()) * 1000);
  }

  /** Set by a tuner page (`debug().holdSaves()`): what it tries on the frame is never written beside the atlas. */
  private savesHeld = false;
  /** View settings the address set for this visit, until the reader changes them by hand (layout/sidecar.ts `viewToSave`). */
  private readonly lent = new Set<string>();
  /** The page was opened from a link with a layout or a place of its own (layout/sidecar.ts `isLink`). */
  private linked = false;

  /** The settings as last saved, or as the map opened: a redraw that changed none of them has nothing to keep. */
  private keptView = "";

  /** Keep what the reader changed: their settings, with the positions they dragged. */
  private saveSidecar(): void {
    if (this.savesHeld) return;
    this.sidecar.view = this.viewNow(this.store!.state);
    this.keptView = JSON.stringify(this.sidecar.view);
    this.writeSidecar();
  }

  private viewNow(state: ViewState): Record<string, unknown> {
    return { ...viewToSave(PREFERENCES, state, this.lent, this.sidecar.view), hide: [...state.hide], cameras: CAMERAS_VERSION };
  }

  private writeSidecar(): void {
    if (this.savesHeld) return;
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.host.saveSidecar(this.files[0]!, this.sidecar).catch((error) => this.chrome.toast(String(error)));
    }, 400);
  }

  // -- input from the scene -------------------------------------------------------------

  /**
   * Hovering only outlines what is under the pointer and shows its name. The card
   * that describes it waits for a click: a card on every hover got in the way.
   */
  private onHover(pick: Ref | null, x: number, y: number): void {
    // (0, 0) means the pointer left the scene, often onto a pin: keep the last real place.
    if (pick || x || y) this.pointer = { x, y };
    // The chip says what a click will do (pick 1C); a spot where a click does nothing new says nothing.
    const can = this.api && pick ? affordance(pick, this.api) : null;
    this.chrome.tag(can?.acts ? (can.verb ?? this.tagFor(pick!)) : null, x, y);
  }

  private tagged: { key: string; text: string | null } = { key: "", text: null };
  /** The last click: what it landed on and when, so a double-click acts on what its first click hit. */
  private clicks: ({ ref: Ref | null; at: number } | null)[] = [null, null];
  /** A pad's far end is outlined while its card is up. */
  private lit = false;

  private unlight(): void {
    if (!this.lit) return;
    this.lit = false;
    this.api?.highlight(null);
  }

  /**
   * Double-click. Whatever the first click brought up goes (a study defect). A walker or a mark standing
   * on a part opens the part (a study defect: on small parts they took the double-click). A part with
   * nothing inside does not pretend to open: its card says so (pick 14C).
   */
  private onOpen(pick: Ref): void {
    const api = this.api!;
    this.chrome.describe(null, null, 0, 0);
    this.chrome.menu([], 0, 0);
    this.unlight();
    // A double-click is about what its first click landed on. That click may already have changed what is
    // under the pointer (a lid's badge opens on a click), and the second would then open a miniature too (pick 11B).
    const first = this.clicks[0] && performance.now() - this.clicks[0].at < 700 ? this.clicks[0] : null;
    let target: Ref = first?.ref && refKey(first.ref) !== refKey(pick) && first.ref.type === "entity" && first.ref.part !== "floor" ? first.ref : pick;
    if (target !== pick && target.type === "entity") api.store.set({ selection: { type: "entity", id: target.id } });
    if (!(api.store.state.xray && insideXray(target, api))) {
      if (target.type === "start" || (target.type === "entity" && target.part === "pip")) target = { type: "entity", id: target.id };
    }
    if (target.type === "entity" && (target.part ?? "body") === "body" && !opensTo(api.world, target.id)) {
      this.chrome.describe(api, target, this.pressed.x, this.pressed.y);
      return;
    }
    describer(target)?.open?.(target, api);
  }

  /**
   * The one line a hover gives for a link, a port or a mark: "frontend → checkout · calls".
   * A part needs none, its name pin shows. Worked out once per thing, not per mouse move.
   */
  private tagFor(pick: Ref): string | null {
    const key = `${pick.type}|${pick.id}|${pick.part ?? ""}|${pick.index ?? ""}|${pick.end ?? ""}`;
    if (this.tagged.key === key) return this.tagged.text;
    let text: string | null = null;
    if (!(pick.type === "entity" && (pick.part ?? "body") === "body") && pick.type !== "start") {
      const card = describer(pick)?.card(pick, this.api!);
      if (card) text = pick.part === "badge" ? `${card.text ?? card.title} · click to open` : card.kind ? `${card.title} · ${card.kind}` : card.title;
    }
    this.tagged = { key, text };
    return text;
  }

  /** Record the view the reader is in, so Back can return to it. */
  private remember(): void {
    if (this.restoring || !this.store) return;
    const state = this.store.state;
    this.history.push({ state: Object.fromEntries(PLACE.map((k) => [k, state[k]])) as Place["state"], pose: this.scene?.pose() ?? null }, performance.now());
  }

  private go(place: Place | null): void {
    if (!place || !this.store) return;
    this.restoring = true;
    this.store.set({ ...place.state, playing: false });
    this.store.flush();
    this.restoring = false;
    if (place.pose) this.scene?.setPose(place.pose);
    this.chrome.update(this.api!, null);
  }

  /** What a right click on nothing offers. */
  private sceneActions(): Action[] {
    const api = this.api!;
    const { state } = api.store;
    return [
      { label: "Frame the whole scene", run: () => api.fit() },
      ...(state.filter || state.trace || state.selection ? [{ label: "Clear the focus", run: () => api.store.set({ filter: "", trace: null, selection: null }) }] : []),
      { label: "Copy link to this view", run: () => api.copyLink() },
    ];
  }

  /**
   * Zoom opens zones. Looked at a few times a second, acted on only once the
   * camera has been still for two looks, so nothing opens under a moving view.
   * Only on a planned circuit board, where opening moves nothing. `?zoomopen=0` turns it off.
   */
  private watchZoom(): void {
    window.clearInterval(this.zoom.timer);
    if (new URLSearchParams(location.search).get("zoomopen") === "0") return;
    this.zoom.timer = window.setInterval(() => {
      const { world, store, scene, frame } = this;
      if (!world || !store || !scene || !frame) return;
      if (store.state.strategy !== "circuit" || store.state.flow || !planOf(treeOf(world))) return;
      const pose = JSON.stringify(scene.pose());
      if (pose !== this.zoom.pose) {
        this.zoom.pose = pose;
        this.zoom.still = 0;
        return;
      }
      if (++this.zoom.still !== 2) return;
      // Resting at Fit, the first view stays at the named packages (FIRST.zoomAtFit): zooming opened thousands of
      // cells two or three pixels wide there. Pressing Fit gives back what zooming opened.
      if (!FIRST.zoomAtFit && scene.atFit()) {
        if (!this.zoom.opened.size) return;
        const opened = this.zoom.opened;
        this.zoom.opened = new Set();
        this.zoom.own = true;
        try {
          store.set({ open: new Set([...store.state.open].filter((id) => !opened.has(id))) });
          store.flush();
        } finally {
          this.zoom.own = false;
        }
        return;
      }
      const tree = treeOf(world);
      const plan = planOf(tree)!;
      // The plan's outlines are in board coordinates; one drawn zone says where the board stands in the scene.
      const drawn = frame.enclosures.find((e) => e.type === "entity" && plan.rect.has(e.id));
      const at = drawn && plan.rect.get(drawn.id)!;
      const shift = drawn && at ? [drawn.center[0] - (at.x + at.w / 2), drawn.center[2] - (at.z + at.d / 2)] : [0, 0];
      const xray = store.state.xray;
      const outline = (id: string) => {
        // A part lifted into its tray stays shut on the board under it (opening-up pick 13C).
        if (xray && (id === xray || world.isAncestor(xray, id))) return null;
        const r = plan.rect.get(id);
        return r ? { id, center: [r.x + r.w / 2 + shift[0]!, 0, r.z + r.d / 2 + shift[1]!] as [number, number, number], size: [r.w, 0.5, r.d] as [number, number, number] } : null;
      };
      const eye = eyeOf(scene.camera, scene.renderer.domElement.clientHeight);
      const next = zoomOpen(tree, outline, store.state.open, this.zoom.opened, eye);
      if (!next) return;
      // Nobody pressed anything, so the change need not land in one frame. On a huge map recomposing
      // and redrawing it held one frame for 300 ms. It is done in three steps with a frame drawn between
      // them: the first half of composing now, the rest after the next frame, the scene after the one
      // after that (`sceneSoon`).
      const from = store.state.open;
      warm(world, { ...store.state, open: next.open }, this.composeOptions(world, store.state));
      later("zoom-open", () => {
        // A press or a camera move in between decides again from where things then stand.
        if (this.world !== world || this.store !== store || store.state.open !== from || JSON.stringify(scene.pose()) !== this.zoom.pose) return;
        this.zoom.opened = next.zoomed;
        this.zoom.own = true;
        try {
          store.set({ open: next.open });
          store.flush();
        } finally {
          this.zoom.own = false;
        }
      });
    }, 200);
  }

  /** A small readout in the corner, for seeing what the scene costs on this machine. */
  private showStats(on: boolean): void {
    window.clearInterval(this.statsTimer);
    this.statsEl?.remove();
    this.statsEl = null;
    if (!on) return;
    const el = (this.statsEl = document.createElement("div"));
    el.className = "stats";
    this.root.append(el);
    const write = () => {
      const s = this.scene?.stats();
      if (s) el.textContent = `${s.fps} fps · ${s.frameMs} ms · ${s.drawCalls} draws · ${Math.round(s.triangles / 1000)}k tris · ${s.pixelRatio}x`;
    };
    write();
    this.statsTimer = window.setInterval(write, 500);
  }

  /** Where a pressed spot of the scene is on the page as the camera moves, with the box of the part `id` it is on: what keeps the card beside both. */
  private spot(at: { x: number; y: number }, id?: string): (() => CardSpot | null) | undefined {
    const point = this.scene?.pointAt(at.x, at.y, Boolean(this.store?.state.xray));
    const scene = this.scene;
    if (!point || !scene) return undefined;
    return () => {
      const on = scene.toPage(point);
      return on && id ? { ...on, part: scene.partOnPage(id) } : on;
    };
  }

  /** A click does what the thing does, then describes it where the pointer is. */
  private onPick(pick: Ref | null): void {
    const api = this.api!;
    const state = api.store.state;
    this.clicks = [this.clicks[1] ?? null, { ref: pick, at: performance.now() }];
    // While a part is open, the ground (an open container's floor) is bare map.
    if (pick && state.xray && isGround(pick, api)) pick = null;
    const shown = this.chrome.before();
    this.unlight();
    // Hiding takes the same gesture as showing (pick 10B): the spot that brought a card up puts it
    // away, with any panel the card opened, and a click on bare map only puts things away.
    if (!pick) {
      if (shown.card || shown.menu || (shown.panelFrom && state.panel)) return this.chrome.closeCardPanel(api);
      // The bare board does not leave an opened part: Esc or the tab on its lid does (pick 9B).
      if (state.xray) return;
      api.select(null);
      this.chrome.describe(api, null, 0, 0);
      return;
    }
    const key = refKey(pick);
    if (shown.card === key || (shown.panelFrom === key && state.panel)) return this.chrome.closeCardPanel(api);
    if (state.xray) {
      // Inside an opened part every click shows that spot's card and the part stays picked (pick 4B).
      if (insideXray(pick, api)) {
        describer(pick)?.clickInside?.(pick, api);
        this.lit = pick.type === "edge";
        this.chrome.describe(api, pick, this.pressed.x, this.pressed.y, this.spot(this.pressed));
        return;
      }
      // A neighbour is glass until the part is put back, then it is picked as usual (pick 8B).
      api.xray(null);
    }
    // Card first (UI study, round 13): a click on the map selects and brings up the card. The details
    // panel stays as it was: closed stays closed (the card's Details › opens it), open follows the click.
    const before = api.store.state.selection;
    const showing = !this.chrome.panel.hidden;
    describer(pick)?.click(pick, api);
    const after = api.store.state;
    if (!showing && after.panel && after.selection && after.selection !== before) api.store.set({ panel: false });
    this.chrome.describe(api, pick, this.pressed.x, this.pressed.y, this.spot(this.pressed, pick.type === "entity" ? pick.id : undefined));
  }

  private onDragEnd(id: string, delta: [number, number, number]): void {
    const state = this.store!.state;
    const placed = this.frame?.layout.get(id);
    if (!placed) return;
    setPin(this.sidecar, state.strategy, id, [
      placed.local[0] + delta[0],
      placed.local[1] + delta[1],
      placed.local[2] + delta[2],
    ]);
    this.cache.version++;
    this.saveSidecar();
    this.onChange(new Set<keyof ViewState>(["open"]));
  }

  // -- what the UI can ask for ----------------------------------------------------------

  private makeApi(world: World, store: Store): Api {
    const app = this;
    const api: Api = {
      world,
      store,
      host: this.host,
      vocab: this.vocab,
      get problems() {
        return app.problems;
      },
      frame: () => this.frame,
      select: (selection: Selection) => store.set({ selection, panel: true }),
      toggleOpen: async (id) => {
        const entity = world.entities.get(id);
        if (!entity) return;
        const open = new Set(store.state.open);
        if (open.has(id)) {
          open.delete(id);
          // Closing a container that holds the selection moves the selection to the container.
          const selection = store.state.selection;
          const inside = selection?.type === "entity" && world.isAncestor(id, selection.id);
          store.set({ open, ...(inside ? { selection: { type: "entity", id } } : {}) });
          return;
        }
        if (entity.raw.child_atlas && !world.loadedChildren.has(id)) await this.loadChild(id);
        if (!world.entities.get(id)!.children.length) return;
        open.add(id);
        const tier = Math.max(...world.entities.get(id)!.children.map((c) => world.entities.get(c)!.tier ?? 0));
        const cap = store.state.tierCap;
        store.set({ open, ...(cap != null && tier > cap ? { tierCap: null } : {}) });
      },
      explodeTo: (level, options) => {
        const open = openToLevel(world, level);
        // A selection that is now inside a closed container moves out to that container.
        const selection = store.state.selection;
        const closed = selection?.type === "entity" ? world.ancestors(selection.id).reverse().find((a) => !open.has(a)) : undefined;
        store.set({ open, tierCap: null, ...(closed ? { selection: { type: "entity", id: closed } } : {}) });
        store.flush();
        if (options?.still) return;
        // In a story the camera stays on the story: the dock frames where it is again, at the new level, rather
        // than pulling back over the whole map in the middle of it.
        const dock = storyDock();
        if (dock?.reading()) return dock.reframe();
        // Keep the reader's view while the opened map still fits; pull back only when it spills off screen.
        this.scene?.fit(true, true);
      },
      uncover: (seconds, things, done) => this.uncover(seconds, things, done),
      reveal: (id) => {
        const entity = world.entities.get(id);
        if (!entity) return;
        const cap = store.state.tierCap;
        const hidden = cap != null && [id, ...world.ancestors(id)].some((a) => (world.entities.get(a)!.tier ?? 0) > cap);
        store.set({
          open: reveal(world, store.state.open, id),
          selection: { type: "entity", id },
          panel: true,
          ...(hidden ? { tierCap: null } : {}),
        });
        store.flush();
        // Bring it into view together with what it links to, so it is seen in its place and not alone.
        const near = (this.frame?.edges ?? []).flatMap((e) => (e.a === id ? [e.b] : e.b === id ? [e.a] : []));
        if (near.length) this.scene?.frameThings([id, ...near], 1.15);
        else this.scene?.flyTo(id);
      },
      startFlow: (id) => store.set({ flow: { id, step: 0 }, selection: null, playing: false, panel: true }),
      setStep: (step) => {
        const flow = store.state.flow;
        const node = flow && world.flows.find((f) => f.id === flow.id);
        if (!flow || !node) return;
        store.set({ flow: { id: flow.id, step: Math.min(node.steps.length, Math.max(0, step)) }, selection: null });
      },
      stopFlow: () => store.set({ flow: null, playing: false }),
      fit: () => this.scene?.fit(),
      resetLayout: () => {
        clearPins(this.sidecar, store.state.strategy);
        this.cache.version++;
        this.saveSidecar();
        this.onChange(new Set<keyof ViewState>(["open"]));
      },
      pins: () => pinCount(this.sidecar),
      downloadSidecar: () => {
        const name = this.files[0]!.name.replace(/(\.atlas)?\.json$/, "");
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([JSON.stringify(this.sidecar, null, 2)], { type: "application/json" }));
        link.download = `${name}.layout.json`;
        link.click();
        URL.revokeObjectURL(link.href);
      },
      openFile: () => this.pickFile(),
      notify: (message) => this.chrome.toast(message),
      showNote: (id, index) => {
        tabRequest.ask("overview");
        store.set({ selection: { type: "entity", id }, panel: true });
        store.flush();
        tabRequest.settle(api);
        const note = this.chrome.panel.querySelector<HTMLElement>(`[data-note="${index}"]`);
        note?.scrollIntoView({ block: "center" });
        note?.classList.add("is-pointed");
        window.setTimeout(() => note?.classList.remove("is-pointed"), 2400);
      },
      copyLink: (selection) => {
        const view = { ...store.state, ...(selection ? { selection } : {}) };
        const link = `${location.href.split("#")[0]}#${encodeView(view, { open: this.initialOpen })}`;
        void navigator.clipboard?.writeText(link).then(
          () => this.chrome.toast("Link copied."),
          () => this.chrome.toast(link),
        );
      },
      menu: (actions) => this.chrome.menu(actions, this.pointer.x, this.pointer.y),
      back: () => this.go(this.history.back()),
      forward: () => this.go(this.history.forward()),
      canGo: () => ({ back: this.history.canBack, forward: this.history.canForward }),
      camera: () => (this.scene ? { ...this.scene.pose(), at: this.scene.lookingAt() } : null),
      highlight: (items) => this.scene?.highlight(items),
      lookAt: (x, z) => {
        const pose = this.scene?.pose();
        if (!pose || !this.scene) return;
        const at = this.scene.lookingAt();
        const [dx, dz] = [x - at[0], z - at[2]];
        this.scene.setPose({ position: [pose.position[0] + dx, pose.position[1], pose.position[2] + dz], target: [pose.target[0] + dx, pose.target[1], pose.target[2] + dz] });
      },
      xray: (id) => {
        if (!id) return store.set({ xray: null });
        if (!world.entities.has(id)) return;
        // X-ray what is drawn: a thing inside a closed container is revealed first.
        if (!this.frame?.nodes.some((n) => n.id === id) && !store.state.open.has(id)) api.reveal(id);
        // An open container closes into one station first: the X-ray stacks what it holds instead.
        const open = new Set(store.state.open);
        for (const d of [id, ...world.descendants(id)]) open.delete(d);
        store.set({ xray: id, selection: { type: "entity", id }, flow: null, playing: false, trace: null, ...(open.size !== store.state.open.size ? { open } : {}) });
      },
      frameBox: (center, size) => this.scene?.frameBox(center, size),
      arrival: () => this.scene?.arrival() ?? 0,
      frameThings: (ids) => this.scene?.frameThings(ids, 1.15),
      diveTo: (id) => this.scene?.diveTo(id),
      squareUp: () => this.scene?.squareUp(),
      storyRoutes: (routes) => this.scene?.setStoryRoutes(routes),
      cueStory: (cue) => this.scene?.cueStory(cue),
      frameFill: (ids, steepest) => this.scene?.frameFill(ids, steepest),
      markerScreen: () => this.scene?.markerScreen() ?? null,
      linkOnScreen: (a, b) => this.scene?.linkOnScreen(a, b) ?? null,
      screenOf: (id) => this.scene?.screenOf(id) ?? null,
      inset: (bottom) => {
        const changed = bottom !== this.insetBottom;
        this.insetBottom = bottom;
        this.scene?.setInsets(bottom);
        if (changed) this.makeRoom();
      },
    };
    return api;
  }

  /** Fetch an entity's child atlas and merge it in under that entity. */
  private async loadChild(id: string): Promise<void> {
    const world = this.world!;
    const entity = world.entities.get(id)!;
    const href = entity.raw.child_atlas!.href;
    try {
      const file = await this.host.child(this.files[entity.doc]!, href);
      const loaded = parseAtlas(file.text);
      for (const problem of loaded.problems) this.problems.push({ ...problem, pointer: `${href}${problem.pointer}` });
      if (!loaded.atlas) throw new Error(`${href} is not a valid atlas.`);
      this.files[world.addDoc(loaded.atlas, { under: id, url: file.url })] = file;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.problems.push({ severity: "warning", pointer: `/entities/${id}/child_atlas`, message });
      this.chrome.toast(message);
      this.onChange(new Set<keyof ViewState>(["theme"]));
    }
  }

  // -- files and keys ---------------------------------------------------------------------

  private pickFile(): void {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.multiple = true;
    input.onchange = () => void this.openFiles([...(input.files ?? [])]);
    input.click();
  }

  private async openFiles(list: File[]): Promise<void> {
    const texts = await Promise.all(list.filter((f) => f.name.endsWith(".json")).map(async (f) => [f.name, await f.text()] as const));
    if (!texts.length) return;
    dropped.clear();
    for (const [name, text] of texts) dropped.set(name, text);
    // The main atlas is the one that no other dropped file links to as a child.
    const linked = new Set<string>();
    for (const [, text] of texts) {
      for (const match of text.matchAll(/"href"\s*:\s*"([^"]+)"/g)) linked.add(match[1]!.split("/").pop()!);
    }
    const main = texts.find(([name]) => !linked.has(name) && !/\.(layout|overlay|runtime|live)\.json$/.test(name)) ?? texts[0]!;
    await this.open({ text: main[1], url: null, name: main[0] });
  }

  private bindGlobal(): void {
    // The app keeps the hash in step with replaceState, which fires no event, so a hashchange is
    // someone else's: an edited address, or the page around an embedded frame pointing it at a
    // flow or a part (ui/embed.ts). Go there, starting from no selection and no flow.
    window.addEventListener("hashchange", () => {
      if (!this.world || !this.store) return;
      this.store.set({ selection: null, flow: null, playing: false, ...this.validView(decodeView(location.hash)) });
    });
    this.root.addEventListener("dragover", (event) => event.preventDefault());
    this.root.addEventListener("drop", (event) => {
      event.preventDefault();
      void this.openFiles([...(event.dataTransfer?.files ?? [])]);
    });
    // Menus open where the reader pressed, whatever they pressed: a shape, a pin, a mark.
    // Menus open where the reader pressed, including on DOM pins like "Start", which the scene's hover never sees.
    // Click is caught too, since a pin can move under a still mouse between press and release.
    const press = (event: MouseEvent) => (this.pointer = { x: event.clientX, y: event.clientY });
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("click", press, true);
    window.addEventListener("keydown", (event) => {
      const target = event.target as HTMLElement;
      // Ctrl K (Cmd K) opens the palette from anywhere, the way most tools do.
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && this.api) {
        event.preventDefault();
        this.chrome.openSearch(this.api);
        return;
      }
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) || event.metaKey || event.ctrlKey) return;
      const { api, store } = this;
      if (!api || !store) return;
      const state = store.state;
      if (event.key === "/") {
        event.preventDefault();
        this.chrome.openSearch(api);
      } else if (event.key === "i" && !event.repeat) {
        // Info mode lasts as long as the key is held.
        store.set({ info: true });
      } else if (event.altKey && event.key === "ArrowLeft") {
        api.back();
      } else if (event.altKey && event.key === "ArrowRight") {
        api.forward();
      } else if (event.key === "x" && !event.repeat) {
        // X-ray the selected station, or put the X-rayed one back.
        const id = state.xray ?? (state.selection?.type === "entity" ? state.selection.id : null);
        if (id) api.xray(state.xray ? null : id);
      } else if (isDetailsKey(event) && state.selection) {
        // Opens and closes the details of what is picked, the way the tab on the right edge does.
        store.set({ panel: !state.panel });
      } else if (event.key === "Escape") {
        // One layer per press (pick 9B). Menus, cards, trays and docks (Stories, details, outline, matrix,
        // timeline) are put away first, in ui/escape.ts; a press reaches here only when none is open.
        this.unlight();
        if (state.panel && state.selection) store.set({ panel: false });
        else if (state.xray) api.xray(null);
        else if (state.selection) api.select(null);
        else if (state.flow) api.stopFlow();
        else if (state.trace) store.set({ trace: null });
        else if (state.filter) store.set({ filter: "" });
      } else if (event.key === "f") {
        api.fit();
      } else if (event.key === "Home") {
        event.preventDefault();
        api.squareUp?.();
      } else if (event.key === "?") {
        this.chrome.openHelp();
      } else if ((event.key === "o" || event.key === "m" || event.key === "n") && !event.altKey && !event.repeat) {
        // O the outline, M the matrix, N the overview map: the bar's Read switches, from the keys.
        if (event.key === "o") store.set({ outline: !state.outline });
        else {
          const name = event.key === "m" ? "matrix" : "map";
          const show = new Set(state.show);
          if (show.has(name)) show.delete(name);
          else show.add(name);
          store.set({ show });
        }
      } else if (event.key === "[" || event.key === "]") {
        const level = openLevel(api.world, state.open) + (event.key === "]" ? 1 : -1);
        if (level >= 0 && level <= levels(api.world)) api.explodeTo(level);
      } else if (state.flow && event.key === "ArrowRight") {
        api.setStep(state.flow.step + 1);
      } else if (state.flow && event.key === "ArrowLeft") {
        api.setStep(state.flow.step - 1);
      }
    });
    // Whatever Esc put away, a link lit beside its card goes too.
    window.addEventListener("keyup", (event) => event.key === "Escape" && this.unlight());
    // A Space tap plays and pauses a flow; Space held while scrolling slides the board instead.
    onSpaceTap({
      active: () => !!this.store?.state.flow,
      run: () => this.store?.set({ playing: !this.store.state.playing }),
    });
  }

  private bindInfoKey(): void {
    // Name pins are page elements over the canvas, so the press is read on the window.
    window.addEventListener("pointerdown", (event) => (this.pressed = { x: event.clientX, y: event.clientY }), true);
    const off = () => this.store?.state.info && this.store.set({ info: false });
    window.addEventListener("keyup", (event) => event.key === "i" && off());
    window.addEventListener("blur", off);
  }

  /** For tests and screenshots. */
  debug() {
    return {
      world: this.world,
      store: this.store,
      scene: this.scene,
      frame: () => this.frame,
      api: this.api,
      loading: loading.times,
      /** Every registered layout, in Settings order: the scripts that try each one (smoke, lag) read this. */
      layouts: () => strategies.entries().map(([name, s]) => ({ name, label: s.label, mode: s.mode })),
      /** The Stories dock on screen, for a tuner page to rehearse a chapter (story/dock.ts). */
      stories: () => storyDock(),
      /** What Esc would put away, in order (ui/escape.ts). */
      escapes: () => openOverlays(),
      /** After the look knobs (`knobs("look")`, scene/look.ts) changed in place: lights, passes and materials again, nothing moves. */
      restyle: () => {
        lookByHand();
        this.scene?.restyle();
      },
      /** Look choices a layout keeps in one object (knobs.ts), by name: change in place, then `retune()`. */
      knobs: (name: string) => knobs.get(name),
      /**
       * After a layout's knobs changed in place (a tuner page): forget every look, layout and route, and draw again.
       * `light` keeps the layout and routes and only draws again: enough for knobs that change no look or place on
       * the map (how a part opens, say), and many times quicker on a big map. The camera stays where it is.
       */
      retune: (light = false) => {
        if (!this.world || !this.store) return;
        if (!light) {
          this.world.revision++;
          this.cache = { version: this.cache.version + 1 };
        }
        this.retuning = true;
        try {
          this.onChange(new Set<keyof ViewState>(["open", "strategy"]));
        } finally {
          this.retuning = false;
        }
      },
      /** A fingerprint of what the frame on screen draws (view/signature.ts), or null before a map is open. */
      signature: () => (this.frame ? frameSignature(this.frame) : null),
      /**
       * The fingerprint of the frame the knobs would give, without drawing it: `set` changes knobs in place, a
       * frame is composed aside (its own layout cache, routed here and now), then `reset` puts them back. The
       * scene, the camera and the frame on screen are left as they were.
       */
      probe: (set: () => void, reset: () => void) => {
        const { world, store } = this;
        if (!world || !store) return null;
        world.revision++;
        try {
          set();
          const options = this.composeOptions(world, store.state);
          return frameSignature(compose(world, store.state, { ...options, cache: { version: -1 }, later: undefined }));
        } finally {
          reset();
          world.revision++;
        }
      },
      /** Nothing is still easing into place, compiling, flying or waiting for routes: a picture now is the picture. */
      settled: () => {
        const scene = this.scene as unknown as { unsettled?: Set<unknown>; cameraMove?: unknown; compiling?: unknown } | null;
        if (!scene || !this.frame) return false;
        return !this.frame.routesPending && !scene.cameraMove && !scene.compiling && !(scene.unsettled?.size ?? 0);
      },
      /** How deep the map opens (view/visible.ts): the number of levels and the one on screen. */
      depth: () => {
        if (!this.world || !this.store) return null;
        const at = openLevel(this.world, this.store.state.open);
        const level = openToLevel(this.world, at);
        const open = this.store.state.open;
        // `exact`: what is open is that level and nothing more (the opening view may open more than a level).
        return { levels: levels(this.world), at, exact: level.size === open.size && [...open].every((id) => level.has(id)) };
      },
      /** Open the map to a level without moving the camera, as a tuner page's situation does. */
      openTo: (level: number) => {
        if (!this.world || !this.store) return;
        this.store.set({ open: openToLevel(this.world, level), tierCap: null });
        this.store.flush();
      },
      /** The viewer roles (team/lens.ts) this map offers, for a page that frames it in embed mode. */
      lenses: () => (this.api ? [...lensesOf(this.api).values()].map((lens) => ({ id: lens.id, name: lens.name })) : []),
      /** Look through a role's lens, or none, without remembering it in this browser as the reader's own pick. */
      lens: (id: string | null) => {
        if (!this.api) return;
        let kept: string | null = null;
        try {
          kept = localStorage.getItem("codeatlas.role");
        } catch {
          // Storage may be off.
        }
        applyLens(this.api, id);
        try {
          if (kept == null) localStorage.removeItem("codeatlas.role");
          else localStorage.setItem("codeatlas.role", kept);
        } catch {
          // As above.
        }
      },
      /** A tuner page drives this frame: keep its layout and theme switches out of the file beside the atlas. */
      holdSaves: () => {
        this.savesHeld = true;
      },
    };
  }
}


