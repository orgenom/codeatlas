// Everything on screen that is not the 3D scene or the detail panel: the
// toolbar, the controls, the flow strip, search, the outline, settings, the
// click card and the welcome screen. Each function builds or refreshes one
// piece from the current state.
import type { Problem } from "../atlas/load";
import type { ViewState } from "../view/state";
import type { Api } from "./api";
import { add, clear, h } from "./dom";
import { describer, type Action } from "./describe";
import { bar as barHooks, barTrays, claimed, findAnswers } from "./answers";
import { settings } from "./settings";
import { facet, facetNames, format, type Legend } from "../view/facets";
import { unknownKeys } from "../view/filter";
import { layers } from "../view/layers";
import { levels, openLevel } from "../view/visible";
import { storyDock } from "../story/dock";
import { fillShow, hiddenCount } from "./show";
import type { DataRef } from "../scene/dataref";
import { readCovers } from "./covers";

export interface Chrome {
  root: HTMLElement;
  panel: HTMLElement;
  /** Refresh every piece that depends on state. */
  update(api: Api, changed: ReadonlySet<keyof ViewState> | null): void;
  /** The card that says what a clicked thing is, beside the click. A null ref puts it away. */
  describe(api: Api | null, ref: DataRef | null, x: number, y: number): void;
  /** A list of things to do, at a point on the page. An empty list closes it. */
  menu(actions: Action[], x: number, y: number): void;
  toast(message: string): void;
  openSearch(api: Api): void;
  /** Show what the mouse and keys do. */
  openHelp(): void;
  welcome(options: WelcomeOptions | null): void;
}

export interface WelcomeOptions {
  problems: Problem[];
  fileName?: string;
  onOpenFile(): void;
  onExample?: () => void;
}

/** The trace chip's words: "down" follows links to what the part feeds, "up" to what feeds it. */
export function traceLabel(dir: "up" | "down", name: string): string {
  return dir === "down" ? `What ${name} feeds` : `What feeds ${name}`;
}

const set = <T>(s: ReadonlySet<T>, value: T, on: boolean): Set<T> => {
  const next = new Set(s);
  if (on) next.add(value);
  else next.delete(value);
  return next;
};

export function createChrome(host: HTMLElement): Chrome {
  // Everything you can do lives in one bar along the bottom. Bigger choices open a
  // tray upward from their button, one tray at a time. What is in force (a filter,
  // a trace, a playing flow) shows just above the bar, each with a way out.
  const crumb = h("nav", { class: "crumb", "aria-label": "Where you are", "data-cover": "top" });
  const bar = h("div", { class: "bar surface", role: "toolbar", "aria-label": "Viewer", "data-cover": "bottom" });
  const tray = h("div", { class: "tray surface" });
  const chips = h("div", { class: "in-force" });
  const strip = h("div", { class: "strip surface" });
  const panel = h("aside", { class: "panel surface", "aria-label": "Details", "data-cover": "right" });
  const outline = h("nav", { class: "outline surface", "aria-label": "Outline", "data-cover": "left" });
  const card = h("div", { class: "card surface" });
  const toast = h("div", { class: "toast surface", role: "status" });
  const welcome = h("div", { class: "welcome" });
  const menu = h("div", { class: "menu surface", role: "menu" });
  for (const el of [tray, strip, panel, outline, card, toast, welcome, menu]) el.hidden = true;
  const root = h("div", { class: "chrome" }, crumb, chips, strip, panel, outline, tray, bar, card, toast, welcome, menu);
  window.addEventListener("pointerdown", (event) => {
    if (!menu.contains(event.target as Node)) menu.hidden = true;
    card.hidden = true;
  }, true);
  window.addEventListener("keydown", (event) => event.key === "Escape" && (menu.hidden = card.hidden = true), true);
  // Up and Down step through the menu and wrap; Home and End jump. The keys stop here, so the camera stays put.
  menu.addEventListener("keydown", (event) => {
    const items = [...menu.querySelectorAll<HTMLElement>(".menu-item")];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[event.key];
    if (to === undefined || !items.length) return;
    event.preventDefault();
    event.stopPropagation();
    items[(to + items.length) % items.length]!.focus();
  });
  host.append(root);
  barHooks.find = (text: string) => {
    if (!lastApi) return;
    findInput.value = text;
    findInput.focus();
    findInput.dispatchEvent(new Event("input"));
  };
  barHooks.openTray = (name: string) => {
    const api = lastApi;
    const item = barTrays.get(name);
    if (!api || !item || trayKind === name) return;
    toggleTray(name, bar.querySelector<HTMLElement>(`[data-tray="${name}"]`), () => item.fill(api, tray, closeTray));
  };

  let toastTimer = 0;
  let lastApi: Api | null = null;

  // -- trays ------------------------------------------------------------------------

  let trayKind: string | null = null;
  let trayAnchor: HTMLElement | null = null;
  let trayFill: (() => void) | null = null;
  const closeTray = () => {
    if (!trayKind) return;
    tray.hidden = true;
    trayKind = null;
    trayFill = null;
    if (lastApi) renderBar(lastApi);
  };
  /** Fill the tray again in place, keeping it over its button. */
  const refillTray = () => {
    if (!trayKind || !trayFill) return;
    const scroll = tray.scrollTop;
    clear(tray);
    trayFill();
    tray.scrollTop = scroll;
    placeTray();
  };
  const placeTray = () => {
    const anchor = trayKind ? bar.querySelector<HTMLElement>(`[data-tray="${trayKind}"]`) ?? trayAnchor : trayAnchor;
    if (!anchor) return;
    const bounds = root.getBoundingClientRect();
    const at = anchor.getBoundingClientRect();
    const width = tray.offsetWidth;
    tray.style.left = `${Math.max(12, Math.min(at.left - bounds.left, bounds.width - width - 12))}px`;
  };
  const toggleTray = (kind: string, anchor: HTMLElement | null, fill: () => void) => {
    if (trayKind === kind) return closeTray();
    trayKind = kind;
    trayAnchor = anchor;
    trayFill = fill;
    tray.hidden = false;
    tray.dataset.kind = kind;
    refillTray();
    if (lastApi) renderBar(lastApi);
  };
  const trayButton = (api: Api, kind: string, fill: () => void, label: (string | HTMLElement)[], props: Record<string, unknown> = {}) =>
    h(
      "button",
      {
        class: "ghost",
        "data-tray": kind,
        "aria-expanded": String(trayKind === kind),
        "aria-pressed": String(trayKind === kind),
        ...props,
        onclick: (event: Event) => toggleTray(kind, event.currentTarget as HTMLElement, fill),
      },
      ...label,
    );

  // -- find or filter ---------------------------------------------------------------

  /** Keep what matches solid while typing. Off, the box only finds things to fly to. */
  let keep = true;
  let query = "";
  let matches: string[] = [];
  let cursor = 0;
  const findInput = h("input", {
    class: "find",
    // Not type=search: there Esc empties the box, and so the filter, as it closes.
    type: "text",
    placeholder: "Find or filter…",
    "aria-label": "Find or filter",
    autocomplete: "off",
  }) as HTMLInputElement;

  function findMatches(api: Api, text: string): string[] {
    // Only the plain words: `kind:module` narrows the scene, it is not a name.
    const words = text.toLowerCase().split(/\s+/).filter((w) => w && !/[:=<>]/.test(w));
    if (!words.length) return [];
    return [...api.world.entities.values()]
      .map((e) => {
        const name = e.raw.name.toLowerCase();
        const rest = [e.raw.kind, e.id, ...(e.raw.tags ?? []), ...(e.raw.tech ?? []), e.raw.summary ?? ""].join(" ").toLowerCase();
        const hit = words.every((w) => name.includes(w) || rest.includes(w));
        const score = words.every((w) => name.includes(w)) ? (name.startsWith(words[0]!) ? 0 : 1) : 2;
        return { id: e.id, hit, score };
      })
      .filter((m) => m.hit)
      .sort((a, b) => a.score - b.score || a.id.localeCompare(b.id))
      .slice(0, 10)
      .map((m) => m.id);
  }

  function fillFind(api: Api): void {
    const { state } = api.store;
    const frame = api.frame();
    const unknown = unknownKeys(api.world, state.filter);
    const go = (id: string) => fly(api, id);
    const example = (term: string) =>
      h("button", { class: "chip", onclick: () => api.store.set({ filter: term, selection: null, trace: null }) }, term);
    const answers = findAnswers.entries().filter(([, a]) => a.claims(query)).map(([, a]) => a.render(api, query, closeTray));
    add(tray,
      answers,
      matches.length > 0 &&
        h(
          "ul",
          { class: "results" },
          matches.map((id, i) => {
            const entity = api.world.entities.get(id)!;
            const path = api.world.ancestors(id).reverse().map((a) => api.world.entities.get(a)!.raw.name).join(" / ");
            return h(
              "li",
              { class: i === cursor ? "is-active" : "", onclick: () => go(id), title: "Fly there" },
              h("span", { class: "name" }, entity.raw.name),
              h("span", { class: "kind" }, entity.raw.kind),
              h("span", { class: "path" }, path),
            );
          }),
        ),
      query && !matches.length && !answers.some(Boolean) && h("p", { class: "hint" }, "No names match. The filter still applies to kinds, tags and facts."),
      h(
        "div",
        { class: "setting" },
        h(
          "button",
          {
            "aria-pressed": String(keep),
            title: "While on, what you type keeps the matches solid and turns the rest to glass.",
            onclick: () => {
              keep = !keep;
              api.store.set({ filter: keep ? query : "" });
              refillTray();
            },
          },
          "Keep only matches solid",
        ),
        state.filter && frame?.matched != null && h("span", { class: "hint" }, `${frame.matched} of ${api.world.entities.size}`),
      ),
      unknown.length > 0 &&
        h("p", { class: "hint warn" }, `Nothing here is called ${unknown.join(", ")}. Try ${facetNames(api.world).slice(0, 6).join(", ")}, tag, tech, name, in.`),
      h("h3", {}, "Try"),
      h("div", { class: "chips" }, ["kind:module", "risks>0", "tech:python", "flows>=2", "notes>0"].map(example)),
      h("p", { class: "hint" }, "Words match names. key:value contains, key=value is exact, and > < >= <= compare numbers. Enter flies to the first name."),
    );
  }

  /** Go to a thing found by name. Plain words were only a search, so they stop filtering once you arrive. */
  function fly(api: Api, id: string): void {
    closeTray();
    findInput.blur();
    if (!/[:=<>]/.test(query)) {
      query = "";
      if (api.store.state.filter && !/[:=<>]/.test(api.store.state.filter)) api.store.set({ filter: "" });
    }
    api.reveal(id);
  }

  findInput.addEventListener("focus", () => {
    if (!lastApi) return;
    query = findInput.value;
    matches = findMatches(lastApi, query);
    if (trayKind !== "find") toggleTray("find", findInput, () => fillFind(lastApi!));
  });
  findInput.addEventListener("input", () => {
    const api = lastApi;
    if (!api) return;
    query = findInput.value;
    matches = findMatches(api, query);
    cursor = 0;
    // A question is answered, not used as a filter: its words would hide everything.
    if (keep) api.store.set({ filter: claimed(query) ? "" : query, selection: null, trace: null });
    if (trayKind !== "find") toggleTray("find", findInput, () => fillFind(api));
    else refillTray();
  });
  findInput.addEventListener("keydown", (event) => {
    event.stopPropagation();
    const api = lastApi;
    if (!api) return;
    if (event.key === "Escape") {
      closeTray();
      findInput.blur();
    } else if (event.key === "Enter" && matches[cursor] && !claimed(query)) {
      fly(api, matches[cursor]!);
    } else if (event.key === "Enter" && claimed(query)?.enter) {
      closeTray();
      findInput.blur();
      claimed(query)!.enter!(api, query);
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && matches.length) {
      cursor = (cursor + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
      refillTray();
      event.preventDefault();
    }
  });

  // -- the bar ----------------------------------------------------------------------

  const sep = () => h("span", { class: "sep", "aria-hidden": "true" });
  /** Panels that a switch in the bar shows or hides, when this atlas has something for them. */
  const PANELS: [string, string, string][] = [
    ["matrix", "Matrix", "Who depends on whom, as a grid"],
    ["map", "Map", "The whole floor from above. Click it to look there."],
    ["timeline", "Timeline", "Wind the map back through git history or live data (, and . step)"],
  ];

  function renderBar(api: Api): void {
    lastApi = api;
    const { state } = api.store;
    const world = api.world;
    const errors = api.problems.filter((p) => p.severity === "error").length;
    const go = api.canGo();
    const total = levels(world);
    const level = openLevel(world, state.open);
    const levelText = level === 0 ? "closed" : level === total ? "all parts" : `${level} of ${total}`;
    const colour = state.colorBy !== "atlas" ? facet(world, state.colorBy)?.label : null;
    const off = hiddenCount(state);
    const hasStories = root.classList.contains("has-stories");
    const storiesOpen = root.classList.contains("stories-open");
    if (document.activeElement !== findInput) findInput.value = state.filter;
    findInput.classList.toggle("is-unknown", unknownKeys(world, state.filter).length > 0);
    const toggleShow = (name: string) => api.store.set({ show: set(state.show, name, !state.show.has(name)) });
    // The bar is rebuilt around the one input, so typing never loses focus.
    for (const child of [...bar.children]) if (child !== findInput) child.remove();
    // Moving a focused input blurs it, so the input stays put and the rest is built around it.
    if (findInput.parentElement !== bar) bar.append(findInput);
    findInput.before(
      h("button", { class: "ghost nav", title: "Back to the previous view (Alt+Left)", "aria-label": "Back", disabled: !go.back, onclick: () => api.back() }, "‹"),
      h("button", { class: "ghost nav", title: "Forward (Alt+Right)", "aria-label": "Forward", disabled: !go.forward, onclick: () => api.forward() }, "›"),
    );
    add(bar,
      sep(),
      total > 0 &&
        h(
          "div",
          { class: "stepper", role: "group", "aria-label": "Explode", title: "Open the system one level at a time ([ and ]). Links stay attached." },
          h("span", { class: "bar-label" }, "Explode"),
          h("button", { class: "ghost", "aria-label": "One level less", disabled: level === 0, onclick: () => api.explodeTo(level - 1) }, "−"),
          h("span", { class: "stepper-value" }, levelText),
          h("button", { class: "ghost", "aria-label": "One level more", disabled: level >= total, onclick: () => api.explodeTo(level + 1) }, "+"),
        ),
      sep(),
      trayButton(api, "look", () => fillLook(api), [h("i", { class: "swatch", "aria-hidden": "true" }), colour ? `Colour: ${colour}` : "Colour"], {
        title: "What colour, height and base stand for, with the legend",
      }),
      trayButton(api, "show", () => fillShow(api, tray, PANELS.map(([p]) => p), refillTray), [off ? `Show · ${off} off` : "Show"], {
        title: "What is drawn: parts, links, marks, overlays, boundaries, names, and saved views",
      }),
      hasStories &&
        h(
          "button",
          {
            class: "ghost",
            "aria-pressed": String(storiesOpen),
            title: "Stories and flows, as a storyboard you can step through",
            onclick: () => {
              closeTray();
              const dock = storyDock();
              if (!dock) return;
              if (storiesOpen) dock.close();
              else dock.open();
            },
          },
          h("span", { class: "play-glyph", "aria-hidden": "true" }, "▶"),
          "Stories",
        ),
      barTrays
        .entries()
        .filter(([, t]) => t.available(api))
        .map(([name, t]) => trayButton(api, name, () => t.fill(api, tray, closeTray), [t.label(api)], { title: t.title })),
      h("span", { class: "spacer" }),
      h("button", { class: "ghost", "aria-pressed": String(state.outline), title: "Everything as a tree", onclick: () => api.store.set({ outline: !state.outline }) }, "Outline"),
      PANELS.filter(([name]) => layers.get(name)?.available(world)).map(([name, label, hint]) =>
        h("button", { class: "ghost", "aria-pressed": String(state.show.has(name)), title: hint, onclick: () => toggleShow(name) }, label),
      ),
      sep(),
      h("button", { class: "ghost", title: "Frame the whole scene (f)", onclick: () => api.fit() }, "Fit"),
      trayButton(api, "settings", () => renderSettings(api), ["⚙"], { title: "Layout, camera, theme, motion", "aria-label": "Settings", class: "ghost icon" }),
      trayButton(api, "help", renderHelp, ["?"], { title: "What the mouse and keys do (?)", "aria-label": "Controls", class: "ghost icon" }),
      api.problems.length > 0 &&
        trayButton(api, "problems", () => renderProblems(api.problems), [errors ? `${errors} errors` : `${api.problems.length} findings`], {
          title: "What the validator found",
          class: `ghost badge${errors ? " bad" : ""}`,
        }),
    );
  }

  /** Top left: the atlas, and where the selection sits in it. Each name is a way back up. */
  function renderCrumb(api: Api): void {
    const meta = api.world.root?.atlas.meta as { title?: string; description?: string } | undefined;
    const selection = api.store.state.selection;
    const id = selection?.type === "entity" ? selection.id : null;
    const path = id ? [...api.world.ancestors(id).reverse(), id] : [];
    const title = meta?.title ?? "Atlas";
    // A root part named like the atlas itself is the title: say it once, and the title goes there.
    const top = path[0] !== undefined && api.world.entities.get(path[0])?.raw.name === title ? path.shift() : undefined;
    clear(crumb);
    add(crumb,
      top !== undefined
        ? h("button", { class: "ghost crumb-title", title: meta?.description ?? undefined, onclick: () => api.reveal(top) }, h("strong", {}, title))
        : h("strong", { title: meta?.description ?? undefined }, title),
      path.map((at) => [h("span", { class: "crumb-sep", "aria-hidden": "true" }, "›"), h("button", { class: "ghost", onclick: () => api.reveal(at) }, api.world.entities.get(at)?.raw.name ?? at)]),
    );
  }

  /** Just above the bar: what is narrowing the scene right now, each with a way out. */
  function renderChips(api: Api): void {
    const { state } = api.store;
    const frame = api.frame();
    clear(chips);
    add(chips,
      state.filter &&
        h(
          "span",
          { class: "chip surface in-force-chip" },
          "Keeping ",
          h("code", {}, state.filter),
          frame?.matched != null && h("span", { class: "hint" }, ` · ${frame.matched} match`),
          h("button", { class: "ghost small", title: "Clear the filter", "aria-label": "Clear the filter", onclick: () => api.store.set({ filter: "" }) }, "×"),
        ),
      state.trace &&
        h(
          "span",
          { class: "chip surface in-force-chip" },
          traceLabel(state.trace.dir, api.world.entities.get(state.trace.id)?.raw.name ?? state.trace.id),
          h("button", { class: "ghost small", title: "Follow fewer links", onclick: () => api.store.set({ trace: { ...state.trace!, hops: state.trace!.hops === 0 ? 3 : Math.max(1, state.trace!.hops - 1) } }) }, "−"),
          h("span", { title: "How many links are followed" }, state.trace.hops === 0 ? "all" : String(state.trace.hops)),
          h("button", { class: "ghost small", title: "Follow more links", onclick: () => api.store.set({ trace: { ...state.trace!, hops: state.trace!.hops === 0 ? 0 : state.trace!.hops + 1 } }) }, "+"),
          h("button", { class: "ghost small", title: "Stop tracing", "aria-label": "Stop tracing", onclick: () => api.store.set({ trace: null }) }, "×"),
        ),
    );
    chips.hidden = !chips.children.length;
  }

  // -- the Colour tray (the Show tray is in ui/show.ts) --------------------------------------------------

  function fillLook(api: Api): void {
    add(tray,
      h("div", { class: "tray-grid" },
        channelChooser(api, "Colour", "colorBy", "What the colour of a shape stands for.", false),
        channelChooser(api, "Height", "sizeBy", "What the height of a shape stands for.", true),
        channelChooser(api, "Base", "baseBy", "What the footprint of a shape stands for. Changing it lays the scene out again.", true),
      ),
      renderLegend(api, api.frame()?.encoding.legend ?? null) ?? h("p", { class: "hint" }, "Choose a colour to get a legend. Each of its entries is a filter."),
    );
  }

  // -- what the channels show, and the legend ---------------------------------------

  /** One chooser for what a visual channel stands for. */
  function channelChooser(api: Api, label: string, key: "colorBy" | "sizeBy" | "baseBy", hint: string, numbersOnly: boolean): HTMLElement {
    const current = api.store.state[key];
    const names = facetNames(api.world).filter((n) => !numbersOnly || facet(api.world, n)?.kind === "number");
    return h(
      "label",
      { class: "control", title: hint },
      h("span", {}, label),
      h(
        "select",
        { onchange: (event) => api.store.set({ [key]: (event.target as HTMLSelectElement).value } as Partial<ViewState>) },
        h("option", { value: "atlas" }, "as the atlas has it"),
        names.map((n) => {
          const f = facet(api.world, n)!;
          const option = h("option", { value: n, title: f.meaning }, f.label);
          option.selected = current === n;
          return option;
        }),
      ),
    );
  }

  /** The legend is a control: each entry filters the scene to what it stands for. */
  function renderLegend(api: Api, legend: Legend | null): HTMLElement | null {
    if (!legend) return null;
    const { filter } = api.store.state;
    const toggle = (term: string) => api.store.set({ filter: filter === term ? "" : term, selection: null, trace: null });
    if (legend.kind === "category") {
      return h(
        "div",
        { class: "legend" },
        legend.entries.map((entry) => {
          const term = /\s/.test(entry.value) ? `${legend.facet}="${entry.value}"` : `${legend.facet}=${entry.value}`;
          const other = entry.value === "other";
          return h(
            "button",
            { class: "legend-entry", disabled: other, "aria-pressed": String(filter === term), title: other ? "Everything else" : `Show only ${entry.value}`, onclick: () => toggle(term) },
            h("i", { style: `background:${entry.color}` }),
            h("span", {}, entry.value),
            h("span", { class: "legend-count" }, String(entry.count)),
          );
        }),
      );
    }
    const middle = Math.round(Math.expm1(Math.log1p(legend.max - legend.min) / 2) + legend.min);
    const stop = (label: string, term: string, hint: string) =>
      h("button", { class: "legend-stop", "aria-pressed": String(filter === term), title: hint, onclick: () => toggle(term) }, label);
    return h(
      "div",
      { class: "legend" },
      h("div", { class: "legend-ramp", style: `background:linear-gradient(90deg, ${legend.colors.join(", ")})` }),
      h(
        "div",
        { class: "legend-stops" },
        stop(format(legend.min), `${legend.facet}<${middle}`, `Show only the lower half: below ${format(middle, legend.unit)}`),
        stop(format(middle), `${legend.facet}>=${middle}`, `Show only the upper half: ${format(middle, legend.unit)} and above`),
        h("span", { title: legend.unit }, format(legend.max)),
      ),
    );
  }

  function renderSettings(api: Api): void {
    const { state } = api.store;
    add(tray, h("h3", {}, "Settings"));
    for (const [, setting] of settings.entries()) {
      // Names live in the Show tray, beside the other things drawn over the map.
      if (setting.key === "labels") continue;
      add(tray, 
        h(
          "div",
          { class: "setting" },
          h("span", {}, setting.label),
          h(
            "div",
            { class: "segmented" },
            setting.options().map((option) =>
              h(
                "button",
                {
                  title: option.hint,
                  "aria-pressed": String(state[setting.key] === option.value),
                  onclick: () => api.store.set({ [setting.key]: option.value } as Partial<ViewState>),
                },
                option.label,
              ),
            ),
          ),
          setting.notes && h("ul", { class: "setting-notes" }, setting.notes(state[setting.key]).map((note) => h("li", {}, note))),
        ),
      );
    }
    const pins = api.pins();
    add(tray, 
      h(
        "div",
        { class: "setting" },
        h("span", { title: "Hold Shift and drag a shape to move it." }, `Moved shapes: ${pins}`),
        h(
          "div",
          { class: "segmented" },
          h("button", { disabled: pins === 0, onclick: () => (api.resetLayout(), refillTray()) }, "Reset"),
          h("button", { title: "Download the sidecar file", onclick: () => api.downloadSidecar() }, "Save file"),
        ),
      ),
      h("div", { class: "setting" }, h("span", {}, "Atlas"), h("div", { class: "segmented" }, h("button", { onclick: () => api.openFile() }, "Open another…"))),
    );
  }

  /** Everything the mouse and keys do, in one place. */
  const KEYS: [string, string][] = [
    ["Hover", "Outline it and show its name"],
    ["Click", "Select it and show a card: what it is and what its colour, height and base stand for"],
    ["Double-click", "Open or close a container"],
    ["Right-click", "Trace, isolate, centre, copy a link, play a flow"],
    ["Stories", "In the bar: stories and every flow, as a storyboard you can step through"],
    ["Drag", "Slide the view"],
    ["Right-drag", "Turn the camera"],
    ["Scroll", "Zoom towards the pointer"],
    ["W A S D, Q E", "Fly. Shift goes faster"],
    ["Shift-drag", "Move a shape"],
    ["[ and ]", "Explode one level less or more"],
    ["Hold i", "Name everything and show every mark"],
    ["/", "Find or filter: a name flies there, kind:module keeps matches solid"],
    ["f", "Frame the whole scene"],
    ["x", "X-ray the selected station into its files and symbols"],
    [", and .", "Step the open timeline back and forward"],
    ["Alt ← and →", "Back and forward"],
    ["Esc", "Clear the selection, then the flow, the trace and the filter"],
  ];
  function renderHelp(): void {
    add(tray, h("h3", {}, "Controls"), h("dl", { class: "keys" }, KEYS.flatMap(([key, does]) => [h("dt", {}, key), h("dd", {}, does)])));
  }

  function renderProblems(problems: Problem[]): void {
    add(tray, 
      h("h3", {}, "What the validator found"),
      h(
        "ul",
        { class: "problems" },
        problems.slice(0, 80).map((p) => h("li", { class: p.severity }, h("code", {}, p.code ? `${p.code} ${p.pointer}` : p.pointer), " ", p.message)),
      ),
    );
  }

  // -- flow strip -------------------------------------------------------------------

  function renderStrip(api: Api): void {
    const { state } = api.store;
    const flow = state.flow && api.world.flows.find((f) => f.id === state.flow!.id);
    // With the Stories dock open, the dock shows the step. The caption is printed once.
    strip.hidden = !flow || root.classList.contains("stories-open");
    if (strip.hidden || !flow) return;
    const index = state.flow!.step;
    const step = index > 0 ? flow.steps[index - 1] : null;
    const last = flow.steps.length;
    clear(strip);
    add(strip, 
      h(
        "div",
        { class: "strip-steps", role: "tablist", "aria-label": flow.raw.name },
        h("button", { class: "step trigger", title: flow.raw.trigger, "aria-current": String(index === 0), onclick: () => api.setStep(0) }, "▸"),
        flow.steps.map((s, i) =>
          h(
            "button",
            { class: `step${s.raw.condition ? " conditional" : ""}`, title: s.raw.caption, "aria-current": String(index === i + 1), onclick: () => api.setStep(i + 1) },
            String(i + 1),
          ),
        ),
      ),
      // The caption is the one line of text on screen during playback.
      h(
        "p",
        { class: "caption" },
        step ? step.raw.caption : flow.raw.trigger,
        step?.raw.condition && h("button", { class: "chip only-when", title: step.raw.condition, onclick: () => api.store.set({ panel: true, selection: null }) }, "only when…"),
      ),
      h(
        "div",
        { class: "strip-buttons" },
        h("button", { class: "ghost", "aria-label": "Previous step", disabled: index === 0, onclick: () => api.setStep(index - 1) }, "‹"),
        h(
          "button",
          { class: "ghost", "aria-label": state.playing ? "Pause" : "Play", onclick: () => api.store.set({ playing: !state.playing }) },
          state.playing ? "❚❚" : "▶",
        ),
        h("button", { class: "ghost", "aria-label": "Next step", disabled: index >= last, onclick: () => api.setStep(index + 1) }, "›"),
        h("button", { class: "ghost", "aria-label": "Close the flow", onclick: () => api.stopFlow() }, "×"),
      ),
    );
  }

  // -- outline ----------------------------------------------------------------------

  function renderOutline(api: Api): void {
    const { state } = api.store;
    outline.hidden = !state.outline;
    if (!state.outline) return;
    const selected = state.selection?.type === "entity" ? state.selection.id : null;
    const item = (id: string): HTMLElement => {
      const entity = api.world.entities.get(id)!;
      const open = state.open.has(id);
      const expandable = entity.children.length > 0 || Boolean(entity.raw.child_atlas);
      return h(
        "li",
        {},
        h(
          "div",
          { class: `outline-row${selected === id ? " is-selected" : ""}` },
          expandable
            ? h("button", { class: "twist", "aria-label": open ? "Close" : "Open", onclick: () => void api.toggleOpen(id) }, open ? "▾" : "▸")
            : h("span", { class: "twist" }),
          h("button", { class: "outline-name", title: entity.raw.summary ?? undefined, onclick: () => api.reveal(id) }, entity.raw.name),
          h("span", { class: "outline-kind" }, entity.raw.kind),
        ),
        open && entity.children.length > 0 && h("ul", {}, entity.children.map(item)),
      );
    };
    const scroll = outline.scrollTop;
    clear(outline);
    add(outline, h("ul", { class: "tree" }, api.world.roots.map(item)));
    outline.scrollTop = scroll;
  }

  // -- the rest ---------------------------------------------------------------------

  const chrome: Chrome = {
    root,
    panel,
    update(api, changed) {
      const any = (...keys: (keyof ViewState)[]) => !changed || keys.some((k) => changed.has(k));
      lastApi = api;
      renderBar(api);
      if (any("selection", "open")) renderCrumb(api);
      renderChips(api);
      if (trayKind && trayKind !== "find") refillTray();
      else if (trayKind === "find" && any("filter")) refillTray();
      if (any("flow", "playing")) renderStrip(api);
      if (any("outline", "open", "selection")) renderOutline(api);
      root.classList.toggle("has-strip", !strip.hidden);
      root.classList.toggle("has-outline", api.store.state.outline);
      root.classList.toggle("has-panel", !panel.hidden);
    },
    describe(api, ref, x, y) {
      // A click that brought up a choice (a walker with several stories) shows the choice, not the card.
      const content = api && ref && menu.hidden ? (describer(ref)?.card(ref, api) ?? null) : null;
      card.hidden = !content;
      if (!api || !content) return;
      clear(card);
      add(card,
        h("strong", {}, content.title),
        h("span", { class: "kind" }, content.kind),
        content.text && h("p", {}, content.text),
        content.rows?.length ? h("dl", {}, content.rows.map((row) => [h("dt", {}, row.label), h("dd", {}, row.value)])) : null,
      );
      // The card comes after the click, so its "Click to …" hint has already happened.
      // Placed once the click's own changes are drawn (a panel may have opened), clear of every bar and panel.
      const place = () => {
        const bounds = host.getBoundingClientRect();
        const cover = readCovers(host);
        const [w, hgt] = [card.offsetWidth, card.offsetHeight];
        const px = x - bounds.left;
        const py = y - bounds.top;
        const right = bounds.width - cover.right - 8;
        const bottom = bounds.height - cover.bottom - 8;
        const left = px + 16 + w <= right ? px + 16 : px - 16 - w;
        const top = py + 18 + hgt <= bottom ? py + 18 : py - 18 - hgt;
        card.style.left = `${Math.max(cover.left + 8, Math.min(left, right - w))}px`;
        card.style.top = `${Math.max(cover.top + 8, Math.min(top, bottom - hgt))}px`;
      };
      place();
      requestAnimationFrame(() => requestAnimationFrame(place));
    },
    menu(actions, x, y) {
      menu.hidden = !actions.length;
      if (!actions.length) return;
      clear(menu);
      add(menu, actions.map((action) => h("button", { class: "menu-item", role: "menuitem", title: action.hint, onclick: () => ((menu.hidden = true), action.run()) }, action.label)));
      const bounds = host.getBoundingClientRect();
      menu.style.left = `${Math.max(8, Math.min(x - bounds.left, bounds.width - menu.offsetWidth - 8))}px`;
      menu.style.top = `${Math.max(8, Math.min(y - bounds.top, bounds.height - menu.offsetHeight - 8))}px`;
      // Focus goes in, so the arrow keys walk the items and Enter runs one.
      menu.querySelector<HTMLElement>(".menu-item")?.focus({ preventScroll: true });
    },
    toast(message) {
      toast.textContent = message;
      toast.hidden = false;
      window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => (toast.hidden = true), 4200);
    },
    openSearch: (api) => {
      lastApi = api;
      findInput.focus();
      findInput.select();
    },
    openHelp: () => toggleTray("help", null, renderHelp),
    welcome(options) {
      welcome.hidden = !options;
      clear(welcome);
      if (!options) return;
      const failed = options.problems.length > 0;
      add(welcome, 
        h(
          "div",
          { class: "welcome-box surface" },
          h("h1", {}, failed ? "This atlas could not be shown" : "CodeAtlas"),
          failed
            ? h("p", {}, `${options.fileName ?? "The file"} is not a valid atlas. Run codeatlas validate on it for the full report.`)
            : h("p", {}, "A 3D map of a codebase. Drop an atlas file anywhere on this page, or choose one."),
          failed &&
            h(
              "ul",
              { class: "problems" },
              options.problems.slice(0, 12).map((p) => h("li", { class: p.severity }, h("code", {}, p.code ? `${p.code} ${p.pointer}` : p.pointer), " ", p.message)),
              options.problems.length > 12 && h("li", {}, `and ${options.problems.length - 12} more`),
            ),
          h(
            "div",
            { class: "actions" },
            h("button", { onclick: options.onOpenFile }, "Choose a file…"),
            options.onExample && h("button", { class: "ghost", onclick: options.onExample }, "Open the example"),
          ),
          !failed && h("p", { class: "hint" }, "Atlas files end in .atlas.json. To include child atlases, drop them together."),
        ),
      );
    },
  };

  // A tray closes when you go back to the scene, or press Esc.
  root.addEventListener("pointerdown", (event) => {
    if (!tray.hidden && !tray.contains(event.target as Node) && !bar.contains(event.target as Node)) closeTray();
  });
  host.addEventListener("pointerdown", (event) => {
    if (!tray.hidden && !root.contains(event.target as Node)) closeTray();
  });
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || tray.hidden) return;
      event.stopPropagation();
      closeTray();
      if (document.activeElement === findInput) findInput.blur();
    },
    true,
  );
  // The Stories dock opens and closes on its own too. Keep the bar's switch in step.
  new MutationObserver(() => {
    if (lastApi) renderBar(lastApi);
    if (lastApi) renderStrip(lastApi);
  }).observe(root, { attributes: true, attributeFilter: ["class"] });
  return chrome;
}
