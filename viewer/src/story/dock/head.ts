// The dock's title row: what is open, where the reader is in it, and the buttons that move.
import { add, clear, h } from "../../ui/dom";
import { flowsIn, homeOf } from "../model";
import { pace, SPEEDS } from "../pace";
import type { Desk } from "./desk";
import { clip } from "./svg";

export class Head {
  readonly el = h("header", { class: "stories-head" });

  constructor(private readonly desk: Desk) {}

  /** The title row of a story walked stop by stop, or of the list of stories while none is open. */
  render(): void {
    const { desk } = this;
    const { reader, ride, world } = desk;
    const { story, board } = reader;
    clear(this.el);
    const flows = story ? flowsIn(story) : [];
    const homes = story ? new Set(flows.flatMap((f) => f.steps.map((s) => homeOf(world, s.at))).filter(Boolean)) : new Set();
    const parts = board?.parts.length ?? 0;
    const p = reader.chapterIndex();
    const atEnd = !board || (!reader.overview() && p >= parts - 1 && (!reader.stepping() || reader.cursor >= (board.parts[p]?.keys.at(-1) ?? 0)));
    add(
      this.el,
      this.wayBack(),
      h("strong", { class: "stories-title", title: story?.summary ?? undefined }, story ? story.name : "Stories"),
      story?.actor && h("span", { class: "chip", title: "Who lives through this" }, story.actor),
      story?.guide && h("span", { class: "chip", title: story.guide === "recipe" ? "The steps of a common job" : "A walk through the code" }, story.guide === "recipe" ? "Recipe" : "Tour"),
      story && homes.size > 1 && h("span", { class: "chip", title: "Codebases this passes through" }, `${homes.size} codebases`),
      h("span", { class: "spacer" }),
      story && h("span", { class: "stories-progress", title: "Which chapter you are on" }, reader.overview() ? `${parts} chapters` : `Chapter ${p + 1} / ${parts}`),
      story &&
        this.speed(() => ride.schedule()),
      story &&
        !story.guide &&
        h("button", { class: "ghost tell", title: "Tell this as a few animated scenes instead of stop by stop", onclick: () => desk.tell("scenes") }, "Scenes"),
      story &&
        h(
          "button",
          { class: "ghost detail", title: "Show how each step arrives, what it carries and where the code is. One line otherwise.", "aria-pressed": String(desk.detail), onclick: () => desk.setDetail(!desk.detail) },
          "Detail",
        ),
      story &&
        !story.lone &&
        h(
          "button",
          {
            class: "ghost open-chapter",
            title: reader.opened ? "Close the chapter: Next rides a whole chapter again (Up)" : "Open the chapter: Next and Back step one stop at a time (Down)",
            "aria-pressed": String(reader.opened),
            disabled: reader.overview(),
            onclick: () => ride.setOpened(!reader.opened),
          },
          reader.opened ? "Stops" : "Chapters",
        ),
      story && h("button", { class: "ghost", title: "Back to the whole route", "aria-label": "Back to the whole route", disabled: reader.overview(), onclick: () => ride.go(story.lone ? 0 : -1) }, "⏮"),
      story && h("button", { class: "ghost step", title: reader.stepping() ? "One stop back (Left arrow)" : "The chapter before (Left arrow)", "aria-label": "Previous", disabled: reader.overview(), onclick: () => ride.prev() }, "‹"),
      story &&
        !reader.overview() &&
        h(
          "button",
          { class: "play", title: reader.chapter()?.kind === "choice" ? "Play on down the avenue picked (Space)" : "Play chapter after chapter (Space)", "aria-pressed": String(ride.playing), disabled: !ride.playing && atEnd, onclick: () => ride.toggle() },
          ride.playing ? "⏸ Pause" : reader.overview() ? "▶ Start" : "▶ Play",
        ),
      story && h("button", { class: "ghost step", title: reader.stepping() ? "One stop on (Right arrow)" : "The next chapter (Right arrow)", "aria-label": "Next", disabled: atEnd, onclick: () => ride.next() }, "›"),
      story &&
        h(
          "button",
          { class: "ghost", title: desk.folded ? "Show the blueprint" : "Fold the blueprint away, keep the caption, so the map has room", "aria-label": desk.folded ? "Show the board" : "Fold the board away", "aria-pressed": String(desk.folded), onclick: () => desk.setFolded(!desk.folded) },
          desk.folded ? "▴" : "▾",
        ),
      this.close(),
    );
  }

  /** The title row of a story told as scenes: the same places as a walked story's, driving the stage. */
  renderScenes(): void {
    const { desk } = this;
    const { reader, stage } = desk;
    const { story } = reader;
    clear(this.el);
    if (!story) return;
    const reading = stage.reading();
    const count = reading?.scenes.length ?? 0;
    const at = reading?.scene ?? -1;
    add(
      this.el,
      this.wayBack(),
      h("strong", { class: "stories-title", title: story.summary ?? undefined }, story.name),
      story.actor && h("span", { class: "chip", title: "Who lives through this" }, story.actor),
      h("span", { class: "spacer" }),
      h("span", { class: "stories-progress", title: "Which scene you are on" }, at < 0 ? `${count} ${count === 1 ? "scene" : "scenes"}` : `Scene ${at + 1} / ${count}`),
      this.speed(),
      h("button", { class: "ghost tell", title: "Step through every stop of every flow instead, one at a time", onclick: () => desk.tell("stops") }, "Step through"),
      h("button", { class: "ghost", title: "Back to before the first scene", "aria-label": "Back to the start", disabled: at < 0, onclick: () => stage.go(-1) }, "⏮"),
      h("button", { class: "ghost step", title: "This scene again, or the scene before (Left arrow)", "aria-label": "Previous", disabled: at < 0, onclick: () => stage.prev() }, "‹"),
      at >= 0 && h("button", { class: "play", title: "Play or pause this scene (Space)", "aria-pressed": String(reading?.playing ?? false), onclick: () => stage.toggle() }, reading?.playing ? "⏸ Pause" : reading?.ended ? "↻ Replay" : "▶ Play"),
      h("button", { class: `ghost step${reading?.ended && at < count - 1 ? " is-waiting" : ""}`, title: "The next scene (Right arrow)", "aria-label": "Next", disabled: at >= count - 1, onclick: () => stage.next() }, "›"),
      h("button", { class: "ghost", title: desk.folded ? "Show the scenes" : "Fold the scenes away, keep the sentence, so the map has room", "aria-label": desk.folded ? "Show the scenes" : "Fold the scenes away", "aria-pressed": String(desk.folded), onclick: () => desk.setFolded(!desk.folded) }, desk.folded ? "▴" : "▾"),
      this.close(),
    );
  }

  // -- the buttons both rows have ----------------------------------------------------------

  private wayBack(): (HTMLElement | false)[] {
    const { desk } = this;
    const from = desk.trail.at(-1);
    return [
      h("button", { class: "ghost", title: "All stories and flows", "aria-label": "All stories and flows", onclick: () => desk.closeStory() }, "☰"),
      !!from && h("button", { class: "chip crumb", title: "Back to where you left this story", onclick: () => desk.back() }, `← ${clip(from.story.name, 28)}`),
    ];
  }

  private speed(changed?: () => void): HTMLElement {
    return h(
      "button",
      {
        class: "ghost speed",
        title: `Playback speed. Now ${pace.speed}×. Click to change.`,
        "aria-label": "Playback speed",
        onclick: () => {
          pace.speed = SPEEDS[(SPEEDS.indexOf(pace.speed as (typeof SPEEDS)[number]) + 1) % SPEEDS.length]!;
          changed?.();
          this.desk.render();
        },
      },
      `${pace.speed}×`,
    );
  }

  private close(): HTMLElement {
    return h("button", { class: "ghost", title: "Close", "aria-label": "Close", onclick: () => this.desk.close() }, "×");
  }
}
