// Everything on screen that is not the 3D scene or the detail panel: the
// toolbar, the controls, the flow strip, search, the outline, settings, the
// click card and the welcome screen. Each function builds or refreshes one
// piece from the current state.
import type { Rect } from "../scene/pinSlots";
import { cardCorner, cardSide, type CardSide } from "./cardPlace";
import type { Problem } from "../atlas/load";
import type { ViewState } from "../view/state";
import type { Api } from "./api";
import { add, clear, h, scrollBack, scrollOf } from "./dom";
import { describer, type Action } from "./describe";
import { bar as barHooks, barTrays, claimed, findAnswers } from "./answers";
import { settings } from "./settings";
import { OUTLINE_ROW, outlineRows, outlineWindow, type OutlineRow } from "./outlineRows";
import { emptyLine, facet, facetNames, format, type Legend } from "../view/facets";
import { filterSentence, unknownKeys } from "../view/filter";
import { layers } from "../view/layers";
import { levels, openLevel } from "../view/visible";
import { storyDock } from "../story/dock";
import { fillShow, hiddenCount } from "./show";
import { refKey, type DataRef } from "../scene/dataref";
import { readCovers, setCover } from "./covers";
import { channelGlyphs, familyOf, isTileValue, noticesOf, splitLabel, TILES } from "./cardLook";
import { cameras } from "../scene/cameras";
import { onEscape } from "./escape";
import { depthControl } from "./depth";
import { fillLayouts, layoutSwitch } from "./layoutSwitch";
import { cornerOnPage, isEmbedded } from "./embed";
import { EMBED, applyEmbedLook, narrowFrame } from "./embedLook";
import { FIRST, applyFirstView, countsLine, headerLine } from "../view/firstView";
import { offeredPresets } from "./presets";
import { kindWords, storyOf, tokenTitle, tokenWords } from "./words";
import { strategies } from "../layout/types";
import { applyUiLook } from "./uiLook";
import { FIT } from "../scene/framing";
import { DETAILS_KEY, isDetailsKey } from "../keys";
import type { Frame } from "../view/compose";
import { linkKeyEntries, plainPartsNote, renderShapeKey, shapeKeyEntries } from "./key";
import { emphasisOf } from "../view/compose";

/** Where a card's clicked spot is on the page, and the box of the part it is on. */
export type CardSpot = { x: number; y: number; part?: Rect | null };

export interface Chrome {
  root: HTMLElement;
  panel: HTMLElement;
  /** Refresh every piece that depends on state. */
  update(api: Api, changed: ReadonlySet<keyof ViewState> | null): void;
  /**
   * The card that says what a clicked thing is, beside the click. A null ref puts it away. `anchor` gives
   * the clicked spot's place on the page as the camera moves, so the card stays beside it (part card pick 12C),
   * and with it the box of the part, so the card stands clear of that too (ui/cardPlace.ts).
   */
  describe(api: Api | null, ref: DataRef | null, x: number, y: number, anchor?: () => CardSpot | null): void;
  /** The camera moved: keep the card beside the spot it is about. */
  follow(): void;
  /** One line beside the pointer naming what it is over (a link, a port, a mark). Null puts it away. */
  tag(text: string | null, x: number, y: number): void;
  /** A list of things to do, at a point on the page. An empty list closes it. `ref` is what it was opened on, if anything. */
  menu(actions: Action[], x: number, y: number, ref?: DataRef | null): void;
  /**
   * What a click brought up that was showing when the last press began, before the press put it away:
   * the card's and the menu's ref keys, and whether the panel was opened from a card (and for what).
   * So the same gesture can hide them (opening-up pick 10B).
   */
  before(): { card: string | null; menu: string | null; panelFrom: string | null };
  /** Put the panel away if a card opened it. */
  closeCardPanel(api: Api): void;
  toast(message: string): void;
  /** Draw the bar again: a tray has something to offer that it had not. */
  redrawBar(): void;
  openSearch(api: Api): void;
  /** Show what the mouse and keys do. */
  openHelp(): void;
  /** Turn the compass needle: degrees the camera is turned from straight on, clockwise seen from above. */
  heading(degrees: number): void;
  welcome(options: WelcomeOptions | null): void;
}

/**
 * A tray is filled again whenever the map changes, also under someone typing in it. Gives back the way to put
 * their words and the cursor into the new box, or null when nobody is typing.
 */
function typingIn(tray: HTMLElement): (() => void) | null {
  const box = document.activeElement;
  if (!(box instanceof HTMLInputElement) || box.type !== "text" || !tray.contains(box)) return null;
  const { value, selectionStart, selectionEnd, ariaLabel } = box;
  return () => {
    const again = [...tray.querySelectorAll<HTMLInputElement>('input[type="text"]')].find((b) => b.ariaLabel === ariaLabel);
    if (!again) return;
    again.value = value;
    again.focus({ preventScroll: true });
    again.setSelectionRange(selectionStart, selectionEnd);
  };
}

export interface WelcomeOptions {
  problems: Problem[];
  fileName?: string;
  /** Not the atlas but the browser is the problem (no 3D graphics): this title and help replace the rest. */
  blocked?: { title: string; body: HTMLElement };
  onOpenFile(): void;
  onExample?: () => void;
}

/** The trace chip's words: "down" follows links to what the part feeds, "up" to what feeds it. */
export function traceLabel(dir: "up" | "down", name: string): string {
  return dir === "down" ? `Tracing what ${name} feeds` : `Tracing what feeds ${name}`;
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
  // An open tray stands over the map's foot, so Fit with one open keeps the map clear of it (FIT.covers "all").
  const tray = h("div", { class: "tray surface", "data-passing": "" });
  const chips = h("div", { class: "in-force" });
  const strip = h("div", { class: "strip surface" });
  const panel = h("aside", { class: "panel surface", "aria-label": "Details", "data-cover": "right" });
  const outline = h("nav", { class: "outline surface", "aria-label": "Outline", "data-cover": "left" });
  const card = h("div", { class: "card surface" });
  const tagLine = h("div", { class: "hover-tag", "aria-hidden": "true" });
  const legendDock = h("div", { class: "legend-dock surface", role: "region", "aria-label": "Legend", "data-cover": "left" });
  legendDock.hidden = true;
  tagLine.hidden = true;
  const toast = h("div", { class: "toast surface", role: "status" });
  const welcome = h("div", { class: "welcome" });
  const menu = h("div", { class: "menu surface", role: "menu" });
  // The way into the details panel while something is picked and the panel is shut: a tab on the edge it slides out from.
  const detailsTab = h("button", { class: "details-tab surface", title: `Details (${DETAILS_KEY.label})` }, "‹ Details");
  // An embedded map has no bar, so its depth control stands in a corner of the frame (ui/embed.ts).
  const embedDepth = h("div", { class: "embed-depth surface", role: "toolbar", "aria-label": "Depth" });
  // The corner controls stand over the map's top edge, so Fit frames the map below them (FIT.covers "all").
  // ...and its layout switch in the other corner (ui/layoutSwitch.ts).
  const embedLayout = h("div", { class: "embed-layout surface", role: "toolbar", "aria-label": "Layout" });
  const embedded = isEmbedded();
  const onPage = cornerOnPage();
  embedDepth.hidden = true;
  embedLayout.hidden = true;
  // In a small frame both can fold behind one "View" button (EMBED.corner "menu"); otherwise the box is not drawn
  // (display: contents) and the two keep their corners.
  const embedViewButton = h("button", { class: "embed-view-button surface", "aria-haspopup": "true", "aria-expanded": "false", title: "How far it is opened, and the layout" }, "View ▾");
  const embedView = h("div", { class: "embed-view" }, embedViewButton, embedDepth, embedLayout);
  embedViewButton.onclick = () => {
    const open = !embedView.classList.contains("is-open");
    embedView.classList.toggle("is-open", open);
    embedViewButton.setAttribute("aria-expanded", String(open));
  };
  onEscape({ name: "embed-view", layer: "popup", el: embedView, isOpen: () => embedView.classList.contains("is-open"), close: () => (embedView.classList.remove("is-open"), embedViewButton.setAttribute("aria-expanded", "false")) });
  for (const el of [tray, strip, panel, outline, card, toast, welcome, menu, detailsTab]) el.hidden = true;
  const root = h("div", { class: "chrome" }, crumb, chips, strip, panel, outline, tray, bar, embedView, legendDock, detailsTab, card, tagLine, toast, welcome, menu);
  /** What the card and the menu were brought up for, and what opened the panel from a card. */
  let cardKey: string | null = null;
  let menuKey: string | null = null;
  let panelFrom: string | null = null;
  let pressed = { card: null as string | null, menu: null as string | null, panelFrom: null as string | null };
  /** A press on the map that may yet turn into a drag: the card waits for the release to know (pick 12C). */
  let mapPress: { x: number; y: number } | null = null;
  window.addEventListener("pointerdown", (event) => {
    pressed = { card: card.hidden ? null : cardKey, menu: menu.hidden ? null : menuKey, panelFrom };
    if (!menu.contains(event.target as Node)) menu.hidden = true;
    const onMap = event.target instanceof HTMLCanvasElement && host.contains(event.target);
    mapPress = onMap && !card.hidden ? { x: event.clientX, y: event.clientY } : null;
    if (!onMap && !card.contains(event.target as Node)) card.hidden = true;
    tagLine.hidden = true;
  }, true);
  // Esc steps back one layer (pick 9B): a menu or card first, and nothing else on that press (escape.ts).
  onEscape({ name: "menu", layer: "popup", el: menu, isOpen: () => !menu.hidden, close: () => (menu.hidden = true) });
  onEscape({ name: "card", layer: "popup", el: card, isOpen: () => !card.hidden, close: () => ((card.hidden = true), (tagLine.hidden = true)) });
  // Turning or sliding the map keeps the card; a click on the map (a press that stayed put) puts it away,
  // before the click itself is read, so the same spot can bring it back or leave it hidden (pick 10B).
  window.addEventListener("pointerup", (event) => {
    if (mapPress && Math.hypot(event.clientX - mapPress.x, event.clientY - mapPress.y) <= 4) card.hidden = true;
    mapPress = null;
  }, true);
  // While the card is up, the keys printed on its buttons press them (part card pick 4B). Esc is escape.ts's.
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" || card.hidden || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test((event.target as HTMLElement).tagName)) return;
    // Enter belongs to a focused button first (keys.ts).
    if (event.key === DETAILS_KEY.key && !isDetailsKey(event)) return;
    const run = cardKeys.get(event.key.toUpperCase());
    if (!run) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    run();
  }, true);
  /** The card's buttons by the key printed on them. */
  const cardKeys = new Map<string, () => void>();
  /** Where the card's spot is on the page now, and which side of it the card chose. */
  let cardAnchor: (() => CardSpot | null) | null = null;
  let cardAt: CardSpot = { x: 0, y: 0 };
  let side: CardSide = { of: "spot", right: true, below: true };
  /**
   * The menu's rows: a heading where the group changes, the shortcut on the right, and a folded list
   * ("Play a flow ▸ 10") opening in place with a way back. Right and Left open and close it from the keys.
   */
  function fillMenu(actions: Action[], from: { label: string; actions: Action[] } | null): void {
    clear(menu);
    if (from) add(menu, h("button", { class: "menu-item menu-back", role: "menuitem", onclick: () => {
      fillMenu(from.actions, null);
      // Back lands on the row it came from.
      [...menu.querySelectorAll<HTMLElement>(".menu-item")].find((item) => item.firstElementChild?.textContent === from.label)?.focus();
    } }, h("span", {}, `‹ ${from.label}`)));
    let group: string | undefined;
    for (const action of actions) {
      if (!from && action.group && action.group !== group) add(menu, h("div", { class: "menu-group", role: "presentation" }, action.group));
      group = action.group;
      const open = action.sub?.length ? () => (fillMenu(action.sub!, { label: action.label, actions }), menu.querySelector<HTMLElement>(".menu-item:not(.menu-back)")?.focus()) : null;
      add(menu,
        h("button", { class: `menu-item${open ? " has-sub" : ""}`, role: "menuitem", title: action.hint, "aria-haspopup": open ? "menu" : undefined, onclick: () => (open ? open() : ((menu.hidden = true), action.run())) },
          h("span", {}, action.label),
          open ? h("span", { class: "menu-key" }, `${action.sub!.length} ▸`) : action.key ? h("kbd", { class: "menu-key" }, action.key) : null,
        ),
      );
    }
    if (from) menu.querySelector<HTMLElement>(".menu-item")?.focus();
  }

  // Up and Down step through the menu and wrap; Home and End jump. The keys stop here, so the camera stays put.
  menu.addEventListener("keydown", (event) => {
    const items = [...menu.querySelectorAll<HTMLElement>(".menu-item")];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const current = items[at];
    if (event.key === "ArrowRight" && current?.classList.contains("has-sub")) return void (event.preventDefault(), event.stopPropagation(), current.click());
    if (event.key === "ArrowLeft" && items[0]?.classList.contains("menu-back")) return void (event.preventDefault(), event.stopPropagation(), items[0].click());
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
  // An embed that turns (a phone on its side) crosses into or out of the small-frame choices (ui/embedLook.ts).
  let wasNarrow = narrowFrame();
  if (embedded)
    window.addEventListener("resize", () => {
      if (narrowFrame() === wasNarrow || !lastApi) return;
      wasNarrow = narrowFrame();
      renderBar(lastApi);
      renderChips(lastApi);
    });
  // The compass (pick 11B): its needle points the way straight on is, and a click turns back to it.
  // Made once and put back into the bar each time the bar is drawn, so the needle keeps its turn.
  const needle = h("i", { class: "needle", "aria-hidden": "true" });
  const compass = h("button", { class: "ghost icon compass", title: "Turn back to straight on (Home)", "aria-label": "Turn back to straight on", onclick: () => lastApi?.squareUp?.() }, needle);
  let shownHeading = 0;

  // -- trays ------------------------------------------------------------------------

  let trayKind: string | null = null;
  let trayAnchor: HTMLElement | null = null;
  let trayTrigger: HTMLElement | null = null;
  let trayFill: (() => void) | null = null;
  const closeTray = () => {
    if (!trayKind) return;
    const restoreFocus = tray.contains(document.activeElement);
    tray.hidden = true;
    trayKind = null;
    trayFill = null;
    const prevTrigger = trayTrigger;
    trayTrigger = null;
    if (lastApi) {
      renderBar(lastApi);
      renderLegendDock(lastApi);
    }
    if (restoreFocus) prevTrigger?.focus({ preventScroll: true });
  };
  /** Fill the tray again in place, keeping it over its button. */
  const refillTray = () => {
    if (!trayKind || !trayFill) return;
    const scroll = scrollOf(tray);
    const typing = typingIn(tray);
    clear(tray);
    trayFill();
    scrollBack(tray, scroll);
    typing?.();
    placeTray();
  };
  const placeTray = () => {
    let anchor = trayKind ? bar.querySelector<HTMLElement>(`[data-tray="${trayKind}"]`) ?? trayAnchor : trayAnchor;
    // A button folded into More opens its tray over More.
    if (anchor?.hidden) anchor = bar.querySelector<HTMLElement>('[data-tray="more"]') ?? anchor;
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
    trayTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : anchor;
    trayFill = fill;
    tray.hidden = false;
    tray.dataset.kind = kind;
    tray.setAttribute("role", "region");
    tray.setAttribute("aria-label", `${kind} options`);
    refillTray();
    if (lastApi) {
      renderBar(lastApi);
      renderLegendDock(lastApi);
    }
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
  /** Every row the palette offers, in order: parts, then stories and flows, then actions. Up and Down walk them all. */
  let rows: { section: string; label: string; detail?: string; key?: string; run: () => void }[] = [];
  let cursor = 0;
  /** Filter terms the reader has finished typing (`kind:service `): kept as tokens before the box, removable one by one. */
  let tokens: string[] = [];
  const isTerm = (t: string) => /^[a-z_][\w.-]*(>=|<=|:|=|>|<)/i.test(t);
  const termsOf = (text: string) => text.match(/(?:[a-z_][\w.-]*(?:>=|<=|:|=|>|<))?(?:"[^"]*"|\S+)/gi) ?? [];
  const typed = () => [...tokens, findInput.value].join(" ").trim();
  const findInput = h("input", {
    class: "find",
    // Not type=search: there Esc empties the box, and so the filter, as it closes.
    type: "text",
    placeholder: "Find anything…  Ctrl K",
    title: "Find a part, a flow or an action, or filter with kind:service (/ or Ctrl K)",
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

  /** The palette's rows for what is typed (UI study round 13, pick 8D): names, flows and stories, and actions with their keys. */
  function paletteRows(api: Api, text: string): typeof rows {
    const words = text.toLowerCase().split(/\s+/).filter((w) => w && !isTerm(w));
    const hits = (label: string) => words.length > 0 && words.every((w) => label.toLowerCase().includes(w));
    const parts = matches.map((id) => {
      const entity = api.world.entities.get(id)!;
      return { section: "Parts", label: entity.raw.name, detail: `${kindWords(entity.raw.kind)} · ${api.world.ancestors(id).reverse().map((a) => api.world.entities.get(a)!.raw.name).join(" / ")}`, run: () => fly(api, id) };
    });
    const flows = api.world.flows.filter((f) => hits(f.raw.name)).slice(0, 5).map((f) => ({ section: "Flows and stories", label: `▶ ${f.raw.name}`, detail: f.raw.trigger ?? undefined, run: () => (closeTray(), findInput.blur(), api.startFlow(f.id)) }));
    const selected = api.store.state.selection?.type === "entity" ? api.store.state.selection.id : null;
    const level = openLevel(api.world, api.store.state.open);
    const actions: { label: string; key?: string; run: () => void }[] = [
      { label: "Fit the map", key: "F", run: () => api.fit() },
      { label: "Explode one level more", key: "]", run: () => api.explodeTo(level + 1) },
      { label: "Explode one level less", key: "[", run: () => api.explodeTo(Math.max(0, level - 1)) },
      ...(selected ? [{ label: "X-ray the selection", key: "X", run: () => api.xray(selected) }] : []),
      { label: "Outline: everything as a tree", run: () => api.store.set({ outline: !api.store.state.outline }) },
      ...PANELS.filter(([name]) => layers.get(name)?.available(api.world)).map(([name, label, hint]) => ({ label: `${label}: ${hint.split(".")[0]!.toLowerCase()}`, run: () => api.store.set({ show: set(api.store.state.show, name, !api.store.state.show.has(name)) }) })),
      { label: "Settings", run: () => toggleTray("settings", null, () => renderSettings(api)) },
      { label: "Keys and mouse", key: "?", run: () => toggleTray("help", null, renderHelp) },
    ];
    const acts = actions.filter((a) => hits(a.label)).map((a) => ({ section: "Actions", label: a.label, key: a.key, run: () => (closeTray(), findInput.blur(), a.run()) }));
    return [...parts, ...flows, ...acts];
  }

  function fillFind(api: Api): void {
    const { state } = api.store;
    const frame = api.frame();
    const unknown = unknownKeys(api.world, state.filter);
    const example = (term: string) =>
      h("button", { class: "chip", onclick: () => api.store.set({ filter: term, selection: null, trace: null }) }, term);
    const answers = findAnswers.entries().filter(([, a]) => a.claims(query)).map(([, a]) => a.render(api, query, closeTray));
    add(tray,
      answers,
      rows.length > 0 &&
        h(
          "ul",
          { class: "results palette" },
          rows.map((row, i) => [
            (i === 0 || rows[i - 1]!.section !== row.section) && h("li", { class: "palette-section", role: "presentation" }, row.section),
            h(
              "li",
              { class: i === cursor ? "is-active" : "", onclick: () => row.run() },
              h("span", { class: "name" }, row.label),
              row.key ? h("kbd", { class: "palette-key" }, row.key) : h("span"),
              row.detail && h("span", { class: "path" }, row.detail),
            ),
          ]),
        ),
      query && !rows.length && !answers.some(Boolean) && h("p", { class: "hint" }, "Nothing by that name. Terms like kind:service still filter the map."),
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
      h("p", { class: "hint" }, "Words match names and actions. key:value contains, key=value is exact, > < >= <= compare numbers; a finished term becomes a token. Ctrl K or / opens this."),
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
    rows = paletteRows(lastApi, query);
    if (trayKind !== "find") toggleTray("find", findInput, () => fillFind(lastApi!));
  });
  findInput.addEventListener("input", () => {
    const api = lastApi;
    if (!api) return;
    // A finished term (a space after `kind:service`) moves out of the box into a token.
    if (/\s$/.test(findInput.value)) {
      const parts = termsOf(findInput.value);
      const done = parts.filter(isTerm);
      if (done.length) {
        tokens = [...tokens, ...done];
        findInput.value = parts.filter((t) => !isTerm(t)).join(" ");
        renderBar(api);
        findInput.focus();
      }
    }
    query = findInput.value;
    matches = findMatches(api, query);
    rows = paletteRows(api, query);
    cursor = 0;
    // A question is answered, not used as a filter: its words would hide everything.
    if (keep) api.store.set({ filter: claimed(query) ? tokens.join(" ") : typed(), selection: null, trace: null });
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
    } else if (event.key === "Backspace" && !findInput.value && tokens.length) {
      // Backspace in an empty box takes the last token off.
      tokens = tokens.slice(0, -1);
      api.store.set({ filter: typed(), selection: null, trace: null });
      event.preventDefault();
    } else if (event.key === "Enter" && rows[cursor] && !claimed(query)) {
      rows[cursor]!.run();
    } else if (event.key === "Enter" && claimed(query)?.enter) {
      closeTray();
      findInput.blur();
      claimed(query)!.enter!(api, query);
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && rows.length) {
      cursor = (cursor + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length;
      refillTray();
      event.preventDefault();
    }
  });

  // -- the bar ----------------------------------------------------------------------

  const sep = () => h("span", { class: "sep", "aria-hidden": "true" });
  /** Panels that a switch in the bar shows or hides, when this atlas has something for them. */
  // Every switch's tooltip ends with its key, so the keys are learnt where they are used (pick 18C).
  const PANELS: [string, string, string][] = [
    ["matrix", "Matrix", "Who depends on whom, as a grid (M)"],
    ["map", "Map", "The whole floor from above. Click it to open it large (N)"],
    ["timeline", "Timeline", "Wind the map back through git history or live data (, and . step)"],
  ];

  // The bar is drawn again on every press, and a huge atlas brings tens of thousands of findings:
  // they are counted once, and again only when the list has grown.
  let counted: { of: Problem[]; length: number; errors: number; warnings: number } | null = null;
  function tally(problems: Problem[]): { errors: number; warnings: number } {
    if (counted?.of !== problems || counted.length !== problems.length) {
      let errors = 0;
      let warnings = 0;
      for (const p of problems) {
        if (p.severity === "error") errors++;
        else if (p.severity === "warning") warnings++;
      }
      counted = { of: problems, length: problems.length, errors, warnings };
    }
    return counted;
  }

  function renderBar(api: Api): void {
    lastApi = api;
    const { state } = api.store;
    const world = api.world;
    const { errors, warnings } = tally(api.problems);
    const go = api.canGo();
    const total = levels(world);
    if (embedded) {
      applyEmbedLook();
      const small = narrowFrame();
      const control = depthControl(api, small && EMBED.depth !== "today" ? EMBED.depth : small && EMBED.corner === "menu" ? "list" : undefined);
      embedDepth.replaceChildren(...(control ? [control] : []));
      embedDepth.hidden = !control;
      const layouts = layoutSwitch(api);
      embedLayout.replaceChildren(...(layouts ? [layouts] : []));
      embedLayout.hidden = !layouts;
      // `corner=page`: the page around the frame draws both (ui/embed.ts), so the corners stay empty.
      embedView.hidden = onPage || (embedDepth.hidden && embedLayout.hidden);
    }
    const covering = FIT.covers === "all";
    for (const el of [embedDepth, embedLayout, embedViewButton]) setCover(el, covering ? "top" : null);
    // A tray stands over one stretch of the bar, so it counts like a corner box: only when the map would run under it.
    setCover(tray, covering ? "corner" : null);
    const colour = state.colorBy !== "atlas" ? facet(world, state.colorBy)?.label : null;
    const off = hiddenCount(state);
    const hasStories = root.classList.contains("has-stories");
    const storiesOpen = root.classList.contains("stories-open");
    if (document.activeElement !== findInput) {
      // The filter in force, split: its terms as tokens before the box, its plain words in it.
      const parts = termsOf(state.filter);
      tokens = parts.filter(isTerm);
      findInput.value = parts.filter((t) => !isTerm(t)).join(" ");
    }
    findInput.classList.toggle("is-unknown", unknownKeys(world, state.filter).length > 0);
    const toggleShow = (name: string) => api.store.set({ show: set(state.show, name, !state.show.has(name)) });
    // The bar is rebuilt around the one input, so typing never loses focus.
    for (const child of [...bar.children]) if (child !== findInput) child.remove();
    // Moving a focused input blurs it, so the input stays put and the rest is built around it.
    if (findInput.parentElement !== bar) bar.append(findInput);
    // The bar in four groups by job (UI study round 13, pick 7B): Go, Depth, Look, Read; then Fit, settings, help.
    const label = (text: string) => h("span", { class: "bar-label bar-group-label", "aria-hidden": "true" }, text);
    findInput.before(
      label("Go"),
      h("button", { class: "ghost nav", title: "Back to the previous view (Alt+Left)", "aria-label": "Back", disabled: !go.back, onclick: () => api.back() }, "‹"),
      h("button", { class: "ghost nav", title: "Forward (Alt+Right)", "aria-label": "Forward", disabled: !go.forward, onclick: () => api.forward() }, "›"),
      ...tokens.map((t, i) =>
        h("span", { class: "find-token", title: tokenTitle(t, (id) => api.world.entities.get(id)?.raw.name ?? id) }, tokenWords(t),
          h("button", { class: "ghost small", "aria-label": `Remove ${tokenWords(t)}`, onclick: () => { tokens = tokens.filter((_, j) => j !== i); api.store.set({ filter: typed(), selection: null, trace: null }); } }, "×"),
        ),
      ),
    );
    add(bar,
      sep(),
      total > 0 && label("Depth"),
      // On a phone the bar scrolls sideways: the depth control comes first, as − and + (FIRST.phone).
      depthControl(api, (FIRST.phone && narrowFrame()) || depthFolded ? "stepper" : undefined),
      sep(),
      label("Look"),
      layoutControl(api),
      trayButton(api, "look", () => fillLook(api), [h("i", { class: "swatch", "aria-hidden": "true" }), colour ? `Colour: ${colour}` : "Colour"], {
        title: "What colour, height and base stand for, with the legend",
      }),
      trayButton(api, "show", () => fillShow(api, tray, PANELS.map(([p]) => p), refillTray), [off ? `Show · ${off} off` : "Show"], {
        title: "What is drawn: parts, links, marks, overlays, boundaries, names, and saved views",
      }),
      barTrays
        .entries()
        .filter(([, t]) => t.available(api))
        .map(([name, t]) => trayButton(api, name, () => t.fill(api, tray, closeTray), [t.label(api)], { title: t.title })),
      sep(),
      label("Read"),
      hasStories &&
        h(
          "button",
          {
            class: "ghost",
            "aria-pressed": String(storiesOpen),
            title: "Stories and flows, as a storyboard you can step through (← → step, Space plays)",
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
      h("button", { class: "ghost", "aria-pressed": String(state.outline), title: "Everything as a tree (O)", onclick: () => api.store.set({ outline: !state.outline }) }, "Outline"),
      PANELS.filter(([name]) => layers.get(name)?.available(world)).map(([name, text, hint]) =>
        h("button", { class: "ghost", "aria-pressed": String(state.show.has(name)), title: hint, onclick: () => toggleShow(name) }, text),
      ),
      h("span", { class: "spacer" }),
      h("button", { class: "ghost", title: "Frame the whole scene (f)", onclick: () => api.fit() }, "Fit"),
      compass,
      trayButton(api, "settings", () => renderSettings(api), ["⚙"], { title: "Settings: look, speed, this map", "aria-label": "Settings", class: "ghost icon" }),
      trayButton(api, "help", renderHelp, ["?"], { title: "What the mouse and keys do (?)", "aria-label": "Controls", class: "ghost icon" }),
      // Only errors and warnings reach the bar; notes for the atlas's author are in Settings › This map (pick 19B).
      errors + warnings > 0 &&
        trayButton(api, "problems", () => renderProblems(api.problems.filter((p) => p.severity !== "info")), [errors ? `Map file: ${errors} to fix` : `Map file: ${warnings} to check`], {
          title: "For whoever made this map: where its file is wrong or no longer matches the code. The map can still be read.",
          class: `ghost badge${errors ? " bad" : ""}`,
        }),
    );
    compass.hidden = false;
    bar.classList.remove("is-tight");
    fitBar(api);
  }

  // -- the bar never runs off the screen -------------------------------------------------------------------
  // Round 22 research (report 15 C4, report 11 R12): on a laptop or a phone the bar used to run past the edge,
  // so Colour, Viewpoint or Stories could only be reached by scrolling it sideways. Now, while it is too wide,
  // the depth switch becomes − and +, then the group labels go, then the quietest buttons fold, the last
  // first, into a "More" tray at the end. Nothing is lost: every folded button is a row there.
  /** Which layout draws the map: it changes the picture more than anything else here, so it says its name in the bar. */
  function layoutControl(api: Api): HTMLElement | null {
    if (strategies.entries().length < 2) return null;
    return trayButton(api, "layout", () => fillLayouts(api, tray, closeTray), [`Layout: ${strategies.get(api.store.state.strategy)?.label ?? api.store.state.strategy}`], { title: "Which layout draws the map" });
  }
  let depthFolded = false;
  let fitting = false;
  const FOLD_ORDER = ["Timeline", "Map", "Matrix", "Outline", "Changes", "Stories", "Show", "Layout", "Viewpoint", "Colour"];
  function fitBar(api: Api): void {
    if (fitting || embedded) return;
    const over = () => bar.scrollWidth > bar.clientWidth + 1;
    if (!over()) return;
    if (!depthFolded && bar.querySelector(":scope > .segmented.depth")) {
      depthFolded = true;
      fitting = true;
      try {
        renderBar(api);
      } finally {
        fitting = false;
      }
      // Still too wide with the short depth switch: go on to the next step.
      return fitBar(api);
    }
    for (const label of bar.querySelectorAll<HTMLElement>(":scope > .bar-group-label")) label.hidden = true;
    const buttons = [...bar.querySelectorAll<HTMLButtonElement>(":scope > button")];
    const named = (word: string) =>
      buttons.find((b) => !b.hidden && (b.getAttribute("aria-label") === word || (b.textContent ?? "").replace(/^▶/, "").trim().split(/[\s:·]/)[0] === word));
    const folded: HTMLButtonElement[] = [];
    const more = trayButton(api, "more", () => fillMore(folded), ["More"], { title: "The rest of the bar", "aria-haspopup": "true" });
    bar.querySelector(":scope > .spacer")?.before(more);
    const fold = (b: HTMLButtonElement | undefined) => {
      if (!b || !over()) return;
      b.hidden = true;
      folded.unshift(b);
    };
    for (const word of FOLD_ORDER) fold(named(word));
    // A phone: the separators go, the find box gives up width, then the corner buttons and Back/Forward fold too.
    if (over()) {
      bar.classList.add("is-tight");
      for (const sep of bar.querySelectorAll<HTMLElement>(":scope > .sep")) sep.hidden = true;
    }
    for (const word of TIGHT_ORDER) fold(named(word));
    if (!folded.length) more.remove();
  }
  /** Folded after FOLD_ORDER, only when the bar is still too wide (a phone): by aria-label or text. */
  const TIGHT_ORDER = ["Controls", "Settings", "Turn back to straight on", "Fit", "Forward", "Back"];
  /** The More tray: each folded button as a row that does what the button does. */
  function fillMore(folded: HTMLButtonElement[]): void {
    add(
      tray,
      h(
        "div",
        { class: "more-list", role: "group", "aria-label": "More" },
        folded.map((b) =>
          h(
            "button",
            {
              class: "ghost more-row",
              "aria-pressed": b.getAttribute("aria-pressed") ?? undefined,
              disabled: b.disabled,
              title: b.title,
              onclick: () => {
                closeTray();
                b.click();
              },
            },
            b.getAttribute("aria-label") ?? (b.textContent ?? "").replace(/^▶/, "").trim(),
          ),
        ),
      ),
    );
  }
  window.addEventListener("resize", () => {
    if (!lastApi || embedded) return;
    depthFolded = false;
    renderBar(lastApi);
  });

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
    applyFirstView();
    applyUiLook();
    // The header (view/firstView.ts): what this is, in one line, until something is picked and the line becomes the path to it.
    const line = FIRST.header !== "title" && !path.length ? headerLine(title, meta?.description) : null;
    const tip = line?.full ?? meta?.description ?? undefined;
    const name = line ? [h("strong", {}, line.title), line.rest ? h("span", { class: "crumb-about" }, line.rest) : null] : h("strong", {}, title);
    const row = h("div", { class: "crumb-row" },
      top !== undefined
        ? h("button", { class: "ghost crumb-title", title: tip, onclick: () => api.reveal(top) }, name)
        : h("span", { class: "crumb-name", title: tip }, name),
      path.map((at, i) => [hop(api, i ? path[i - 1]! : (top ?? null)), h("button", { class: `ghost${at === id ? " is-here" : ""}`, onclick: () => api.reveal(at) }, api.world.entities.get(at)?.raw.name ?? at)]),
      id && api.world.entities.get(id)?.children.length ? hop(api, id) : null,
    );
    add(crumb, row);
    crumb.classList.toggle("has-header", Boolean(line));
    if (FIRST.header === "counts") {
      const counts = countsOf(api);
      if (counts) add(crumb, h("div", { class: "crumb-counts" }, counts));
    }
  }

  /** The counts line, worked out once per atlas: it walks every entity. */
  let tallied: { world: unknown; size: number; text: string } | null = null;
  function countsOf(api: Api): string {
    const world = api.world;
    if (tallied?.world !== world || tallied.size !== world.entities.size)
      tallied = { world, size: world.entities.size, text: countsLine([...world.entities.values()].map((e) => ({ kind: e.raw.kind, tags: e.raw.tags, leaf: !e.children.length }))) };
    return tallied.text;
  }

  /**
   * The › between two names opens what is inside the name before it, so the reader can hop across to a
   * neighbour without going back up (UI study round 13, pick 13C). Null stands for the top of the atlas.
   */
  function hop(api: Api, parent: string | null): HTMLElement {
    const inside = parent ? (api.world.entities.get(parent)?.children ?? []) : api.world.roots;
    const where = parent ? (api.world.entities.get(parent)?.raw.name ?? parent) : "the atlas";
    if (inside.length < 2 && !(parent && inside.length)) return h("span", { class: "crumb-sep", "aria-hidden": "true" }, "›");
    return h("button", {
      class: "ghost crumb-sep crumb-hop",
      title: `What is in ${where}`,
      "aria-label": `What is in ${where}`,
      "aria-haspopup": "menu",
      onclick: (event) => {
        const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
        const name = (id: string) => api.world.entities.get(id)?.raw.name ?? id;
        const sorted = [...inside].sort((a, b) => name(a).localeCompare(name(b)));
        chrome.menu(sorted.map((id) => ({ label: name(id), group: `In ${where}`, run: () => api.reveal(id) })), box.left, box.bottom + 4);
      },
    }, "›");
  }

  /** Just above the bar: what is narrowing the scene right now, each with a way out. */
  function renderChips(api: Api): void {
    const { state } = api.store;
    const frame = api.frame();
    clear(chips);
    // A small embed whose page tells the story may say the story's filter shortly, or not at all (EMBED.chip).
    const storyOnly = storyOf(state.filter);
    const small = embedded && narrowFrame();
    const said = small && EMBED.chip === "short" && storyOnly ? `Story ${storyOnly} only` : null;
    const quietFilter = small && EMBED.chip === "off" && storyOnly && document.documentElement.classList.contains("stories-on-page");
    add(chips,
      state.filter && !quietFilter &&
        h(
          "span",
          // A story's own filter fades while the story plays on a page that tells it (ui/style.css).
          { class: storyOnly ? "chip surface in-force-chip is-story-only" : "chip surface in-force-chip" },
          h("span", { class: "in-force-words", title: storyOnly ? undefined : state.filter }, said ?? filterSentence(state.filter, (id) => api.world.entities.get(id)?.raw.name ?? id)),
          frame?.matched != null && !said && h("span", { class: "hint" }, ` · ${frame.matched.toLocaleString("en")}`),
          h("button", { class: "ghost small", title: "Clear the filter", "aria-label": "Clear the filter", onclick: () => api.store.set({ filter: "" }) }, "×"),
        ),
      state.trace &&
        h(
          "span",
          { class: "chip surface in-force-chip" },
          `${traceLabel(state.trace.dir, api.world.entities.get(state.trace.id)?.raw.name ?? state.trace.id)} · `,
          h("button", { class: "ghost small", title: "Follow fewer links", onclick: () => api.store.set({ trace: { ...state.trace!, hops: state.trace!.hops === 0 ? 3 : Math.max(1, state.trace!.hops - 1) } }) }, "−"),
          h("span", { class: "hint", title: "How many links are followed" }, state.trace.hops === 0 ? "all steps" : state.trace.hops === 1 ? "1 step" : `${state.trace.hops} steps`),
          h("button", { class: "ghost small", title: "Follow more links", onclick: () => api.store.set({ trace: { ...state.trace!, hops: state.trace!.hops === 0 ? 0 : state.trace!.hops + 1 } }) }, "+"),
          h("button", { class: "ghost small", title: "Stop tracing", "aria-label": "Stop tracing", onclick: () => api.store.set({ trace: null }) }, "×"),
        ),
    );
    chips.hidden = !chips.children.length;
  }

  // -- the Colour tray (the Show tray is in ui/show.ts) --------------------------------------------------

  let channelsOpen = false;
  let legendKeyOpen = false;

  function fillLook(api: Api): void {
    const { colorBy } = api.store.state;
    const lenses = offeredPresets(api.world);
    const note = lenses.find((l) => l.facet === colorBy)?.note;
    const picked = lenses.some((l) => l.facet === colorBy);
    const channels = h("details", { class: "channels" },
      h("summary", {}, "Choose each channel", h("span", { class: "hint" }, " · colour, height, base")),
      h("div", { class: "tray-grid" },
        channelChooser(api, "Colour", "colorBy", "What the colour of a shape stands for.", false),
        channelChooser(api, "Height", "sizeBy", "What the height of a shape stands for.", true),
        channelChooser(api, "Base", "baseBy", "What the footprint of a shape stands for. Changing it lays the scene out again.", true),
      ),
    );
    // Open as the reader left it; a colour chosen from the lists, not a preset, keeps the lists open.
    channels.open = channelsOpen || (colorBy !== "atlas" && !picked);
    channels.addEventListener("toggle", () => (channelsOpen = channels.open));
    add(tray,
      h("h3", {}, "Colour by"),
      h("div", { class: "lenses", role: "group", "aria-label": "Colour presets" },
        h("button", { class: "lens", "aria-pressed": String(colorBy === "atlas"), title: "As the atlas draws it", onclick: () => api.store.set({ colorBy: "atlas" }) }, "As drawn"),
        lenses.map((l) =>
          l.empty
            ? h("button", { class: "lens is-empty", "aria-disabled": "true", title: l.empty, onclick: () => api.notify(l.empty!) }, l.label)
            : h("button", { class: "lens", "aria-pressed": String(colorBy === l.facet), title: l.note ? `${l.hint}. ${l.note}` : l.hint, onclick: () => api.store.set({ colorBy: colorBy === l.facet ? "atlas" : l.facet }) }, l.label),
        ),
      ),
      note && h("p", { class: "hint" }, note),
      channels,
      emptyLegend(api) ?? renderLegend(api, api.frame()?.encoding.legend ?? null) ?? h("p", { class: "hint" }, "Pick a colour to get a legend. Each of its entries is a filter."),
      api.frame() &&
        h(
          "details",
          { class: "shape-key" },
          h("summary", {}, "Shape key · what the parts and lines mean"),
          shapeKey(api, api.frame()!),
        ),
    );
  }

  /** What the shapes, heights, greys and lines on screen mean. */
  function shapeKey(api: Api, frame: Frame): HTMLElement {
    const { world, store } = api;
    return renderShapeKey(shapeKeyEntries(frame, store.state.strategy, true, emphasisOf(world, store.state)?.named), linkKeyEntries(frame, world.theme.dark), plainPartsNote(frame));
  }

  /** While a colour is on, its legend stays bottom left, clear of the bar: click an entry to keep only those. */
  /** A colour nothing in the map has a value for: one plain line in place of a legend that would be empty or all one colour. */
  function emptyLegend(api: Api): HTMLElement | null {
    const { colorBy } = api.store.state;
    return colorBy !== "atlas" && api.frame()?.encoding.legend?.empty ? h("p", { class: "hint legend-empty" }, emptyLine(api.world, colorBy)) : null;
  }

  function renderLegendDock(api: Api): void {
    const legend = api.store.state.colorBy !== "atlas" && trayKind !== "look" ? (emptyLegend(api) ?? renderLegend(api, api.frame()?.encoding.legend ?? null)) : null;
    clear(legendDock);
    legendDock.hidden = !legend;
    if (!legend) return;
    const f = facet(api.world, api.store.state.colorBy);
    const name = f?.label ?? api.store.state.colorBy;
    const source = f?.sourceLine?.(api.world);
    add(legendDock,
      h("div", { class: "legend-dock-head" },
        h("span", {}, name),
        h("div", { class: "legend-dock-actions" },
          api.frame() && h("button", { class: "ghost small", "aria-pressed": String(legendKeyOpen), title: "Toggle shape key", onclick: () => { legendKeyOpen = !legendKeyOpen; renderLegendDock(api); } }, "Key"),
          h("button", { class: "ghost small", title: "Back to the atlas's own colours", "aria-label": "Clear the colour", onclick: () => api.store.set({ colorBy: "atlas" }) }, "×"),
        ),
      ),
      legend,
      source && h("p", { class: "hint legend-source" }, source),
      legendKeyOpen && api.frame() && h("div", { class: "legend-dock-key" }, shapeKey(api, api.frame()!)),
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
      // Team names keep their own spelling; kinds are words.
      const says = (value: string) => (legend.facet === "kind" ? kindWords(value) : value);
      return h(
        "div",
        { class: "legend" },
        legend.entries.map((entry) => {
          const term = /\s/.test(entry.value) ? `${legend.facet}="${entry.value}"` : `${legend.facet}=${entry.value}`;
          const other = entry.value === "other";
          return h(
            "button",
            { class: "legend-entry", disabled: other, "aria-pressed": String(filter === term), title: other ? "Everything else" : `Show only ${says(entry.value)}`, onclick: () => toggle(term) },
            h("i", { style: `background:${entry.color}` }),
            h("span", {}, says(entry.value)),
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

  // Grouped (UI study round 13, pick 20B): Look, Speed, This map, then Move and anything a plugin adds.
  const SETTING_GROUPS: [string, string[]][] = [
    ["Look", ["theme", "edges"]],
    ["Speed", ["motion", "quality", "stats"]],
    ["Move", ["camera"]],
  ];
  function renderSettings(api: Api): void {
    const { state } = api.store;
    const row = (setting: (typeof settings extends { entries(): (infer E)[] } ? E : never)[1]) =>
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
      );
    // Names live in the Show tray, beside the other things drawn over the map.
    const all = settings.entries().filter(([name]) => name !== "labels");
    const placed = new Set(SETTING_GROUPS.flatMap(([, keys]) => keys));
    const group = (name: string, ...content: unknown[]) => h("section", { class: "settings-group" }, h("h4", {}, name), ...(content as never[]));
    const pins = api.pins();
    const notes = api.problems.filter((p) => p.severity === "info");
    add(tray,
      h("h3", {}, "Settings"),
      group("Look", all.filter(([name]) => SETTING_GROUPS[0]![1].includes(name)).map(([, s]) => row(s))),
      group("Speed", all.filter(([name]) => SETTING_GROUPS[1]![1].includes(name)).map(([, s]) => row(s))),
      group(
        "This map",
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
        // Notes for whoever wrote the atlas live here, not in the bar (pick 19B).
        api.problems.length > 0 &&
          h("div", { class: "setting" }, h("span", {}, "Atlas checks"), h("div", { class: "segmented" }, h("button", { title: "What the validator found, notes included", onclick: () => toggleTray("problems", null, () => renderProblems(api.problems)) }, [api.problems.length > notes.length && `${api.problems.length - notes.length} to fix`, notes.length && `${notes.length} note${notes.length === 1 ? "" : "s"}`].filter(Boolean).join(" · ") + " ›"))),
      ),
      group("Move", all.filter(([name]) => SETTING_GROUPS[2]![1].includes(name)).map(([, s]) => row(s))),
      all.some(([name]) => !placed.has(name)) && group("More", all.filter(([name]) => !placed.has(name)).map(([, s]) => row(s))),
    );
  }

  /** Everything the mouse and keys do, in one place. */
  const KEYS: [string, string][] = [
    ["Hover", "Outline what a click would act on and say what the click does. The pointer is a hand only where something new happens"],
    ["Click", "Select it and show a card: what it is and what its colour, height and base stand for. Click it again to put the card away; a click on bare map only puts things away"],
    ["Enter", "Open or close the details of what is selected (or the Details tab on the right edge, or Details on the card)"],
    ["Double-click", "Open what has a seam: a closed container opens and the camera flies in, a part comes apart with its lid off. A part with nothing inside says so on its card"],
    ["Right-click", "Trace, isolate, centre, copy a link, play a flow"],
    ["o, m, n", "Outline, matrix, overview map: on and off"],
    ["Stories", "In the bar: stories and every flow, as a storyboard you can step through"],
    ["Drag", "Slide the view"],
    ["Right-drag", "Turn the camera"],
    ["Scroll", "Zoom towards the pointer"],
    ["W A S D, Q E", "Fly. Shift goes faster"],
    ["Home", "Turn back to straight on, where you are (or click the compass)"],
    ["Shift-drag", "Move a shape"],
    ["[ and ]", "Explode one level less or more"],
    ["Hold i", "Name everything and show every mark"],
    ["/ or Ctrl K", "Find anything: a name flies there, an action runs, kind:module keeps matches solid"],
    ["f", "Frame the whole scene"],
    ["x", "X-ray the selected station into its files and symbols"],
    [", and .", "Step the open timeline back and forward"],
    ["Alt ← and →", "Back and forward"],
    ["Esc", "Put away what is on top, one per press: a card or menu, a tray, then Stories, details, outline, matrix or timeline (last opened first), then an opened part, the selection, the flow, the trace and the filter"],
  ];
  /** The keys grouped by task (pick 18B/C): what is near the pointer, reading, finding, moving. */
  const KEY_GROUPS: [string, string[]][] = [
    ["Look", ["Hover", "Click", "Enter", "Double-click", "Right-click", "Hold i", "x", "[ and ]"]],
    ["Read", ["Stories", "o, m, n", ", and ."]],
    ["Find", ["/ or Ctrl K", "Esc", "Alt ← and →"]],
    ["Move", ["Drag", "Right-drag", "Scroll", "W A S D, Q E", "Home", "f", "Shift-drag"]],
  ];
  function renderHelp(): void {
    // The camera scheme says what its own mouse buttons and keys do; the rest is the same for all.
    const does = new Map([...KEYS, ...(cameras.get(lastApi?.store.state.camera ?? "")?.keys ?? [])]);
    add(tray,
      h("h3", {}, "Keys and mouse"),
      h("div", { class: "key-groups" },
        KEY_GROUPS.map(([group, keys]) =>
          h("section", {}, h("h4", {}, group), h("dl", { class: "keys" }, keys.filter((k) => does.has(k)).flatMap((k) => [h("dt", {}, h("kbd", {}, k)), h("dd", {}, does.get(k)!)]))),
        ),
      ),
      h("p", { class: "hint" }, "Every button's tooltip ends with its key, and the Find palette shows them too."),
    );
  }

  function renderProblems(problems: Problem[]): void {
    add(tray, 
      h("h3", {}, "What to check in the map file"),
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

  // The rows are listed again only when what is open changes. A pick or a scroll only redraws the ones in view.
  let listed: { world: Api["world"]; open: ReadonlySet<string>; size: number; rows: OutlineRow[] } | null = null;
  const tree = h("div", { class: "tree", role: "tree" });
  outline.append(tree);
  scrollOf(outline);
  let scrolling = 0;
  outline.addEventListener(
    "scroll",
    () => {
      // One redraw a frame, however many scroll events the wheel sends.
      scrolling ||= requestAnimationFrame(() => {
        scrolling = 0;
        if (lastApi && !outline.hidden) drawOutline(lastApi);
      });
    },
    { passive: true },
  );

  function renderOutline(api: Api): void {
    const { state } = api.store;
    outline.hidden = !state.outline;
    if (!state.outline) return;
    if (listed?.world !== api.world || listed.open !== state.open || listed.size !== api.world.entities.size) {
      listed = { world: api.world, open: state.open, size: api.world.entities.size, rows: outlineRows(api.world, state.open) };
    }
    drawOutline(api);
  }

  function drawOutline(api: Api): void {
    if (!listed) return;
    const { state } = api.store;
    const rows = listed.rows;
    const selected = state.selection?.type === "entity" ? state.selection.id : null;
    // The outline is never taller than the window, and the window's height is known without laying the page out.
    const { first, end } = outlineWindow(rows.length, scrollOf(outline), window.innerHeight);
    const drawn: HTMLElement[] = [];
    for (let i = first; i < end; i++) {
      const { id, depth } = rows[i]!;
      const entity = api.world.entities.get(id)!;
      const open = state.open.has(id);
      const expandable = entity.children.length > 0 || Boolean(entity.raw.child_atlas);
      drawn.push(
        h(
          "div",
          {
            class: `outline-row${selected === id ? " is-selected" : ""}`,
            role: "treeitem",
            "aria-level": String(depth + 1),
            "aria-expanded": expandable ? String(open) : undefined,
            style: `top:${i * OUTLINE_ROW}px;padding-left:${depth * 14}px`,
          },
          expandable
            ? h("button", { class: "twist", "aria-label": open ? "Close" : "Open", onclick: () => void api.toggleOpen(id) }, open ? "▾" : "▸")
            : h("span", { class: "twist" }),
          h("button", { class: "outline-name", title: entity.raw.summary ?? undefined, onclick: () => api.reveal(id) }, entity.raw.name),
          h("span", { class: "outline-kind" }, kindWords(entity.raw.kind)),
        ),
      );
    }
    tree.style.height = `${rows.length * OUTLINE_ROW}px`;
    tree.replaceChildren(...drawn);
  }

  // -- the rest ---------------------------------------------------------------------

  /** The page around the card, read when it is placed and kept while it follows its spot (no layout read per frame). */
  let around = { width: 0, height: 0, left: 0, top: 0, right: 0, bottom: 0 };
  function measureAround(): void {
    const bounds = host.getBoundingClientRect();
    const cover = readCovers(host);
    // Never over the Details tab on the right edge (a study defect): it is the other way into the panel.
    const tab = detailsTab.hidden ? null : detailsTab.getBoundingClientRect();
    around = {
      width: card.offsetWidth,
      height: card.offsetHeight,
      left: cover.left + 8,
      top: cover.top + 8,
      right: Math.min(bounds.width - cover.right, tab ? tab.left - bounds.left : Infinity) - 8,
      bottom: bounds.height - cover.bottom - 8,
    };
  }
  /** Put the card beside its spot, on the side it chose (or chooses now), clear of its part and of every bar and panel. */
  function put(choose = false): void {
    const [dx, dy] = [hostBox.left, hostBox.top];
    const spot = { x: cardAt.x - dx, y: cardAt.y - dy };
    const b = cardAt.part;
    const part = b ? { left: b.left - dx, top: b.top - dy, right: b.right - dx, bottom: b.bottom - dy } : null;
    if (choose) side = cardSide(spot, part, around);
    const at = cardCorner(side, spot, part, around);
    card.style.left = `${at.left}px`;
    card.style.top = `${at.top}px`;
  }
  let hostBox = { left: 0, top: 0 };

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
      renderLegendDock(api);
      if (any("flow", "playing")) renderStrip(api);
      if (any("outline", "open", "selection")) renderOutline(api);
      root.classList.toggle("has-strip", !strip.hidden);
      root.classList.toggle("has-outline", api.store.state.outline);
      root.classList.toggle("has-panel", !panel.hidden);
      const { selection, panel: open } = api.store.state;
      if (!open) panelFrom = null;
      // It stays at the panel's edge while the panel is out, so the same tab puts it away (pick 10B).
      detailsTab.hidden = !selection;
      detailsTab.textContent = open ? "Hide ›" : "‹ Details";
      detailsTab.title = open ? `Hide the details (${DETAILS_KEY.label})` : `Details (${DETAILS_KEY.label})`;
      detailsTab.onclick = () => {
        api.store.set({ panel: !api.store.state.panel });
        panelFrom = null;
      };
    },
    describe(api, ref, x, y, anchor) {
      // A click that brought up a choice (a walker with several stories) shows the choice, not the card.
      const content = api && ref && menu.hidden ? (describer(ref)?.card(ref, api) ?? null) : null;
      card.hidden = !content;
      cardKeys.clear();
      cardAnchor = null;
      if (!api || !ref || !content) return;
      cardKey = refKey(ref);
      cardAnchor = anchor ?? null;
      cardAt = { x, y };
      const key = cardKey;
      /** A button on the card: it runs, the card goes, and a panel it opened is remembered as the card's. */
      const press = (run: () => void) => () => {
        const had = api.store.state.panel;
        card.hidden = true;
        run();
        if (!had && api.store.state.panel) panelFrom = key;
      };
      // Part card study, round 17 (picks 1C 2C 3B 4B 5B 6B 7B 8B 9B 10B 11A 12C): three bands with the
      // kind's colour down the left edge; an icon and the name; warnings in a strip; numbers as tiles;
      // Details first along the foot, filled, every button with its key.
      const family = familyOf(ref, content);
      card.style.setProperty("--family", family.colour);
      const keyChip = (k?: string) => (k ? h("kbd", { class: "card-key" }, k === DETAILS_KEY.key ? DETAILS_KEY.cap : k) : null);
      const plain = (label: string) => label.replace(/\s*›$/, "");
      // Details: the card's own way in when it has one (a note opens at itself), else the panel for what is picked.
      const own = content.buttons?.find((b) => b.details);
      const details = own
        ? { label: "Details", key: DETAILS_KEY.key, hint: own.hint ?? `Details (${DETAILS_KEY.label})`, run: own.run }
        : api.store.state.selection && !api.store.state.panel
          ? { label: "Details", key: DETAILS_KEY.key, hint: `Details (${DETAILS_KEY.label})`, run: () => api.store.set({ panel: true }) }
          : null;
      const buttons = [...(details ? [{ ...details, primary: true }] : []), ...(content.buttons ?? []).filter((b) => !b.details).map((b) => ({ ...b, label: plain(b.label), primary: false }))];
      for (const b of buttons) if (b.key) cardKeys.set(b.key.toUpperCase(), press(b.run));

      const close = h("button", { class: "card-close", title: "Close (Esc)", "aria-label": "Close", onclick: () => (card.hidden = true) }, "×");
      const head = h(
        "div",
        { class: "card-head" },
        h("span", { class: "card-icon", "aria-hidden": "true" }, family.icon),
        h("strong", { title: content.kind }, content.title),
        h("span", { class: "kind" }, content.kind),
        close,
      );
      const { notices, rows } = noticesOf(content);
      const label = (text: string) => {
        const { channel, measure } = splitLabel(text);
        const glyph = channel ? channelGlyphs.get(channel) : undefined;
        if (!glyph) return [text];
        const pic = h("span", { class: "glyph-at", title: `Drawn as ${channel!.toLowerCase()} on the map` });
        pic.innerHTML = glyph; // A registered picture (code, not data).
        return [pic, measure];
      };
      const tiles = rows.filter((r) => isTileValue(r.value)).slice(0, TILES);
      const rest = rows.filter((r) => !tiles.includes(r));
      const text = content.text ? h("p", { class: "card-text" }, content.text) : null;
      const body = h(
        "div",
        { class: "card-body" },
        notices.map((n) =>
          h(
            "div",
            { class: `card-notice is-${n.tone ?? "info"}` },
            h("span", { class: "dot", "aria-hidden": "true" }),
            h("span", {}, n.text),
            n.copy
              ? h("button", {
                  title: n.copy,
                  onclick: (event: Event) => {
                    const button = event.currentTarget as HTMLButtonElement;
                    void navigator.clipboard?.writeText(n.copy!).then(() => (button.textContent = "Copied"), () => (button.textContent = "Select it in Details"));
                  },
                }, n.copyLabel ?? "Copy")
              : null,
          ),
        ),
        text,
        tiles.length ? h("dl", { class: "card-tiles" }, tiles.map((r) => h("div", {}, h("dd", {}, r.value), h("dt", {}, ...label(r.label))))) : null,
        rest.length ? h("dl", {}, rest.map((r) => [h("dt", {}, ...label(r.label)), h("dd", {}, r.value)])) : null,
      );
      const foot = buttons.length
        ? h("div", { class: "card-buttons" }, buttons.map((b) => h("button", { class: b.primary ? "card-details" : "", title: b.hint ?? (b.key ? `${b.label} (${b.key})` : undefined), onclick: press(b.run) }, b.label, keyChip(b.key))))
        : null;
      clear(card);
      add(card, head, body.childNodes.length ? body : null, foot);
      // Two lines of summary, then "more" opens the rest in place (pick 5B). The panel always has all of it.
      if (text) {
        text.classList.add("is-clamped");
        if (text.scrollHeight > text.clientHeight + 1) {
          const more = h("button", { class: "card-more", onclick: () => (text.classList.remove("is-clamped"), more.remove(), place()) }, "more");
          text.after(more);
        } else text.classList.remove("is-clamped");
      }
      // The card comes after the click, so its "Click to …" hint has already happened.
      // Placed once the click's own changes are drawn (a panel may have opened), clear of every bar and panel.
      const place = () => {
        const bounds = host.getBoundingClientRect();
        hostBox = { left: bounds.left, top: bounds.top };
        measureAround();
        cardAt = cardAnchor?.() ?? cardAt;
        put(true);
      };
      place();
      requestAnimationFrame(() => requestAnimationFrame(place));
    },
    follow() {
      if (card.hidden || !cardAnchor) return;
      const at = cardAnchor();
      if (!at) return;
      cardAt = at;
      put();
    },
    tag(text, x, y) {
      // Over the spot the card is about, the line would only say what the click already did (a study defect).
      const onCardSpot = !card.hidden && Math.hypot(x - cardAt.x, y - cardAt.y) < 10;
      tagLine.hidden = !text || !menu.hidden || onCardSpot;
      if (tagLine.hidden) return;
      if (tagLine.textContent !== text) tagLine.textContent = text;
      const bounds = host.getBoundingClientRect();
      const left = Math.max(8, Math.min(x - bounds.left + 14, bounds.width - tagLine.offsetWidth - 8));
      let top = Math.max(8, y - bounds.top + 16);
      // Never under the card (a study defect): above the pointer instead, or not at all.
      if (!card.hidden) {
        const c = { left: card.offsetLeft - 4, top: card.offsetTop - 4, right: card.offsetLeft + card.offsetWidth + 4, bottom: card.offsetTop + card.offsetHeight + 4 };
        const hits = (t: number) => left < c.right && left + tagLine.offsetWidth > c.left && t < c.bottom && t + tagLine.offsetHeight > c.top;
        if (hits(top)) top = y - bounds.top - 12 - tagLine.offsetHeight;
        if (hits(top) || top < 8) {
          tagLine.hidden = true;
          return;
        }
      }
      tagLine.style.left = `${left}px`;
      tagLine.style.top = `${top}px`;
    },
    before: () => pressed,
    closeCardPanel(api) {
      if (panelFrom && api.store.state.panel) api.store.set({ panel: false });
      panelFrom = null;
    },
    menu(actions, x, y, ref) {
      menu.hidden = !actions.length;
      // Undefined: brought up by a click's own choice (a walker's stories), not by a right-click.
      menuKey = ref === undefined ? null : (refKey(ref) ?? "scene");
      if (!actions.length) return;
      fillMenu(actions, null);
      const bounds = host.getBoundingClientRect();
      menu.style.left = `${Math.max(8, Math.min(x - bounds.left, bounds.width - menu.offsetWidth - 8))}px`;
      menu.style.top = `${Math.max(8, Math.min(y - bounds.top, bounds.height - menu.offsetHeight - 8))}px`;
      // Focus goes in, so the arrow keys walk the items and Enter runs one.
      menu.querySelector<HTMLElement>(".menu-item")?.focus({ preventScroll: true });
    },
    redrawBar() {
      if (lastApi) renderBar(lastApi);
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
    heading(degrees) {
      if (Math.abs(degrees - shownHeading) < 0.5) return;
      shownHeading = degrees;
      needle.style.transform = `rotate(${-degrees}deg)`;
      compass.classList.toggle("is-turned", Math.abs(degrees) > 2);
    },
    welcome(options) {
      welcome.hidden = !options;
      clear(welcome);
      if (!options) return;
      const failed = options.problems.length > 0;
      if (options.blocked) {
        add(welcome, h("div", { class: "welcome-box surface", role: "alert" }, h("h1", {}, options.blocked.title), options.blocked.body));
        return;
      }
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
  // Esc closes a tray before the panels beside the map (escape.ts); in the Find box it leaves the box too.
  onEscape({ name: "tray", layer: "tray", el: tray, isOpen: () => !tray.hidden, close: closeTray });
  // The details panel and the outline are docks: Esc puts away whichever was opened last, Stories included.
  onEscape({
    name: "details",
    layer: "dock",
    el: panel,
    isOpen: () => !panel.hidden && !!lastApi?.store.state.panel,
    close: () => lastApi?.store.set({ panel: false }),
  });
  onEscape({ name: "outline", layer: "dock", el: outline, isOpen: () => !outline.hidden, close: () => lastApi?.store.set({ outline: false }) });
  // The panel is shown or hidden after the chrome's own update (app.ts refreshPanel, and Esc closes it
  // outside one), so the tab and the strip move with the panel itself, not with the last update.
  new MutationObserver(() => root.classList.toggle("has-panel", !panel.hidden)).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
  // The Stories dock opens and closes on its own too. Keep the bar's switch in step.
  new MutationObserver(() => {
    if (lastApi) renderBar(lastApi);
    if (lastApi) renderStrip(lastApi);
  }).observe(root, { attributes: true, attributeFilter: ["class"] });
  return chrome;
}
