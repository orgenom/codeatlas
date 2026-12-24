// The legend is a control: each entry filters the scene to what it stands for. It is drawn in the Colour tray, and
// while a colour is on it also stays bottom left, clear of the bar.
import { emphasisOf, type Frame } from "../../view/compose";
import { emptyLine, facet, format, type Legend } from "../../view/facets";
import type { Api } from "../api";
import { add, clear, h } from "../dom";
import { linkKeyEntries, plainPartsNote, renderShapeKey, shapeKeyEntries } from "../key";
import { kindWords } from "../words";
import type { Page } from "./page";

/** What the shapes, heights, greys and lines on screen mean. */
export function shapeKey(api: Api, frame: Frame): HTMLElement {
  const { world, store } = api;
  return renderShapeKey(shapeKeyEntries(frame, store.state.strategy, true, emphasisOf(world, store.state)?.named), linkKeyEntries(frame, world.theme.dark), plainPartsNote(frame));
}

/** The legend of the colour that is on, or null when there is none to show. */
export function legendOf(api: Api): HTMLElement | null {
  const legend = api.frame()?.encoding.legend ?? null;
  const { colorBy } = api.store.state;
  // Nothing in the map has a value for it: one plain line, not a legend that would be empty or all one colour.
  if (colorBy !== "atlas" && legend?.empty) return h("p", { class: "hint legend-empty" }, emptyLine(api.world, colorBy));
  return legend && drawn(api, legend);
}

function drawn(api: Api, legend: Legend): HTMLElement {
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

export class LegendDock {
  readonly el = h("div", { class: "legend-dock surface", role: "region", "aria-label": "Legend", "data-cover": "left" });
  private keyOpen = false;

  constructor(private readonly page: Page) {
    this.el.hidden = true;
  }

  render(api: Api): void {
    // The Colour tray has the legend itself.
    const legend = api.store.state.colorBy !== "atlas" && this.page.trays.kind !== "look" ? legendOf(api) : null;
    clear(this.el);
    this.el.hidden = !legend;
    if (!legend) return;
    const f = facet(api.world, api.store.state.colorBy);
    const name = f?.label ?? api.store.state.colorBy;
    const source = f?.sourceLine?.(api.world);
    add(this.el,
      h("div", { class: "legend-dock-head" },
        h("span", {}, name),
        h("div", { class: "legend-dock-actions" },
          api.frame() && h("button", { class: "ghost small", "aria-pressed": String(this.keyOpen), title: "Toggle shape key", onclick: () => { this.keyOpen = !this.keyOpen; this.render(api); } }, "Key"),
          h("button", { class: "ghost small", title: "Back to the atlas's own colours", "aria-label": "Clear the colour", onclick: () => api.store.set({ colorBy: "atlas" }) }, "×"),
        ),
      ),
      legend,
      source && h("p", { class: "hint legend-source" }, source),
      this.keyOpen && api.frame() && h("div", { class: "legend-dock-key" }, shapeKey(api, api.frame()!)),
    );
  }
}
