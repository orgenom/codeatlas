// The depth control: how far the system is opened. The bar shows it, and so does the
// corner of an embedded map (ui/embed.ts), which has no bar.
//
// Up to five levels, each is a button named by what it shows with how many:
// "Areas 4 · Parts 24 · Inside 59" (UI study pick 9B). Deeper systems get a stepper
// that names the current level.
import type { Api } from "./api";
import { h } from "./dom";
import { levelNames, levels, openLevel } from "../view/visible";

/**
 * The depth control for the current state, or null when the system has only one level. `form` picks the
 * shape (an embed in a small frame, ui/embedLook.ts): one button per level, a stepper, or the levels listed
 * one under the other. Left out: buttons up to four levels, a stepper past that.
 */
export function depthControl(api: Api, form?: "buttons" | "stepper" | "list"): HTMLElement | null {
  const world = api.world;
  const total = levels(world);
  if (total <= 0) return null;
  const level = openLevel(world, api.store.state.open);
  const named = levelNames(world);
  const shape = form ?? (total < 5 ? "buttons" : "stepper");
  if (shape !== "stepper") {
    return h(
      "div",
      { class: `segmented depth${shape === "list" ? " depth-list" : ""}`, role: "group", "aria-label": "Depth", title: "How far the system is opened ([ and ]). Links stay attached." },
      named.map((n, i) =>
        h("button", { class: `ghost${i === level ? " is-on" : ""}`, "aria-pressed": String(i === level), title: `${n.label}: ${n.count.toLocaleString("en")} shown ([ and ])`, onclick: () => api.explodeTo(i) }, n.label, h("small", {}, String(n.count))),
      ),
    );
  }
  const levelText = level === 0 ? "closed" : level === total ? "all parts" : `${level} of ${total}`;
  return h(
    "div",
    { class: "stepper", role: "group", "aria-label": "Depth", title: "Open the system one level at a time ([ and ]). Links stay attached." },
    h("button", { class: "ghost", "aria-label": "One level less", disabled: level === 0, onclick: () => api.explodeTo(level - 1) }, "−"),
    h("span", { class: "stepper-value", title: levelText }, `${named[level]?.label ?? levelText} ${named[level]?.count ?? ""}`),
    h("button", { class: "ghost", "aria-label": "One level more", disabled: level >= total, onclick: () => api.explodeTo(level + 1) }, "+"),
  );
}
