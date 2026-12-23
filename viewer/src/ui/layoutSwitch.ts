// The layout switch: which look draws the map (circuit, factory, or a plugin's). The bar has it
// first under Look, as a button that names the layout and opens the choice as cards; an embedded map,
// which has no bar, shows one button per layout in the top-right corner of the frame (ui/embed.ts).
import type { Api } from "./api";
import { add, h } from "./dom";
import { strategies } from "../layout/types";

/** One button per registered layout, or null when there is nothing to switch between. */
export function layoutSwitch(api: Api): HTMLElement | null {
  const all = strategies.entries();
  if (all.length < 2) return null;
  const current = api.store.state.strategy;
  return h(
    "div",
    { class: "segmented layout-switch", role: "group", "aria-label": "Layout" },
    all.map(([name, strategy]) =>
      h(
        "button",
        {
          class: `ghost${name === current ? " is-on" : ""}`,
          "aria-pressed": String(name === current),
          title: strategy.description,
          onclick: () => name !== current && api.store.set({ strategy: name }),
        },
        strategy.label,
      ),
    ),
  );
}

/** The switch as a tray of cards, each with what the layout draws. */
export function fillLayouts(api: Api, tray: HTMLElement, close: () => void): void {
  const current = api.store.state.strategy;
  add(
    tray,
    h("h3", {}, "Layout"),
    h(
      "div",
      { class: "view-cards", role: "group", "aria-label": "Layout" },
      strategies.entries().map(([name, strategy]) =>
        h(
          "button",
          { class: `view-card${name === current ? " is-on" : ""}`, "aria-pressed": String(name === current), onclick: () => (close(), name !== current && api.store.set({ strategy: name })) },
          h("strong", {}, strategy.label),
          h("span", {}, strategy.description),
        ),
      ),
    ),
  );
}
