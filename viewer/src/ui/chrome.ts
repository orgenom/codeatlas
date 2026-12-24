// Everything on screen that is not the 3D scene or the detail panel's content: the bar, the trays, the outline, the
// click card and the rest. Each piece is a class in ui/chrome/ that keeps its own state; this file puts them on the
// page, says which of them a change concerns, and answers for all of them to app.ts.
import { DETAILS_KEY } from "../keys";
import type { DataRef } from "../scene/dataref";
import type { ViewState } from "../view/state";
import type { Api } from "./api";
import { Bar } from "./chrome/bar";
import { InForce } from "./chrome/chips";
import { ClickCard } from "./chrome/clickCard";
import { Crumb } from "./chrome/crumb";
import { EmbedCorner } from "./chrome/embedCorner";
import { FindBox } from "./chrome/findBox";
import { FlowStrip } from "./chrome/flowStrip";
import { fillHelp } from "./chrome/helpTray";
import { HoverTag } from "./chrome/hoverTag";
import { LegendDock } from "./chrome/legend";
import { Menu } from "./chrome/menu";
import { Outline } from "./chrome/outline";
import type { CardSpot, Page } from "./chrome/page";
import { Trays } from "./chrome/trays";
import { Welcome, type WelcomeOptions } from "./chrome/welcome";
import type { Action } from "./describe";
import { add, h } from "./dom";
import { isEmbedded } from "./embed";
import { narrowFrame } from "./embedFrame";
import { onEscape } from "./escape";

export type { CardSpot, WelcomeOptions };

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

/** How long a passing message stays, in milliseconds. */
const TOAST_MS = 4200;

export function createChrome(host: HTMLElement): Chrome {
  // Everything you can do lives in one bar along the bottom. Bigger choices open a
  // tray upward from their button, one tray at a time. What is in force (a filter,
  // a trace, a playing flow) shows just above the bar, each with a way out.
  const root = h("div", { class: "chrome" });
  const barEl = h("div", { class: "bar surface", role: "toolbar", "aria-label": "Viewer", "data-cover": "bottom" });
  const panel = h("aside", { class: "panel surface", "aria-label": "Details", "data-cover": "right" });
  // The way into the details panel while something is picked and the panel is shut: a tab on the edge it slides out from.
  const detailsTab = h("button", { class: "details-tab surface", title: `Details (${DETAILS_KEY.label})` }, "‹ Details");
  const toast = h("div", { class: "toast surface", role: "status" });
  for (const el of [panel, detailsTab, toast]) el.hidden = true;

  const page: Page = {
    host,
    root,
    api: null,
    embedded: isEmbedded(),
    get trays() {
      return trays;
    },
    drawBar() {
      if (!page.api) return;
      embedCorner.render(page.api);
      bar.render(page.api);
    },
    drawLegend() {
      if (page.api) legend.render(page.api);
    },
    menu: (actions, x, y, ref) => menu.show(actions, x, y, ref),
  };
  const embedCorner = new EmbedCorner(page.embedded);
  const menu = new Menu(host);
  const card = new ClickCard(host, menu, detailsTab, () => (tag.el.hidden = true));
  const tag = new HoverTag(host, card, menu);
  const trays = new Trays(page, barEl);
  const bar = new Bar(page, barEl, new FindBox(page));
  const crumb = new Crumb(page);
  const chips = new InForce(page);
  const strip = new FlowStrip(page);
  const legend = new LegendDock(page);
  const welcome = new Welcome();
  // The details panel and the outline are docks: Esc puts away whichever was opened last, Stories included.
  onEscape({
    name: "details",
    layer: "dock",
    el: panel,
    isOpen: () => !panel.hidden && !!page.api?.store.state.panel,
    close: () => page.api?.store.set({ panel: false }),
  });
  const outline = new Outline(page);

  add(root, crumb.el, chips.el, strip.el, panel, outline.el, trays.el, barEl, embedCorner.el, legend.el, detailsTab, card.el, tag.el, toast, welcome.el, menu.el);
  host.append(root);

  /** What was showing when the last press began, before the press put it away. */
  let pressed = { card: null as string | null, menu: null as string | null, panelFrom: null as string | null };
  /** A press on the map that may yet turn into a drag: the card waits for the release to know (pick 12C). */
  let mapPress: { x: number; y: number } | null = null;
  window.addEventListener("pointerdown", (event) => {
    pressed = { card: card.el.hidden ? null : card.key, menu: menu.el.hidden ? null : menu.key, panelFrom: card.panelFrom };
    if (!menu.el.contains(event.target as Node)) menu.el.hidden = true;
    const onMap = event.target instanceof HTMLCanvasElement && host.contains(event.target);
    mapPress = onMap && !card.el.hidden ? { x: event.clientX, y: event.clientY } : null;
    if (!onMap && !card.el.contains(event.target as Node)) card.el.hidden = true;
    tag.el.hidden = true;
  }, true);
  // Turning or sliding the map keeps the card; a click on the map (a press that stayed put) puts it away,
  // before the click itself is read, so the same spot can bring it back or leave it hidden (pick 10B).
  window.addEventListener("pointerup", (event) => {
    if (mapPress && Math.hypot(event.clientX - mapPress.x, event.clientY - mapPress.y) <= 4) card.el.hidden = true;
    mapPress = null;
  }, true);

  // An embed that turns (a phone on its side) crosses into or out of the small-frame layout (ui/embedFrame.ts).
  let wasNarrow = narrowFrame();
  if (page.embedded)
    window.addEventListener("resize", () => {
      if (narrowFrame() === wasNarrow || !page.api) return;
      wasNarrow = narrowFrame();
      page.drawBar();
      chips.render(page.api);
    });
  // The panel is shown or hidden after the chrome's own update (app.ts refreshPanel, and Esc closes it
  // outside one), so the tab and the strip move with the panel itself, not with the last update.
  new MutationObserver(() => root.classList.toggle("has-panel", !panel.hidden)).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
  // The Stories dock opens and closes on its own too. Keep the bar's switch in step.
  new MutationObserver(() => {
    page.drawBar();
    if (page.api) strip.render(page.api);
  }).observe(root, { attributes: true, attributeFilter: ["class"] });

  let toastTimer = 0;
  return {
    root,
    panel,
    update(api, changed) {
      const any = (...keys: (keyof ViewState)[]) => !changed || keys.some((k) => changed.has(k));
      page.api = api;
      page.drawBar();
      if (any("selection", "open")) crumb.render(api);
      chips.render(api);
      // The Find tray says what is typed, so only a filter changes it.
      if (trays.kind !== "find" || any("filter")) trays.refill();
      legend.render(api);
      if (any("flow", "playing")) strip.render(api);
      if (any("outline", "open", "selection")) outline.render(api);
      root.classList.toggle("has-strip", !strip.el.hidden);
      root.classList.toggle("has-outline", api.store.state.outline);
      root.classList.toggle("has-panel", !panel.hidden);
      const { selection, panel: open } = api.store.state;
      if (!open) card.panelFrom = null;
      // It stays at the panel's edge while the panel is out, so the same tab puts it away (pick 10B).
      detailsTab.hidden = !selection;
      detailsTab.textContent = open ? "Hide ›" : "‹ Details";
      detailsTab.title = open ? `Hide the details (${DETAILS_KEY.label})` : `Details (${DETAILS_KEY.label})`;
      detailsTab.onclick = () => {
        api.store.set({ panel: !api.store.state.panel });
        card.panelFrom = null;
      };
    },
    describe: (api, ref, x, y, anchor) => card.show(api, ref, x, y, anchor),
    follow: () => card.follow(),
    tag: (text, x, y) => tag.show(text, x, y),
    before: () => pressed,
    closeCardPanel: (api) => card.closePanel(api),
    menu: page.menu,
    redrawBar: () => page.drawBar(),
    toast(message) {
      toast.textContent = message;
      toast.hidden = false;
      window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => (toast.hidden = true), TOAST_MS);
    },
    openSearch(api) {
      page.api = api;
      bar.find.focus();
    },
    openHelp: () => trays.toggle("help", null, () => fillHelp(trays.el, page.api?.store.state.camera ?? "")),
    heading: (degrees) => bar.turn(degrees),
    welcome: (options) => welcome.show(options),
  };
}
