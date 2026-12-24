// Just above the bar: what is narrowing the scene right now, each with a way out.
import { filterSentence } from "../../view/filter";
import type { Api } from "../api";
import { add, clear, h } from "../dom";
import { narrowFrame } from "../embedFrame";
import { storyOf } from "../words";
import type { Page } from "./page";

/** The trace chip's words: "down" follows links to what the part feeds, "up" to what feeds it. */
export function traceLabel(dir: "up" | "down", name: string): string {
  return dir === "down" ? `Tracing what ${name} feeds` : `Tracing what feeds ${name}`;
}

export class InForce {
  readonly el = h("div", { class: "in-force" });

  constructor(private readonly page: Page) {}

  render(api: Api): void {
    const chips = this.el;
    const { state } = api.store;
    const frame = api.frame();
    clear(chips);
    // A small embed whose page tells the story leaves the story's own filter out.
    const storyOnly = storyOf(state.filter);
    const quietFilter = this.page.embedded && narrowFrame() && storyOnly && document.documentElement.classList.contains("stories-on-page");
    add(chips,
      state.filter && !quietFilter &&
        h(
          "span",
          // A story's own filter fades while the story plays on a page that tells it (ui/style/around.css).
          { class: storyOnly ? "chip surface in-force-chip is-story-only" : "chip surface in-force-chip" },
          h("span", { class: "in-force-words", title: storyOnly ? undefined : state.filter }, filterSentence(state.filter, (id) => api.world.entities.get(id)?.raw.name ?? id)),
          frame?.matched != null && h("span", { class: "hint" }, ` · ${frame.matched.toLocaleString("en")}`),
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
}
