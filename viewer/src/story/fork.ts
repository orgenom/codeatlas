// The card over the map where a story asks which way to go (story/branches.ts says what it says).
//
// Two kinds. At a decision: one row per way; hovering or focusing a row previews it (its
// route drawn on the map, what happens first and why), clicking takes it. A phone has no
// hover, so there the first tap previews and "Take it" takes. Before a step that does not
// always happen: where it goes, why, the condition, and Go there or Skip it; playback goes
// there by itself after a few seconds unless the reader picks or holds the card.
import { add, clear, h } from "../ui/dom";
import type { Way } from "./branches";

/** Seconds playback waits at a step that does not always happen, at speed 1, before it goes there. */
export const ASK_SECONDS = 4;

export interface ForkView {
  ways: Way[];
  /** The way the route is on now. */
  taken: number;
  /** The way being previewed, if any. */
  preview: number | null;
  /** Playback stopped here for the reader to pick. */
  waiting: boolean;
  /** A CSS colour for each way's route. */
  colour(index: number): string;
}
export interface ForkActions {
  preview(index: number | null): void;
  take(index: number): void;
}

export interface AskView {
  to: string;
  why: string | null;
  when: string;
  /** Seconds until playback goes there by itself, and what share of the wait that is; null once the reader holds the card. */
  seconds: number | null;
  share: number;
  colour: string;
}
export interface AskActions {
  go(): void;
  skip(): void;
  /** The reader is looking at the card: stop counting down. */
  hold(): void;
  /** Hovering Go there: true lights the hop, false puts it back. */
  preview(on: boolean): void;
}

/** A pointer that cannot hover (a finger, a pen) pressed last: its first tap previews instead of taking. */
let touchy = false;
const pressed = (event: PointerEvent) => (touchy = event.pointerType === "touch" || event.pointerType === "pen");

/** What each card was last drawn with: redrawing for a preview keeps its buttons, so focus stays where it is. */
const drawn = new WeakMap<HTMLElement, { ways: Way[]; view: ForkView; on: ForkActions }>();

/** Draw the decision card into `el`. */
export function drawFork(el: HTMLElement, view: ForkView, on: ForkActions): void {
  const before = drawn.get(el);
  drawn.set(el, { ways: view.ways, view, on });
  const now = () => drawn.get(el)!;
  if (before?.ways !== view.ways || !el.querySelector(".story-fork-ways")) {
    clear(el);
    el.className = "story-fork surface";
    add(
      el,
      h("p", { class: "story-fork-head" }, h("strong", {}, "◆ Which way?"), h("span", { class: "muted" })),
      h(
        "div",
        { class: "story-fork-ways", role: "group", "aria-label": "Ways the story can go" },
        view.ways.map((w, i) =>
          h(
            "button",
            {
              class: "story-fork-way",
              style: `--way:${view.colour(i)}`,
              title: w.chapters ? `${w.chapters} ${w.chapters === 1 ? "chapter" : "chapters"} on this way` : "Nothing more happens on this way: the story goes straight on",
              onpointerdown: pressed,
              onpointerenter: (event: PointerEvent) => event.pointerType === "mouse" && now().on.preview(i),
              // Focus from the keyboard previews; a press focuses too, and that is left to the click.
              onfocus: (event: FocusEvent) => (event.target as HTMLElement).matches(":focus-visible") && now().on.preview(i),
              onclick: (event: MouseEvent) => {
                // A tap previews first; a mouse click, a key or a second tap takes the way.
                if (touchy && event.detail > 0 && now().view.preview !== i) now().on.preview(i);
                else now().on.take(i);
              },
            },
            h("span", { class: "story-fork-dot", "aria-hidden": "true" }),
            w.when,
          ),
        ),
      ),
      // Every way's preview is built here, once, and all of them sit in one grid cell, so the box
      // is as tall as the tallest and hovering only changes which one shows. Were the box to grow
      // or shrink with the way hovered, the card (anchored at its foot) would slide the rows under
      // a still pointer, which hovers another row, which resizes the card again: a loop.
      h(
        "div",
        { class: "story-fork-preview" },
        h(
          "div",
          { class: "story-fork-panes" },
          h("p", { class: "story-fork-pane story-fork-idle muted" }, "Point at a way to see where it leads."),
          view.ways.map((w) => {
            const chapters = w.chapters ? `${w.chapters} ${w.chapters === 1 ? "chapter" : "chapters"} on this way` : "No chapters of its own";
            return h(
              "div",
              { class: "story-fork-pane" },
              h("strong", {}, `→ ${w.what}`),
              w.why && h("span", {}, w.why),
              h("span", { class: "muted" }, chapters, h("span", { class: "story-fork-click" }, " · click to take this way")),
            );
          }),
        ),
        h("button", { class: "story-fork-take", onclick: () => now().view.preview != null && now().on.take(now().view.preview!) }, "Take it"),
      ),
    );
    el.onpointerleave = (event: PointerEvent) => event.pointerType === "mouse" && now().on.preview(null);
  }
  el.querySelector(".story-fork-head .muted")!.textContent = view.waiting ? " The story waits for you here." : " Pick a way to follow it.";
  el.querySelectorAll<HTMLButtonElement>(".story-fork-way").forEach((b, i) => {
    b.setAttribute("aria-pressed", String(i === view.taken));
    b.classList.toggle("is-previewed", i === view.preview);
  });
  // Which pane shows: the way previewed, else the way taken, else (waiting, nothing hovered) the hint.
  const shown = view.preview ?? (view.waiting ? null : view.taken);
  el.querySelectorAll<HTMLElement>(".story-fork-pane").forEach((pane, k) => {
    const way = k - 1;
    const on = shown == null ? k === 0 : way === shown;
    pane.classList.toggle("is-shown", on);
    pane.setAttribute("aria-hidden", String(!on));
    if (way >= 0) {
      pane.style.setProperty("--way", view.colour(way));
      pane.querySelector<HTMLElement>(".story-fork-click")!.classList.toggle("is-on", view.preview === way && way !== view.taken);
    }
  });
  // "Take it" keeps its place when there is nothing to take, so the row does not reflow either.
  el.querySelector<HTMLElement>(".story-fork-take")!.classList.toggle("is-off", view.preview == null);
}

/** Draw the card for a step that does not always happen into `el`. */
export function drawAsk(el: HTMLElement, view: AskView, on: AskActions): void {
  clear(el);
  el.className = "story-fork story-ask surface";
  el.style.setProperty("--way", view.colour);
  add(
    el,
    h("p", { class: "story-fork-head" }, h("strong", {}, `→ ${view.to}`)),
    view.why && h("p", { class: "story-ask-why" }, view.why),
    h("p", { class: "story-ask-when" }, `Only when ${view.when.replace(/^(only )?(when|if) /i, "")}`),
    h(
      "div",
      { class: "story-ask-actions" },
      h("button", { class: "story-ask-go", onclick: on.go, onpointerenter: () => on.preview(true), onpointerleave: () => on.preview(false), onfocus: () => (on.hold(), on.preview(true)), onblur: () => on.preview(false) }, "Go there"),
      h("button", { class: "story-ask-skip", onclick: on.skip, onfocus: on.hold }, "Skip it"),
    ),
    view.seconds != null
      ? h("p", { class: "story-ask-count muted", style: `--ask-seconds:${view.seconds.toFixed(2)}s;--ask-share:${view.share.toFixed(3)}` }, "Goes there by itself in a moment unless you pick")
      : h("p", { class: "story-ask-count muted is-held" }, "Waiting for you"),
  );
  el.onpointerenter = on.hold;
  el.onpointerleave = null;
  drawn.delete(el);
}
