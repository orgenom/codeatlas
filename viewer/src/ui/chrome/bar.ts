// The bar along the bottom: everything you can do, in four groups by job (UI study round 13, pick 7B): Go, Depth, Look
// and Read, then Fit, settings and help. Bigger choices open a tray upward from their button.
import type { Problem } from "../../atlas/load";
import { strategies } from "../../layout/types";
import { storyDock } from "../../story/dock";
import { facet } from "../../view/facets";
import { layers } from "../../view/layers";
import { levels } from "../../view/visible";
import { barTrays } from "../answers";
import type { Api } from "../api";
import { setCover } from "../covers";
import { depthControl } from "../depth";
import { add, h } from "../dom";
import { narrowFrame } from "../embedFrame";
import { fillLayouts } from "../layoutSwitch";
import { fillShow, hiddenCount, toggled } from "../show";
import { fillColour } from "./colourTray";
import type { FindBox } from "./findBox";
import { fillHelp } from "./helpTray";
import { PANELS, type Page } from "./page";
import { fillProblems } from "./problemsTray";
import { fillSettings } from "./settingsTray";

/** What folds into "More" while the bar is too wide, the first one first. */
const FOLD_ORDER = ["Timeline", "Map", "Matrix", "Outline", "Changes", "Stories", "Show", "Layout", "Viewpoint", "Colour"];
/** Folded after FOLD_ORDER, only when the bar is still too wide (a phone): by aria-label or text. */
const TIGHT_ORDER = ["Controls", "Settings", "Turn back to straight on", "Fit", "Forward", "Back"];

const sep = () => h("span", { class: "sep", "aria-hidden": "true" });
const label = (text: string) => h("span", { class: "bar-label bar-group-label", "aria-hidden": "true" }, text);
/** A button's name without its picture. */
const wordsOf = (b: HTMLElement) => (b.textContent ?? "").replace(/^▶/, "").trim();

export class Bar {
  // The compass (pick 11B): its needle points the way straight on is, and a click turns back to it.
  // Made once and put back into the bar each time the bar is drawn, so the needle keeps its turn.
  private readonly needle = h("i", { class: "needle", "aria-hidden": "true" });
  private readonly compass = h("button", { class: "ghost icon compass", title: "Turn back to straight on (Home)", "aria-label": "Turn back to straight on", onclick: () => this.page.api?.squareUp?.() }, this.needle);
  private heading = 0;
  // The bar is drawn again on every press, and a huge atlas brings tens of thousands of findings:
  // they are counted once, and again only when the list has grown.
  private counted: { of: Problem[]; length: number; errors: number; warnings: number } | null = null;
  /** The bar was too wide for the depth switch, so it is drawn as − and +. Tried again when the window changes size. */
  private depthFolded = false;
  private fitting = false;

  constructor(
    private readonly page: Page,
    readonly el: HTMLElement,
    readonly find: FindBox,
  ) {
    window.addEventListener("resize", () => {
      if (!page.api || page.embedded) return;
      this.depthFolded = false;
      this.render(page.api);
    });
  }

  /** Turn the compass needle: degrees the camera is turned from straight on, clockwise seen from above. */
  turn(degrees: number): void {
    if (Math.abs(degrees - this.heading) < 0.5) return;
    this.heading = degrees;
    this.needle.style.transform = `rotate(${-degrees}deg)`;
    this.compass.classList.toggle("is-turned", Math.abs(degrees) > 2);
  }

  render(api: Api): void {
    const { el: bar, find, page } = this;
    const { trays, root } = page;
    const tray = trays.el;
    const { state } = api.store;
    const world = api.world;
    const { errors, warnings } = this.tally(api.problems);
    const go = api.canGo();
    // A tray stands over one stretch of the bar, so it counts like a corner box: only when the map would run under it.
    setCover(tray, "corner");
    const colour = state.colorBy !== "atlas" ? facet(world, state.colorBy)?.label : null;
    const off = hiddenCount(state);
    const storiesOpen = root.classList.contains("stories-open");
    find.sync(api);
    // The bar is rebuilt around the one input, so typing never loses focus.
    for (const child of [...bar.children]) if (child !== find.input) child.remove();
    // Moving a focused input blurs it, so the input stays put and the rest is built around it.
    if (find.input.parentElement !== bar) bar.append(find.input);
    find.input.before(
      label("Go"),
      h("button", { class: "ghost nav", title: "Back to the previous view (Alt+Left)", "aria-label": "Back", disabled: !go.back, onclick: () => api.back() }, "‹"),
      h("button", { class: "ghost nav", title: "Forward (Alt+Right)", "aria-label": "Forward", disabled: !go.forward, onclick: () => api.forward() }, "›"),
      ...find.tokenChips(api),
    );
    add(bar,
      sep(),
      levels(world) > 0 && label("Depth"),
      // On a phone the bar scrolls sideways: the depth control comes first, as − and +.
      depthControl(api, narrowFrame() || this.depthFolded ? "stepper" : undefined),
      sep(),
      label("Look"),
      this.layoutControl(api),
      trays.button("look", () => fillColour(api, tray), [h("i", { class: "swatch", "aria-hidden": "true" }), colour ? `Colour: ${colour}` : "Colour"], {
        title: "What colour, height and base stand for, with the legend",
      }),
      trays.button("show", () => fillShow(api, tray, PANELS.map(([p]) => p), trays.refill), [off ? `Show · ${off} off` : "Show"], {
        title: "What is drawn: parts, links, marks, overlays, boundaries, names, and saved views",
      }),
      barTrays
        .entries()
        .filter(([, t]) => t.available(api))
        .map(([name, t]) => trays.button(name, () => t.fill(api, tray, trays.close), [t.label(api)], { title: t.title })),
      sep(),
      label("Read"),
      root.classList.contains("has-stories") &&
        h(
          "button",
          {
            class: "ghost",
            "aria-pressed": String(storiesOpen),
            title: "Stories and flows, as a storyboard you can step through (← → step, Space plays)",
            onclick: () => {
              trays.close();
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
        h("button", { class: "ghost", "aria-pressed": String(state.show.has(name)), title: hint, onclick: () => api.store.set({ show: toggled(state.show, name, !state.show.has(name)) }) }, text),
      ),
      h("span", { class: "spacer" }),
      h("button", { class: "ghost", title: "Frame the whole scene (f)", onclick: () => api.fit() }, "Fit"),
      this.compass,
      trays.button("settings", () => fillSettings(api, trays), ["⚙"], { title: "Settings: look, speed, this map", "aria-label": "Settings", class: "ghost icon" }),
      trays.button("help", () => fillHelp(tray, state.camera), ["?"], { title: "What the mouse and keys do (?)", "aria-label": "Controls", class: "ghost icon" }),
      // Only errors and warnings reach the bar; notes for the atlas's author are in Settings › This map (pick 19B).
      errors + warnings > 0 &&
        trays.button("problems", () => fillProblems(tray, api.problems.filter((p) => p.severity !== "info")), [errors ? `Map file: ${errors} to fix` : `Map file: ${warnings} to check`], {
          title: "For whoever made this map: where its file is wrong or no longer matches the code. The map can still be read.",
          class: `ghost badge${errors ? " bad" : ""}`,
        }),
    );
    this.compass.hidden = false;
    bar.classList.remove("is-tight");
    this.fit(api);
  }

  private tally(problems: Problem[]): { errors: number; warnings: number } {
    if (this.counted?.of !== problems || this.counted.length !== problems.length) {
      let errors = 0;
      let warnings = 0;
      for (const p of problems) {
        if (p.severity === "error") errors++;
        else if (p.severity === "warning") warnings++;
      }
      this.counted = { of: problems, length: problems.length, errors, warnings };
    }
    return this.counted;
  }

  /** Which layout draws the map: it changes the picture more than anything else here, so it says its name in the bar. */
  private layoutControl(api: Api): HTMLElement | null {
    const { trays } = this.page;
    if (strategies.entries().length < 2) return null;
    return trays.button("layout", () => fillLayouts(api, trays.el, trays.close), [`Layout: ${strategies.get(api.store.state.strategy)?.label ?? api.store.state.strategy}`], { title: "Which layout draws the map" });
  }

  /**
   * The bar never runs off the screen. Round 22 research (report 15 C4, report 11 R12): on a laptop or a phone it used
   * to run past the edge, so Colour, Viewpoint or Stories could only be reached by scrolling it sideways. Now, while it is
   * too wide, the depth switch becomes − and +, then the group labels go, then the quietest buttons fold, the last
   * first, into a "More" tray at the end. Nothing is lost: every folded button is a row there.
   */
  private fit(api: Api): void {
    const { el: bar } = this;
    if (this.fitting || this.page.embedded) return;
    const over = () => bar.scrollWidth > bar.clientWidth + 1;
    if (!over()) return;
    if (!this.depthFolded && bar.querySelector(":scope > .segmented.depth")) {
      this.depthFolded = true;
      this.fitting = true;
      try {
        this.render(api);
      } finally {
        this.fitting = false;
      }
      // Still too wide with the short depth switch: go on to the next step.
      return this.fit(api);
    }
    for (const label of bar.querySelectorAll<HTMLElement>(":scope > .bar-group-label")) label.hidden = true;
    const buttons = [...bar.querySelectorAll<HTMLButtonElement>(":scope > button")];
    const named = (word: string) =>
      buttons.find((b) => !b.hidden && (b.getAttribute("aria-label") === word || wordsOf(b).split(/[\s:·]/)[0] === word));
    const folded: HTMLButtonElement[] = [];
    const more = this.page.trays.button("more", () => this.fillMore(folded), ["More"], { title: "The rest of the bar", "aria-haspopup": "true" });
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

  /** The More tray: each folded button as a row that does what the button does. */
  private fillMore(folded: HTMLButtonElement[]): void {
    add(
      this.page.trays.el,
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
                this.page.trays.close();
                b.click();
              },
            },
            b.getAttribute("aria-label") ?? wordsOf(b),
          ),
        ),
      ),
    );
  }
}
