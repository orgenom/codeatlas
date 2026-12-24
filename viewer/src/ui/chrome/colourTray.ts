// The Colour tray: presets, a list for each channel, the legend and the shape key.
import { facet, facetNames } from "../../view/facets";
import type { ViewState } from "../../view/state";
import type { Api } from "../api";
import { add, h } from "../dom";
import { offeredPresets } from "../presets";
import { legendOf, shapeKey } from "./legend";

/** The channel lists stay as the reader left them. */
let channelsOpen = false;

export function fillColour(api: Api, tray: HTMLElement): void {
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
    legendOf(api) ?? h("p", { class: "hint" }, "Pick a colour to get a legend. Each of its entries is a filter."),
    api.frame() &&
      h(
        "details",
        { class: "shape-key" },
        h("summary", {}, "Shape key · what the parts and lines mean"),
        shapeKey(api, api.frame()!),
      ),
  );
}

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
