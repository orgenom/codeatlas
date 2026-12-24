// The chapter being read, in words: under the title row, above the blueprint.
import { add, clear, h } from "../../ui/dom";
import { reference } from "../../ui/panel";
import { avenues, branchOf, componentOf, MAX_PASSES, walk } from "../model";
import { pace } from "../pace";
import type { Desk } from "./desk";
import { sentenceOf } from "./reader";
import { chapterColour, minutes } from "./svg";

export class Foot {
  readonly el = h("footer", { class: "stories-foot" });

  constructor(private readonly desk: Desk) {}

  render(): void {
    const { desk } = this;
    const { reader, ride, map, fork, api, world } = desk;
    const { story, board } = reader;
    clear(this.el);
    this.el.hidden = !story;
    if (!story || !board) return;
    if (reader.overview()) {
      const seconds = reader.storySeconds(board, reader.stops) / pace.speed;
      add(
        this.el,
        h(
          "div",
          { class: "story-start" },
          h(
            "div",
            { class: "story-start-text" },
            h("p", { class: "story-caption" }, story.summary ?? (story.lone ? story.beats[0]?.kind === "flow" ? story.beats[0].flow.raw.trigger : story.name : story.name)),
            h("span", { class: "muted" }, `${board.parts.length} ${board.parts.length === 1 ? "chapter" : "chapters"} · ${minutes(seconds)} · the whole route is on the map, numbered where each chapter starts`),
          ),
          h("button", { class: "play start", onclick: () => ride.toggle() }, "▶ Start"),
        ),
        desk.detail && h("p", { class: "muted" }, "Right rides the next chapter, Left goes back one. Down opens a chapter to step its stops one at a time, Up closes it. Space plays, D shows more about each step."),
      );
      return;
    }
    const at = reader.stop()!;
    const { beat } = at;
    const p = reader.chapterIndex();
    const now = board.parts[p]!;
    // While playing, a line fills across the top of the caption: how long until the next chapter.
    if (ride.playing && ride.riding && ride.riding.key >= now.keys.length - 1) {
      const bar = h("div", { class: "story-countdown", "aria-hidden": "true" });
      bar.style.animationDuration = `${ride.held || pace.hold()}s`;
      add(this.el, bar);
    }
    const k = now.keys.indexOf(reader.cursor);
    // A lone flow is one chapter: there every step is a stop, counted as the flow counts them.
    const where =
      story.lone && beat.kind === "flow"
        ? `Step ${at.step} of ${beat.flow.steps.length}`
        : [`Chapter ${p + 1} of ${board.parts.length}`, now.keys.length > 1 ? (k >= 0 ? `stop ${k + 1} of ${now.keys.length}` : "between stops") : null].filter(Boolean).join(" · ");
    const loops = at.loops.map((l) => {
      const repeat = [...walk(story.beats)].find((b) => b.path === l.path);
      return h(
        "span",
        { class: "chip loop", title: `Inside the loop "${l.label}". The first pass is shown in full, each later pass as one chapter.` },
        `↻ ${l.label} · pass ${l.pass} of ${l.of}`,
        repeat?.kind === "repeat" && h("button", { class: "ghost tiny", title: "One pass fewer", disabled: l.of <= 1, onclick: () => ride.setPasses(repeat, l.of - 1) }, "−"),
        repeat?.kind === "repeat" && h("button", { class: "ghost tiny", title: "One pass more", disabled: l.of >= MAX_PASSES, onclick: () => ride.setPasses(repeat, l.of + 1) }, "+"),
      );
    });
    const step = beat.kind === "flow" && at.step ? beat.flow.steps[at.step - 1] : undefined;
    const hidden = story.lone ? 0 : (board.folded.get(reader.cursor) ?? 0);
    const inside = hidden && step ? world.entities.get(componentOf(world, step.at))?.raw.name : null;
    add(
      this.el,
      h(
        "div",
        { class: "story-headline", style: `--chapter:${chapterColour(p)}` },
        h("strong", { class: "story-chapter" }, now.label),
        h("span", { class: "story-meta" }, where),
        loops,
        step?.raw.condition && h("span", { class: "chip only-when", title: "This step does not always happen" }, step.raw.condition),
      ),
      map.reason?.written && h("p", { class: "story-why-line", title: "Why the story comes here" }, `→ ${map.reason.text}`),
      h(
        "p",
        { class: "story-caption" },
        sentenceOf(at) !== now.label && sentenceOf(at),
        hidden > 0 && h("span", { class: "muted story-folded", title: "Hops inside the same part of the code, folded into this one. Open the chapter to see each." }, ` (+${hidden} inside ${inside ?? "here"})`),
      ),
    );
    if (beat.kind === "choice") {
      const taken = branchOf(beat, reader.route);
      add(
        this.el,
        h(
          "div",
          { class: "story-branches" },
          beat.branches.map((branch, i) =>
            h(
              "button",
              { class: "branch", "aria-pressed": String(i === taken), title: branch.beats.length ? "Follow this avenue" : "Nothing more happens on this avenue", onclick: () => ride.choose(beat, i), onpointerenter: () => fork.setPreview(i), onpointerleave: () => fork.setPreview(null) },
              h("strong", {}, branch.when),
              h("span", { class: "muted" }, branch.beats.length ? [...walk(branch.beats)].flatMap((b) => (b.kind === "flow" ? [b.flow.raw.name] : b.kind === "moment" ? [b.caption] : [])).slice(0, 3).join(" → ") : "nothing more"),
            ),
          ),
        ),
      );
    }
    if (beat.kind === "moment" && story.guide && beat.show?.source) add(this.el, reference(api, beat.doc, beat.show));
    if (!desk.detail) return;
    if (beat.kind === "flow") {
      const via = step && step.via != null ? world.relationships[step.via] : null;
      const others = avenues(world, at);
      add(
        this.el,
        at.step === 0 && beat.caption && h("p", { class: "muted" }, beat.caption),
        // More about the step, as small tags: how it arrives, what it carries, the state it leaves, where the code is.
        step &&
          h(
            "div",
            { class: "story-tags" },
            h("button", { class: "tag where", title: "Show where this happens", onclick: () => api.reveal(step.at) }, `at ${world.entities.get(step.at)?.raw.name ?? step.at}`),
            via && h("span", { class: "tag", title: "How this step arrives" }, `→ ${via.raw.kind}${via.raw.label ? ` · ${via.raw.label}` : ""}`),
            step.raw.carries && h("span", { class: "tag", title: "What it carries" }, `⧉ ${step.raw.carries}`),
            step.raw.state && h("span", { class: "tag", title: "The state this leaves it in" }, `◍ ${step.raw.state.to}`),
            (step.raw.evidence ?? []).slice(0, 3).map((ref) => (ref.source ? reference(api, beat.doc, ref) : null)),
          ),
        step?.raw.notes?.length ? h("ul", { class: "story-notes" }, step.raw.notes.map((n) => h("li", {}, h("span", { class: "chip" }, n.aspect), " ", n.text))) : null,
        others.length > 0 &&
          h(
            "div",
            { class: "story-avenues" },
            h("span", { class: "muted", title: "Other flows that pass through this same place" }, "Also through here"),
            others.slice(0, 6).map((flow) => {
              const inStory = [...walk(story.beats)].some((b) => b.kind === "flow" && b.flow.id === flow.id);
              return h("button", { class: `chip avenue${inStory ? " in-story" : ""}`, title: `${flow.raw.trigger}\n${inStory ? "Later or earlier in this story." : "Leaves this story. You can come back."}`, onclick: () => desk.follow(flow.id) }, `↪ ${flow.raw.name}`);
            }),
            others.length > 6 && h("span", { class: "muted", title: others.slice(6).map((f) => f.raw.name).join("\n") }, `and ${others.length - 6} more`),
          ),
      );
    }
    if (beat.notes.length) {
      add(this.el, h("ul", { class: "story-notes" }, beat.notes.map((n) => h("li", {}, h("span", { class: "chip" }, n.aspect), " ", n.text))));
    }
  }
}
