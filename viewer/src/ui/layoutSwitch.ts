// The layout switch: which look draws the map (circuit, factory, or a plugin's). The settings
// tray has it among the other settings; an embedded map, which has no bar or tray, shows it in
// the top-right corner of the frame (ui/embed.ts).
import type { Api } from "./api";
import { h } from "./dom";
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
