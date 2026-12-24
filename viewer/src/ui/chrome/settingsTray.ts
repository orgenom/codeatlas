// The Settings tray, in groups (UI study round 13, pick 20B): Look, Speed, This map, then Move and anything a
// plugin adds to the `settings` registry.
import type { ViewState } from "../../view/state";
import type { Api } from "../api";
import { add, h } from "../dom";
import { settings } from "../settings";
import { fillProblems } from "./problemsTray";
import type { Trays } from "./trays";

const GROUPS = {
  Look: ["theme", "edges"],
  Speed: ["motion", "quality", "stats"],
  Move: ["camera"],
};

export function fillSettings(api: Api, trays: Trays): void {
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
  const placed = new Set(Object.values(GROUPS).flat());
  const rows = (wanted: (name: string) => boolean) => all.filter(([name]) => wanted(name)).map(([, s]) => row(s));
  const group = (name: string, ...content: unknown[]) => h("section", { class: "settings-group" }, h("h4", {}, name), ...(content as never[]));
  const pins = api.pins();
  const notes = api.problems.filter((p) => p.severity === "info");
  add(trays.el,
    h("h3", {}, "Settings"),
    group("Look", rows((name) => GROUPS.Look.includes(name))),
    group("Speed", rows((name) => GROUPS.Speed.includes(name))),
    group(
      "This map",
      h(
        "div",
        { class: "setting" },
        h("span", { title: "Hold Shift and drag a shape to move it." }, `Moved shapes: ${pins}`),
        h(
          "div",
          { class: "segmented" },
          h("button", { disabled: pins === 0, onclick: () => (api.resetLayout(), trays.refill()) }, "Reset"),
          h("button", { title: "Download the sidecar file", onclick: () => api.downloadSidecar() }, "Save file"),
        ),
      ),
      h("div", { class: "setting" }, h("span", {}, "Atlas"), h("div", { class: "segmented" }, h("button", { onclick: () => api.openFile() }, "Open another…"))),
      // Notes for whoever wrote the atlas live here, not in the bar (pick 19B).
      api.problems.length > 0 &&
        h("div", { class: "setting" }, h("span", {}, "Atlas checks"), h("div", { class: "segmented" }, h("button", { title: "What the validator found, notes included", onclick: () => trays.toggle("problems", null, () => fillProblems(trays.el, api.problems)) }, [api.problems.length > notes.length && `${api.problems.length - notes.length} to fix`, notes.length && `${notes.length} note${notes.length === 1 ? "" : "s"}`].filter(Boolean).join(" · ") + " ›"))),
    ),
    group("Move", rows((name) => GROUPS.Move.includes(name))),
    all.some(([name]) => !placed.has(name)) && group("More", rows((name) => !placed.has(name))),
  );
}
